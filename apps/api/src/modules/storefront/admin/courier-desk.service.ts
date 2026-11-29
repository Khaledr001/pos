import { and, count, eq, schema, type Transaction } from "@devsfleet/db";
import {
  COURIERS,
  SHIPMENT_STATUS_LABELS,
  type ShipmentParcel,
  type ShipmentStatus,
} from "@devsfleet/shared-types";
import { AppError, ERROR_CODES, Money, normalizePhone } from "@devsfleet/shared-utils";
import { Injectable } from "@nestjs/common";
import { RequestContext } from "../../../common/context/request-context.js";
import { TenantDatabase } from "../../../database/tenant-database.service.js";
import { CourierShipmentsService } from "../../couriers/courier-shipments.service.js";
import { OrdersService } from "../../orders/orders.service.js";
import { StorefrontResolver } from "../context/storefront-resolver.service.js";
import { WebOrdersService } from "../orders/web-orders.service.js";
import type { BookCourierDto, ConfirmDeliveryDto, ReturnReceivedDto, SimulateShipmentDto } from "./dto.js";
import { OrderDeskService } from "./order-desk.service.js";

/** Orders that can be booked: confirmed by the shop, not yet on their way. */
const BOOKABLE = ["placed", "confirmed", "packed"];
const LIVE_BOOKING_INDEX = "uq_web_shipments_live_booking";

/**
 * The order desk's courier actions for web orders: book a parcel, follow it,
 * confirm its delivery, take a return back. The courier side (calling the
 * courier, applying its reports) is CourierShipmentsService; this decides what
 * a booking for a given web order contains and what the order does after.
 *
 * Confirming a delivery is the ordinary hand-over (OrderDeskService.transition
 * to "delivered"), pre-filled with the courier as the way the cash came in, so
 * the sale and tax invoice are made exactly as for any other order, under the
 * staff member who confirms.
 */
@Injectable()
export class CourierDeskService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly couriers: CourierShipmentsService,
    private readonly desk: OrderDeskService,
    private readonly orders: OrdersService,
    private readonly webOrders: WebOrdersService,
    private readonly resolver: StorefrontResolver,
  ) {}

  /** What a booking would send, for the dialog: accounts to choose from, the parcel, the cash to collect. */
  async preview(orderId: string) {
    return this.withStorefront(() =>
      this.db.run(async (tx) => {
        const { web, order } = await this.requireCourierOrder(tx, orderId);
        const accounts = await tx.query.courierAccounts.findMany({
          where: (t, { and: a, eq: e, isNull: n }) => a(e(t.isActive, true), n(t.deletedAt)),
          orderBy: (t, { asc }) => [asc(t.label)],
        });
        const suggested = accounts.find((a) => a.branchId === order.branchId) ?? accounts.find((a) => a.isDefault) ?? accounts[0] ?? null;
        const cod = await this.codFor(tx, web, order.total);
        const { tenantSettings } = RequestContext.requireStorefront();
        return {
          accounts: accounts.map((a) => ({
            id: a.id,
            label: a.label,
            courier: a.courier,
            courierName: COURIERS[a.courier].name,
            mode: a.mode,
            hasPickup: !!a.pickup,
            codDecimals: COURIERS[a.courier].capabilities.codDecimals,
            canQuote: COURIERS[a.courier].capabilities.quote,
          })),
          suggestedAccountId: suggested?.id ?? null,
          parcel: this.parcelFor(web, order.total),
          weightKg: Number(web.weightKg ?? 0),
          codAmount: Money.toDecimalString(cod),
          currency: tenantSettings.currency.base,
          orderTotal: Money.toDecimalString(Money.toMinor(order.total)),
          isCod: cod > 0n,
        };
      }),
    );
  }

  /** The courier's price for this parcel, where it quotes. */
  async quote(orderId: string, dto: Pick<BookCourierDto, "accountId" | "weightKg" | "collectCod">) {
    const tenantId = RequestContext.requireTenantId();
    const request = await this.withStorefront(() =>
      this.db.run(async (tx) => {
        const { web, order } = await this.requireCourierOrder(tx, orderId);
        const { tenantSettings } = RequestContext.requireStorefront();
        const cod = dto.collectCod === false ? 0n : await this.codFor(tx, web, order.total);
        return {
          merchantRef: order.orderNumber,
          parcel: this.parcelFor(web, order.total),
          weightKg: dto.weightKg ?? Number(web.weightKg ?? 0),
          codAmount: cod,
          declaredValue: Money.toMinor(order.total),
          currency: tenantSettings.currency.base,
          pickup: { contactName: "", phone: "", address: "", zone: "" },
          defaults: {},
        };
      }),
    );
    const fee = await this.couriers.quote(tenantId, request, dto.accountId);
    return { fee: fee === null ? null : Money.toDecimalString(fee) };
  }

  async book(orderId: string, dto: BookCourierDto) {
    const user = RequestContext.requireUser();
    const tenantId = RequestContext.requireTenantId();
    const shipmentId = await this.withStorefront(() =>
      this.db.run(async (tx) => {
        const { web, order } = await this.requireCourierOrder(tx, orderId, { booking: true });
        const account = await tx.query.courierAccounts.findFirst({
          where: (t, { and: a, eq: e, isNull: n }) => a(e(t.id, dto.accountId), e(t.isActive, true), n(t.deletedAt)),
        });
        if (!account) throw new AppError(ERROR_CODES.COURIER_NOT_CONFIGURED, "That courier account is not connected or is switched off.");
        if (account.courier !== "sandbox" && !account.pickup) {
          throw new AppError(ERROR_CODES.COURIER_NOT_CONFIGURED, "Add the pickup address to this courier account first, in Settings → Couriers.");
        }
        const { tenantSettings } = RequestContext.requireStorefront();
        const cod = dto.collectCod === false ? 0n : await this.codFor(tx, web, order.total);
        const [{ value: earlier } = { value: 0 }] = await tx.select({ value: count() }).from(schema.webShipments).where(eq(schema.webShipments.orderId, orderId));
        const parcel: ShipmentParcel = { ...this.parcelFor(web, order.total), ...(dto.note ? { note: dto.note } : {}), ...(dto.description ? { description: dto.description } : {}) };
        try {
          const [row] = await tx
            .insert(schema.webShipments)
            .values({
              tenantId,
              orderId,
              courier: COURIERS[account.courier].name,
              provider: account.courier,
              accountId: account.id,
              merchantRef: `${order.orderNumber}-${earlier + 1}`,
              status: "booking",
              codAmount: Money.toDecimalString(cod),
              currency: tenantSettings.currency.base,
              weightKg: String(dto.weightKg ?? web.weightKg ?? 0),
              parcel,
              bookedBy: user.id,
            })
            .returning({ id: schema.webShipments.id });
          return row!.id;
        } catch (error) {
          if (constraintOf(error) === LIVE_BOOKING_INDEX) {
            throw new AppError(ERROR_CODES.SHIPMENT_ALREADY_BOOKED, "This order already has a courier booking. Cancel it first to book again.");
          }
          throw error;
        }
      }),
    );
    // Outside the transaction: the courier is called with nothing held open.
    await this.couriers.book(tenantId, shipmentId);
    return this.desk.detail(orderId);
  }

  async cancel(orderId: string, shipmentId: string) {
    const user = RequestContext.requireUser();
    await this.requireShipment(orderId, shipmentId);
    await this.couriers.cancel(RequestContext.requireTenantId(), shipmentId, user.id);
    return this.desk.detail(orderId);
  }

  async refresh(orderId: string, shipmentId: string) {
    const user = RequestContext.requireUser();
    await this.requireShipment(orderId, shipmentId);
    await this.couriers.refresh(RequestContext.requireTenantId(), shipmentId, "staff", user.id);
    return this.desk.detail(orderId);
  }

  async label(orderId: string, shipmentId: string): Promise<{ pdf: Buffer; filename: string }> {
    const shipment = await this.requireShipment(orderId, shipmentId);
    const pdf = await this.couriers.label(RequestContext.requireTenantId(), shipmentId);
    return { pdf, filename: `label-${(shipment.trackingNumber ?? shipment.id).replace(/[^A-Za-z0-9_-]/g, "")}.pdf` };
  }

  /**
   * Move a test-courier parcel along by hand, through the same path a real
   * courier's report takes. Refused for any real courier.
   */
  async simulate(orderId: string, shipmentId: string, dto: SimulateShipmentDto) {
    const user = RequestContext.requireUser();
    const shipment = await this.requireShipment(orderId, shipmentId);
    if (shipment.provider !== "sandbox") throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Only parcels booked with the test courier can be moved by hand.");
    const status = dto.status as ShipmentStatus;
    const delivered = status === "delivered" || status === "partially_delivered";
    await this.couriers.applyReports(
      RequestContext.requireTenantId(),
      shipmentId,
      [
        {
          externalId: shipment.externalId ?? shipment.id,
          rawStatus: status,
          status,
          occurredAt: new Date(),
          note: `Simulated: ${SHIPMENT_STATUS_LABELS[status]}.`,
          dedupeKey: `simulated:${status}:${Date.now()}`,
          ...(delivered ? { codCollected: dto.codCollected !== undefined ? Money.toMinor(dto.codCollected) : Money.toMinor(shipment.codAmount), courierFee: Money.toMinor(shipment.courierFee ?? "0") } : {}),
        },
      ],
      "staff",
      user.id,
    );
    return this.desk.detail(orderId);
  }

  /**
   * The courier delivered: hand the order over (sale + tax invoice) under the
   * staff member confirming. A cash-on-delivery order is recorded as paid by
   * the courier's remittance; the remittance report tracks the payout.
   */
  async confirmDelivery(orderId: string, dto: ConfirmDeliveryDto) {
    const shipment = await this.requireShipment(orderId, dto.shipmentId);
    if (shipment.handoverState !== "awaiting") throw new AppError(ERROR_CODES.CONFLICT, "The courier has not reported this parcel as delivered.");
    if (shipment.status === "partially_delivered") {
      throw new AppError(ERROR_CODES.CONFLICT, "Partly delivered parcels can't be confirmed in one step yet. Record what was delivered at the counter and the rest as a return.");
    }
    await this.desk.transition(orderId, {
      status: "delivered",
      note: dto.note ?? `Delivered by ${shipment.courier}.`,
      payment: { method: "bank_transfer", reference: `${shipment.provider}:${shipment.trackingNumber ?? shipment.externalId ?? shipment.id}`.slice(0, 100) },
    });
    await this.db.run((tx) =>
      tx.update(schema.webShipments).set({ handoverState: "done", needsAttention: false, attentionReason: null }).where(eq(schema.webShipments.id, shipment.id)),
    );
    return this.desk.detail(orderId);
  }

  /**
   * The parcel came back. The order is cancelled and its reserved stock goes
   * back on the shelf; no sale was ever made. A paid order is then refunded
   * from the order as usual.
   */
  async returnReceived(orderId: string, dto: ReturnReceivedDto) {
    const user = RequestContext.requireUser();
    const shipment = await this.requireShipment(orderId, dto.shipmentId);
    if (shipment.status !== "returned" && !dto.note) {
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, "The courier has not reported this parcel as returned. Add a note saying why you are taking it back.");
    }
    if (shipment.handoverState === "done") throw new AppError(ERROR_CODES.CONFLICT, "This parcel's delivery was already confirmed; take it back as a sale return instead.");
    await this.withStorefront(() =>
      this.db.run(async (tx) => {
        const web = await tx.query.webOrders.findFirst({ where: (t, { eq: e }) => e(t.orderId, orderId) });
        if (!web || web.status === "cancelled" || web.status === "refunded" || web.status === "delivered") {
          throw new AppError(ERROR_CODES.CONFLICT, "This order can no longer be taken back.");
        }
        await this.orders.cancelInTransaction(tx, orderId, dto.note ?? `Returned by ${shipment.courier}.`);
        // A shipped order cannot be cancelled from the status buttons (the goods are out); a returned parcel is the exception.
        await tx.update(schema.webOrders).set({ status: "cancelled" }).where(eq(schema.webOrders.orderId, orderId));
        await tx
          .update(schema.webShipments)
          .set({ handoverState: "done", needsAttention: false, attentionReason: null })
          .where(and(eq(schema.webShipments.id, shipment.id), eq(schema.webShipments.orderId, orderId)));
        const refundNote = web.paymentStatus === "paid" || web.paymentStatus === "partially_paid" ? " Paid online — refund it from this order if it should be returned." : "";
        await this.webOrders.recordEvent(tx, orderId, "cancelled", `${dto.note ?? `Returned by ${shipment.courier}.`}${refundNote}`, user.id);
      }),
    );
    return this.desk.detail(orderId);
  }

  // ---------------------------------------------------------------------------

  private async requireCourierOrder(tx: Transaction, orderId: string, { booking = false }: { booking?: boolean } = {}) {
    const web = await tx.query.webOrders.findFirst({ where: (t, { eq: e }) => e(t.orderId, orderId) });
    if (!web) throw new AppError(ERROR_CODES.NOT_FOUND, "That online order does not exist.");
    // Looking is fine; sending the goods waits until someone has checked the payment.
    if (booking && web.holdReason) throw new AppError(ERROR_CODES.CONFLICT, `This order is held for review: ${web.holdReason} Release the hold first.`);
    if (web.deliveryMethod !== "courier") throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Only a courier order can be booked with a courier.");
    if (!BOOKABLE.includes(web.status)) throw new AppError(ERROR_CODES.CONFLICT, `A ${web.status.replace(/_/g, " ")} order can't be booked.`);
    const order = await tx.query.orders.findFirst({ where: (t, { eq: e }) => e(t.id, orderId) });
    if (!order) throw new AppError(ERROR_CODES.NOT_FOUND, "That online order does not exist.");
    return { web, order };
  }

  private async requireShipment(orderId: string, shipmentId: string) {
    const shipment = await this.db.run((tx) =>
      tx.query.webShipments.findFirst({ where: (t, { and: a, eq: e }) => a(e(t.id, shipmentId), e(t.orderId, orderId)) }),
    );
    if (!shipment) throw new AppError(ERROR_CODES.NOT_FOUND, "That shipment does not belong to this order.");
    return shipment;
  }

  /**
   * Cash to collect: what a cash-on-delivery order still owes — the whole
   * total, or the rest after a delivery charge paid upfront by bKash.
   */
  private async codFor(tx: Transaction, web: { orderId: string; paymentMethod: string; paymentStatus: string }, total: string): Promise<bigint> {
    if (web.paymentMethod !== "cod" || web.paymentStatus === "paid") return 0n;
    const paid = await tx.query.webPayments.findMany({
      where: (t, { and: a, eq: e, ne: n }) => a(e(t.orderId, web.orderId), e(t.status, "paid"), n(t.provider, "cod")),
      columns: { amount: true },
    });
    const owed = paid.reduce((rest, p) => Money.subtract(rest, Money.toMinor(p.amount)), Money.toMinor(total));
    return Money.isPositive(owed) ? owed : 0n;
  }

  /** The recipient and address, as checkout captured them. */
  private parcelFor(
    web: { contactName: string; contactPhone: string; shippingAddress: Record<string, string> | null },
    total: string,
  ): ShipmentParcel {
    const a = web.shippingAddress ?? {};
    const { region } = RequestContext.requireStorefront().settings;
    const zoneName = region.zones.find((z) => z.code === a.emirate)?.name ?? a.emirate ?? "";
    const phone = a.phone || web.contactPhone;
    return {
      recipientName: a.fullName || web.contactName,
      phone: normalizePhone(phone, region.callingCode) ?? phone,
      address: [a.building, a.street, a.area, a.landmark].filter((part) => part?.trim()).join(", "),
      zone: a.emirate ?? "",
      area: [a.area, zoneName].filter(Boolean).join(", ") || undefined,
      items: 1,
      value: Money.toDecimalString(Money.toMinor(total)),
    };
  }

  private async withStorefront<T>(fn: () => Promise<T>): Promise<T> {
    if (!RequestContext.get()?.storefront) {
      const storefront = await this.resolver.forTenant(RequestContext.requireTenantId(), { evenIfDark: true });
      if (!storefront) throw new AppError(ERROR_CODES.STOREFRONT_NOT_FOUND, "Set up the online store first.");
      RequestContext.setStorefront(storefront);
    }
    return fn();
  }
}

function constraintOf(error: unknown): string | undefined {
  const e = error as { constraint_name?: string; constraint?: string; cause?: { constraint_name?: string; constraint?: string } };
  return e?.constraint_name ?? e?.constraint ?? e?.cause?.constraint_name ?? e?.cause?.constraint;
}
