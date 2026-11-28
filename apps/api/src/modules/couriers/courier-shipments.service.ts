import { and, eq, schema, type Transaction, type WebShipment } from "@devsfleet/db";
import { COURIERS, DISPATCHED_SHIPMENT_STATUSES, type CourierPickup, type ShipmentEventSource, type ShipmentStatus } from "@devsfleet/shared-types";
import { AppError, ERROR_CODES, Money } from "@devsfleet/shared-utils";
import { Injectable, Logger } from "@nestjs/common";
import { TenantDatabase } from "../../database/tenant-database.service.js";
import type { BookedShipment, CourierAdapter, ParcelRequest, StatusReport } from "./adapters/courier-adapter.js";
import { CourierResolver } from "./courier-resolver.js";
import { backoffDelay, isTerminal, nextPollDelay, STALE_AFTER_MS, transitionFor } from "./shipment-policy.js";
import type { CourierStatusSink, ShipmentChange } from "./status-sink.js";

/** A booking whose answer was lost is only declared failed after this long, in case the courier is just slow. */
const UNKNOWN_BOOKING_GRACE_MS = 30 * 60_000;

/** What the order side gets back from a booking attempt. */
export type BookingOutcome =
  | { status: "booked"; trackingNumber: string }
  /** The courier did not answer; the sweep finds out whether the booking exists. Not an error for the caller. */
  | { status: "booking_unknown" };

/**
 * Courier shipments: booking, cancelling, labels, and applying what couriers
 * report. `applyReports` is the ONLY way a courier booking's status changes —
 * webhooks, the polling sweep and a staff "refresh" all end there — so the
 * rules in shipment-policy.ts hold whichever way news arrives.
 *
 * Nothing here holds a database transaction open across a courier's network
 * call: a booking is claimed (status `booking`) in one transaction, the courier
 * is called, and the answer is recorded in another, guarded on the status it
 * was claimed with.
 */
@Injectable()
export class CourierShipmentsService {
  private readonly logger = new Logger(CourierShipmentsService.name);
  private sink: CourierStatusSink | null = null;

  constructor(
    private readonly db: TenantDatabase,
    private readonly resolver: CourierResolver,
  ) {}

  /** Called once at start-up by the module that owns the orders (see status-sink.ts). */
  registerSink(sink: CourierStatusSink): void {
    this.sink = sink;
  }

  /**
   * Send a shipment that the order side has just inserted as `booking` to its
   * courier. Throws AppError for an answer staff must act on (refused data,
   * unusable account); a lost answer is not an error (see BookingOutcome).
   */
  async book(tenantId: string, shipmentId: string): Promise<BookingOutcome> {
    const { shipment, account } = await this.load(tenantId, shipmentId);
    if (shipment.status !== "booking") throw new AppError(ERROR_CODES.CONFLICT, "This shipment is not waiting to be booked.");

    const fail = async (message: string, code: string) => {
      await this.settleBooking(tenantId, shipment, { status: "failed", lastError: message.slice(0, 300) }, `Booking failed: ${message}`);
      throw new AppError(code, message);
    };

    const resolved = this.resolver.resolve(account);
    if (!resolved.ok) return fail(resolved.message, ERROR_CODES.COURIER_NOT_CONFIGURED);
    const adapter = resolved.adapter;

    const request = this.parcelRequest(shipment, account);
    const codProblem = this.codProblem(adapter, request.codAmount, shipment.currency);
    if (codProblem) return fail(codProblem, ERROR_CODES.COURIER_REJECTED);

    const result = await adapter.createShipment(request);
    if (result.ok) {
      await this.recordBooked(tenantId, shipment, adapter, result.value, null);
      return { status: "booked", trackingNumber: result.value.trackingNumber };
    }
    if (result.kind === "retry") {
      await this.settleBooking(
        tenantId,
        shipment,
        { status: "booking_unknown", lastError: "The courier did not answer in time. Checking whether the booking was made.", nextPollAt: new Date(Date.now() + 2 * 60_000) },
        "No answer from the courier; checking whether the booking was made.",
      );
      return { status: "booking_unknown" };
    }
    if (result.kind === "rejected") return fail(result.errors.map((e) => e.message).join(" ") || "The courier refused the booking.", ERROR_CODES.COURIER_REJECTED);
    return fail(result.message, ERROR_CODES.COURIER_NOT_CONFIGURED);
  }

  /** Withdraw a booking the courier has not collected yet. */
  async cancel(tenantId: string, shipmentId: string, actorId: string): Promise<void> {
    const { shipment, account } = await this.load(tenantId, shipmentId);
    if (shipment.status !== "booked") {
      throw new AppError(ERROR_CODES.SHIPMENT_NOT_CANCELLABLE, "Only a booking the courier has not picked up yet can be cancelled.");
    }
    if (shipment.externalId) {
      const resolved = this.resolver.resolve(account);
      if (!resolved.ok) throw new AppError(ERROR_CODES.COURIER_NOT_CONFIGURED, resolved.message);
      if (!resolved.adapter.cancelShipment) {
        throw new AppError(ERROR_CODES.SHIPMENT_NOT_CANCELLABLE, `${COURIERS[account.courier].name} bookings can't be cancelled through the API. Cancel it in the courier's panel; its status will follow.`);
      }
      const result = await resolved.adapter.cancelShipment(shipment.externalId);
      if (!result.ok) {
        throw new AppError(result.kind === "retry" ? ERROR_CODES.COURIER_UNAVAILABLE : ERROR_CODES.COURIER_REJECTED, result.kind === "rejected" ? result.errors.map((e) => e.message).join(" ") : result.message);
      }
    }
    await this.applyReports(tenantId, shipment.id, [{ externalId: shipment.externalId ?? shipment.id, rawStatus: "cancelled", status: "cancelled", occurredAt: new Date(), dedupeKey: `cancel:${Date.now()}`, note: "Cancelled by staff." }], "staff", actorId);
  }

  /** Ask the courier now. For a lost booking, finds out whether it exists. */
  async refresh(tenantId: string, shipmentId: string, source: ShipmentEventSource = "staff", actorId: string | null = null): Promise<void> {
    const { shipment, account } = await this.load(tenantId, shipmentId);
    if (shipment.provider === "manual" || isTerminal(shipment.status) || shipment.status === "booking") return;
    const resolved = this.resolver.resolve(account);
    if (!resolved.ok) throw new AppError(ERROR_CODES.COURIER_NOT_CONFIGURED, resolved.message);
    const adapter = resolved.adapter;

    if (shipment.status === "booking_unknown") {
      await this.resolveUnknownBooking(tenantId, shipment, adapter);
      return;
    }
    if (!shipment.externalId) return;
    const result = await adapter.track([shipment.externalId]);
    if (!result.ok) {
      throw new AppError(result.kind === "retry" ? ERROR_CODES.COURIER_UNAVAILABLE : ERROR_CODES.COURIER_NOT_CONFIGURED, result.kind === "rejected" ? "The courier could not find this parcel." : result.message);
    }
    await this.applyReports(tenantId, shipment.id, result.value, source, actorId);
    // Scheduled from the status the reports left it in, not the one it had before.
    await this.db.runAs(tenantId, async (tx) => {
      const now = await tx.query.webShipments.findFirst({ where: (t, { eq: e }) => e(t.id, shipment.id), columns: { status: true } });
      if (!now) return;
      await tx
        .update(schema.webShipments)
        .set({ lastPolledAt: new Date(), pollAttempts: 0, lastError: null, nextPollAt: this.nextPollAt(now.status, adapter) })
        .where(eq(schema.webShipments.id, shipment.id));
    });
  }

  /** The courier's label, fetched fresh (labels are small and a courier may reissue one). */
  async label(tenantId: string, shipmentId: string): Promise<Buffer> {
    const { shipment, account } = await this.load(tenantId, shipmentId);
    if (!shipment.externalId) throw new AppError(ERROR_CODES.CONFLICT, "This shipment has no courier booking to print.");
    const resolved = this.resolver.resolve(account);
    if (!resolved.ok) throw new AppError(ERROR_CODES.COURIER_NOT_CONFIGURED, resolved.message);
    if (!resolved.adapter.label) throw new AppError(ERROR_CODES.CONFLICT, `${COURIERS[account.courier].name} does not provide labels through its API; print it from the courier's panel.`);
    const result = await resolved.adapter.label(shipment.externalId);
    if (!result.ok) throw new AppError(result.kind === "retry" ? ERROR_CODES.COURIER_UNAVAILABLE : ERROR_CODES.COURIER_REJECTED, result.kind === "rejected" ? "The courier could not produce the label." : result.message);
    return result.value.pdf;
  }

  /** The courier's price for the parcel, for staff to compare with what the shopper was charged. */
  async quote(tenantId: string, request: ParcelRequest, accountId: string): Promise<bigint | null> {
    const account = await this.db.runAs(tenantId, (tx) => tx.query.courierAccounts.findFirst({ where: (t, { eq: e }) => e(t.id, accountId) }));
    if (!account) throw new AppError(ERROR_CODES.NOT_FOUND, "That courier account does not exist.");
    const resolved = this.resolver.resolve(account);
    if (!resolved.ok) throw new AppError(ERROR_CODES.COURIER_NOT_CONFIGURED, resolved.message);
    if (!resolved.adapter.quote) return null;
    const result = await resolved.adapter.quote({ ...request, pickup: this.pickupOf(account), defaults: account.defaults });
    return result.ok ? result.value.fee : null;
  }

  /**
   * Record what a courier said, in order, each report once. The heart of the
   * module: dedupe (the event's unique key), the policy (never backwards), a
   * guarded update, attention flags, and the order side told of real changes.
   */
  async applyReports(tenantId: string, shipmentId: string, reports: StatusReport[], source: ShipmentEventSource, actorId: string | null = null): Promise<number> {
    if (reports.length === 0) return 0;
    const ordered = [...reports].sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
    const run = () =>
      this.db.runAs(tenantId, async (tx) => {
        let applied = 0;
        for (const report of ordered) {
          const shipment = await tx.query.webShipments.findFirst({ where: (t, { eq: e }) => e(t.id, shipmentId), with: { account: { columns: { courier: true } } } });
          if (!shipment) return applied;
          const inserted = await tx
            .insert(schema.courierShipmentEvents)
            .values({
              tenantId,
              shipmentId,
              source,
              rawStatus: report.rawStatus.slice(0, 100),
              status: report.status,
              codCollected: report.codCollected !== undefined ? Money.toDecimalString(report.codCollected) : null,
              courierFee: report.courierFee !== undefined ? Money.toDecimalString(report.courierFee) : null,
              note: report.note?.slice(0, 500) ?? null,
              payload: report.payload ? redact(report.payload) : null,
              dedupeKey: report.dedupeKey.slice(0, 200),
              occurredAt: report.occurredAt,
            })
            .onConflictDoNothing()
            .returning({ id: schema.courierShipmentEvents.id });
          if (inserted.length === 0) continue; // heard this one already

          const decision = transitionFor(shipment.status, report.status);
          const money = {
            ...(report.codCollected !== undefined ? { codCollected: Money.toDecimalString(report.codCollected) } : {}),
            ...(report.courierFee !== undefined ? { courierFee: Money.toDecimalString(report.courierFee) } : {}),
          };
          if (!decision.apply) {
            await tx
              .update(schema.webShipments)
              .set({ rawStatus: report.rawStatus.slice(0, 100), ...money, ...(decision.attention ? { needsAttention: true, attentionReason: decision.attention.slice(0, 300) } : {}) })
              .where(eq(schema.webShipments.id, shipmentId));
            continue;
          }

          const to = decision.to;
          const now = new Date();
          const capabilities = shipment.account ? COURIERS[shipment.account.courier].capabilities : null;
          const codMismatch =
            (to === "delivered" || to === "partially_delivered") && report.codCollected !== undefined && report.codCollected !== Money.toMinor(shipment.codAmount)
              ? `The courier collected ${Money.toDecimalString(report.codCollected, 2)} but ${Money.toDecimalString(Money.toMinor(shipment.codAmount), 2)} was due.`
              : null;
          const attention =
            codMismatch ??
            (to === "returned" ? "Returned to the shop: check the goods and press Return received." : null) ??
            (to === "partially_delivered" ? "Partly delivered: choose the delivered items when confirming." : null) ??
            (to === "cancelled" && source !== "staff" ? "The courier cancelled this booking." : null);
          const moved = await tx
            .update(schema.webShipments)
            .set({
              status: to,
              rawStatus: report.rawStatus.slice(0, 100),
              statusAt: report.occurredAt,
              ...money,
              ...(to === "delivered" || to === "partially_delivered" ? { deliveredAt: report.occurredAt, handoverState: "awaiting" as const } : {}),
              ...(to === "returned" ? { returnedAt: report.occurredAt } : {}),
              ...(to === "cancelled" ? { cancelledAt: now } : {}),
              ...(attention ? { needsAttention: true, attentionReason: attention.slice(0, 300) } : {}),
              nextPollAt: capabilities ? (nextPollDelay(to, capabilities.webhooks) === null ? null : new Date(now.getTime() + nextPollDelay(to, capabilities.webhooks)!)) : null,
            })
            .where(and(eq(schema.webShipments.id, shipmentId), eq(schema.webShipments.status, shipment.status)))
            .returning({ id: schema.webShipments.id });
          if (moved.length === 0) continue; // someone else moved it first; the next report decides from the new status
          applied += 1;
          await this.notify(tx, {
            shipmentId,
            orderId: shipment.orderId,
            from: shipment.status,
            to,
            dispatched: DISPATCHED_SHIPMENT_STATUSES.includes(to),
            courierName: shipment.courier,
            actorId,
          });
        }
        return applied;
      });
    return this.sink ? this.sink.inTenantContext(tenantId, run) : run();
  }

  /** Polling: what the sweep calls for a claimed shipment. Errors back off; a parcel stuck for a month is flagged. */
  async poll(tenantId: string, shipmentId: string): Promise<void> {
    try {
      await this.refresh(tenantId, shipmentId, "poll");
    } catch (error) {
      const message = error instanceof AppError ? error.message : "The courier could not be reached.";
      if (!(error instanceof AppError)) this.logger.error({ err: error, shipmentId }, "Courier poll failed");
      await this.db.runAs(tenantId, async (tx) => {
        const shipment = await tx.query.webShipments.findFirst({ where: (t, { eq: e }) => e(t.id, shipmentId), columns: { pollAttempts: true, createdAt: true } });
        if (!shipment) return;
        const attempts = shipment.pollAttempts + 1;
        const stale = Date.now() - shipment.createdAt.getTime() > STALE_AFTER_MS;
        await tx
          .update(schema.webShipments)
          .set({
            pollAttempts: attempts,
            lastError: message.slice(0, 300),
            nextPollAt: new Date(Date.now() + backoffDelay(attempts)),
            ...(stale ? { needsAttention: true, attentionReason: "No final word from the courier in 30 days." } : {}),
          })
          .where(eq(schema.webShipments.id, shipmentId));
      });
    }
  }

  // ---------------------------------------------------------------------------

  private async resolveUnknownBooking(tenantId: string, shipment: WebShipment, adapter: CourierAdapter) {
    if (!adapter.findByMerchantRef || !shipment.merchantRef) {
      await this.db.runAs(tenantId, (tx) =>
        tx
          .update(schema.webShipments)
          .set({ needsAttention: true, attentionReason: "The courier did not answer the booking. Check its panel for this order before booking again.", nextPollAt: null })
          .where(eq(schema.webShipments.id, shipment.id)),
      );
      return;
    }
    const found = await adapter.findByMerchantRef(shipment.merchantRef);
    if (!found.ok) throw new AppError(found.kind === "retry" ? ERROR_CODES.COURIER_UNAVAILABLE : ERROR_CODES.COURIER_NOT_CONFIGURED, found.kind === "rejected" ? "The courier could not look the booking up." : found.message);
    if (found.value) {
      await this.recordBooked(tenantId, shipment, adapter, found.value, "booking_unknown");
      if (found.value.report) await this.applyReports(tenantId, shipment.id, [found.value.report], "poll");
      return;
    }
    if (Date.now() - shipment.createdAt.getTime() < UNKNOWN_BOOKING_GRACE_MS) return;
    await this.settleBooking(tenantId, shipment, { status: "failed", lastError: "The courier has no record of this booking. Book it again." }, "The courier has no record of the booking.", "booking_unknown");
  }

  private async recordBooked(tenantId: string, shipment: WebShipment, adapter: CourierAdapter, booked: BookedShipment, from: "booking" | "booking_unknown" | null) {
    const definition = COURIERS[adapter.code];
    const now = new Date();
    const delay = nextPollDelay("booked", adapter.capabilities.webhooks);
    const run = () =>
      this.db.runAs(tenantId, async (tx) => {
        const moved = await tx
          .update(schema.webShipments)
          .set({
            status: "booked",
            rawStatus: booked.rawStatus?.slice(0, 100) ?? "booked",
            statusAt: now,
            externalId: booked.externalId,
            trackingNumber: booked.trackingNumber,
            trackingUrl: booked.trackingUrl ?? definition.trackingUrl?.(booked.trackingNumber) ?? null,
            ...(booked.courierFee !== undefined ? { courierFee: Money.toDecimalString(booked.courierFee) } : {}),
            lastError: null,
            needsAttention: false,
            attentionReason: null,
            nextPollAt: delay === null ? null : new Date(now.getTime() + delay),
          })
          .where(and(eq(schema.webShipments.id, shipment.id), eq(schema.webShipments.status, from ?? "booking")))
          .returning({ id: schema.webShipments.id });
        if (moved.length === 0) return;
        await tx
          .insert(schema.courierShipmentEvents)
          .values({ tenantId, shipmentId: shipment.id, source: "system", rawStatus: booked.rawStatus ?? "booked", status: "booked", note: `Booked with ${definition.name}: ${booked.trackingNumber}.`, dedupeKey: "booked", occurredAt: now })
          .onConflictDoNothing();
        await this.notify(tx, {
          shipmentId: shipment.id,
          orderId: shipment.orderId,
          from: from ?? "booking",
          to: "booked",
          // A courier that never reports collecting the parcel: booking is the last word before delivery.
          dispatched: !adapter.capabilities.reportsPickup,
          courierName: shipment.courier,
          actorId: shipment.bookedBy,
        });
      });
    await (this.sink ? this.sink.inTenantContext(tenantId, run) : run());
  }

  private async settleBooking(
    tenantId: string,
    shipment: WebShipment,
    set: { status: ShipmentStatus; lastError: string; nextPollAt?: Date },
    note: string,
    from: ShipmentStatus = "booking",
  ) {
    await this.db.runAs(tenantId, async (tx) => {
      const moved = await tx
        .update(schema.webShipments)
        .set({ status: set.status, lastError: set.lastError, statusAt: new Date(), nextPollAt: set.nextPollAt ?? null, ...(set.status === "failed" ? { needsAttention: false } : {}) })
        .where(and(eq(schema.webShipments.id, shipment.id), eq(schema.webShipments.status, from)))
        .returning({ id: schema.webShipments.id });
      if (moved.length === 0) return;
      await tx
        .insert(schema.courierShipmentEvents)
        .values({ tenantId, shipmentId: shipment.id, source: "system", rawStatus: set.status, status: set.status, note: note.slice(0, 500), dedupeKey: `${from}->${set.status}`, occurredAt: new Date() })
        .onConflictDoNothing();
    });
  }

  private async notify(tx: Transaction, change: ShipmentChange) {
    if (!this.sink) return;
    await this.sink.shipmentChanged(tx, change);
  }

  private async load(tenantId: string, shipmentId: string) {
    const shipment = await this.db.runAs(tenantId, (tx) =>
      tx.query.webShipments.findFirst({ where: (t, { eq: e }) => e(t.id, shipmentId), with: { account: true } }),
    );
    if (!shipment) throw new AppError(ERROR_CODES.NOT_FOUND, "That shipment does not exist.");
    if (!shipment.account) throw new AppError(ERROR_CODES.CONFLICT, "This shipment was entered by hand; it has no courier booking.");
    const { account, ...rest } = shipment;
    return { shipment: rest as WebShipment, account };
  }

  private parcelRequest(shipment: WebShipment, account: NonNullable<Awaited<ReturnType<CourierShipmentsService["load"]>>["account"]>): ParcelRequest {
    return {
      merchantRef: shipment.merchantRef ?? shipment.id,
      parcel: shipment.parcel!,
      weightKg: Number(shipment.weightKg ?? 0),
      codAmount: Money.toMinor(shipment.codAmount),
      declaredValue: Money.toMinor(shipment.parcel?.value ?? shipment.codAmount),
      currency: shipment.currency ?? "AED",
      pickup: this.pickupOf(account),
      defaults: account.defaults,
    };
  }

  private pickupOf(account: { pickup: CourierPickup | null; externalStoreId: string | null }): ParcelRequest["pickup"] {
    const p = account.pickup;
    return { contactName: p?.contactName ?? "", phone: p?.phone ?? "", address: p?.address ?? "", zone: p?.zone ?? "", area: p?.area, city: p?.city, storeId: account.externalStoreId };
  }

  /** A courier that takes whole units only (taka) cannot be asked to collect 1,250.50: refuse rather than round someone's money. */
  private codProblem(adapter: CourierAdapter, cod: bigint, currency: string | null): string | null {
    if (adapter.capabilities.codDecimals === 0 && Money.roundTo(cod, 0) !== cod) {
      return `${COURIERS[adapter.code].name} collects whole ${currency ?? "units"} only, and this order's cash to collect is ${Money.toDecimalString(cod, 2)}. Round the order total before booking.`;
    }
    return null;
  }

  private nextPollAt(status: ShipmentStatus, adapter: CourierAdapter): Date | null {
    const delay = nextPollDelay(status, adapter.capabilities.webhooks);
    return delay === null ? null : new Date(Date.now() + delay);
  }
}

/** Phone numbers, names, addresses and credentials never go into the event log. */
const REDACTED_KEYS = /phone|mobile|msisdn|token|secret|password|authorization|recipient|address|email|name/i;

export function redact(value: Record<string, unknown>, depth = 0): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value)) {
    if (REDACTED_KEYS.test(key)) out[key] = "[redacted]";
    else if (v && typeof v === "object" && !Array.isArray(v) && depth < 4) out[key] = redact(v as Record<string, unknown>, depth + 1);
    else out[key] = v;
  }
  return out;
}
