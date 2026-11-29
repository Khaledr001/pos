import { and, asc, count, desc, eq, ilike, or, schema, sql, type SQL, type Transaction } from "@devsfleet/db";
import { COURIERS, SHIPMENT_STATUS_LABELS, type WebOrderStatus } from "@devsfleet/shared-types";
import { AppError, ERROR_CODES, Money } from "@devsfleet/shared-utils";
import { Injectable } from "@nestjs/common";
import { RequestContext } from "../../../common/context/request-context.js";
import { containsPattern } from "../../../common/db/list-query.js";
import { TenantDatabase } from "../../../database/tenant-database.service.js";
import { OrdersService } from "../../orders/orders.service.js";
import { StorefrontResolver } from "../context/storefront-resolver.service.js";
import { canTransition, HANDOVER, nextStatuses } from "../orders/web-order-status.js";
import { WebOrdersService } from "../orders/web-orders.service.js";
import { StorefrontPaymentsService } from "../payments/payments.service.js";
import { toWire } from "../wire.js";
import type { ListWebOrdersDto, ReleaseHoldDto, ShipmentDto, TransitionDto } from "./dto.js";

const GATEWAY_NAMES: Record<string, string> = { stripe: "Stripe", bkash: "bKash", sslcommerz: "SSLCommerz", devpay: "test card gateway", devbkash: "bKash (test)", devsslcommerz: "SSLCommerz (test)" };

/**
 * The online order desk: staff moving web orders through packing, dispatch
 * and hand-over.
 *
 * Hand-over (delivered / collected) is where a web order stops being an
 * order and becomes a sale. It goes through OrdersService.fulfill and
 * therefore SalesService — the same stock movement, invoice numbering and
 * permission checks as an order collected at the counter, under the staff
 * member who handed it over. There is no web-only way to invoice.
 */
@Injectable()
export class OrderDeskService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly orders: OrdersService,
    private readonly webOrders: WebOrdersService,
    private readonly resolver: StorefrontResolver,
    private readonly payments: StorefrontPaymentsService,
  ) {}

  async list(dto: ListWebOrdersDto) {
    return this.withStorefront(() =>
      this.db.run(async (tx) => {
        const search = containsPattern(dto.q);
        const shipmentWhere = (condition: SQL) =>
          sql`EXISTS (SELECT 1 FROM ${schema.webShipments} WHERE ${schema.webShipments.orderId} = ${schema.webOrders.orderId} AND ${condition})`;
        const where = and(
          dto.status ? eq(schema.webOrders.status, dto.status) : undefined,
          dto.courier === "awaiting" ? shipmentWhere(sql`${schema.webShipments.handoverState} = 'awaiting'`) : undefined,
          dto.courier === "attention" ? shipmentWhere(sql`${schema.webShipments.needsAttention}`) : undefined,
          dto.held ? sql`${schema.webOrders.holdReason} IS NOT NULL` : undefined,
          search
            ? or(
                ilike(schema.orders.orderNumber, search),
                ilike(schema.webOrders.contactName, search),
                ilike(schema.webOrders.contactEmail, search),
                ilike(schema.webOrders.contactPhone, search),
              )
            : undefined,
        );
        const sortColumn = {
          createdAt: schema.webOrders.createdAt,
          orderNumber: schema.orders.orderNumber,
          total: schema.orders.total,
        }[dto.sortBy];
        const [total] = await tx
          .select({ value: count() })
          .from(schema.webOrders)
          .innerJoin(schema.orders, eq(schema.webOrders.orderId, schema.orders.id))
          .where(where);
        const rows = await tx
          .select({
            id: schema.orders.id,
            orderNumber: schema.orders.orderNumber,
            status: schema.webOrders.status,
            paymentStatus: schema.webOrders.paymentStatus,
            paymentMethod: schema.webOrders.paymentMethod,
            deliveryMethod: schema.webOrders.deliveryMethod,
            contactName: schema.webOrders.contactName,
            contactPhone: schema.webOrders.contactPhone,
            total: schema.orders.total,
            branchName: schema.branches.name,
            placedAt: schema.webOrders.placedAt,
            createdAt: schema.webOrders.createdAt,
            held: sql<boolean>`${schema.webOrders.holdReason} IS NOT NULL`,
          })
          .from(schema.webOrders)
          .innerJoin(schema.orders, eq(schema.webOrders.orderId, schema.orders.id))
          .innerJoin(schema.branches, eq(schema.orders.branchId, schema.branches.id))
          .where(where)
          .orderBy(
            dto.sortOrder === "asc" ? asc(sortColumn) : desc(sortColumn),
            desc(schema.webOrders.orderId),
          )
          .limit(dto.pageSize)
          .offset((dto.page - 1) * dto.pageSize);

        const counts = await tx
          .select({ status: schema.webOrders.status, value: count() })
          .from(schema.webOrders)
          .groupBy(schema.webOrders.status);
        const [courierCounts] = await tx
          .select({
            awaiting: sql<number>`count(*) FILTER (WHERE ${schema.webShipments.handoverState} = 'awaiting')::int`,
            attention: sql<number>`count(*) FILTER (WHERE ${schema.webShipments.needsAttention})::int`,
          })
          .from(schema.webShipments);
        const [heldCount] = await tx
          .select({ value: count() })
          .from(schema.webOrders)
          .where(sql`${schema.webOrders.holdReason} IS NOT NULL`);

        return {
          items: rows.map((r) => ({ ...r, status: toWire(r.status), paymentStatus: toWire(r.paymentStatus), paymentMethod: toWire(r.paymentMethod), deliveryMethod: toWire(r.deliveryMethod) })),
          total: total?.value ?? 0,
          page: dto.page,
          pageSize: dto.pageSize,
          countsByStatus: Object.fromEntries(counts.map((c) => [toWire(c.status), c.value])),
          courierCounts: { awaiting: courierCounts?.awaiting ?? 0, attention: courierCounts?.attention ?? 0 },
          heldCount: heldCount?.value ?? 0,
        };
      }),
    );
  }

  async detail(id: string) {
    return this.withStorefront(() =>
      this.db.run(async (tx) => {
        const view = await this.webOrders.view(tx, id);
        const web = await this.requireWeb(tx, id);
        const order = await tx.query.orders.findFirst({ where: (t, { eq: e }) => e(t.id, id) });
        const payments = await tx.query.webPayments.findMany({
          where: (t, { eq: e }) => e(t.orderId, id),
          orderBy: (t, { desc: d }) => d(t.createdAt),
        });
        const courierShipments = await tx.query.webShipments.findMany({
          where: (t, { eq: e }) => e(t.orderId, id),
          orderBy: (t, { desc: d }) => d(t.createdAt),
          with: { account: { columns: { label: true, courier: true } }, events: { orderBy: (t, { desc: d }) => d(t.occurredAt), limit: 30 } },
        });
        return {
          ...view,
          posStatus: order?.status ?? null,
          branchId: order?.branchId ?? null,
          customerId: order?.customerId ?? null,
          payments: payments.map((p) => ({
            id: p.id,
            provider: p.provider,
            providerRef: p.providerRef,
            providerTxnId: p.providerTxnId,
            method: toWire(p.method),
            amount: p.amount,
            status: toWire(p.status),
            createdAt: p.createdAt,
          })),
          nextStatuses: nextStatuses(web.status, web.deliveryMethod).map(toWire),
          // Everything staff need about each parcel; the shopper's view (WebOrdersService.view) shows far less.
          courierShipments: courierShipments.map((s) => {
            const capabilities = s.account ? COURIERS[s.account.courier].capabilities : null;
            return {
              id: s.id,
              provider: s.provider,
              courier: s.courier,
              accountLabel: s.account?.label ?? null,
              status: s.status,
              statusLabel: SHIPMENT_STATUS_LABELS[s.status] ?? s.status,
              rawStatus: s.rawStatus,
              trackingNumber: s.trackingNumber,
              trackingUrl: s.trackingUrl,
              codAmount: s.codAmount,
              codCollected: s.codCollected,
              courierFee: s.courierFee,
              currency: s.currency,
              weightKg: s.weightKg,
              handoverState: s.handoverState,
              needsAttention: s.needsAttention,
              attentionReason: s.attentionReason,
              lastError: s.lastError,
              remittedAt: s.remittedAt,
              remittanceRef: s.remittanceRef,
              createdAt: s.createdAt,
              can: {
                cancel: s.provider !== "manual" && s.status === "booked" && !!capabilities?.cancel,
                refresh: s.provider !== "manual" && !["delivered", "partially_delivered", "returned", "cancelled", "failed", "booking"].includes(s.status),
                label: s.provider !== "manual" && !!s.externalId && !!capabilities?.label,
                simulate: s.provider === "sandbox" && !["delivered", "partially_delivered", "returned", "cancelled", "failed"].includes(s.status),
                confirmDelivery: s.handoverState === "awaiting" && s.status === "delivered",
                returnReceived: s.provider !== "manual" && s.handoverState !== "done" && ["returned", "return_in_transit", "on_hold", "cancelled"].includes(s.status),
              },
              events: s.events.map((e) => ({ status: e.status, rawStatus: e.rawStatus, note: e.note, source: e.source, at: e.occurredAt, codCollected: e.codCollected })),
            };
          }),
          hold: web.holdReason ? { reason: web.holdReason, at: web.heldAt } : null,
          canRefund:
            web.status === "cancelled" &&
            (web.paymentStatus === "paid" || web.paymentStatus === "partially_paid") &&
            payments.some((p) => p.status === "paid" && p.provider !== "cod"),
        };
      }),
    );
  }

  async transition(id: string, dto: TransitionDto) {
    const user = RequestContext.requireUser();
    const to = dto.status as WebOrderStatus;

    const web = await this.withStorefront(() => this.db.run((tx) => this.requireWeb(tx, id)));
    if (web.holdReason && to !== "cancelled") {
      throw new AppError(ERROR_CODES.CONFLICT, `This order is held for review: ${web.holdReason} Release the hold first, or cancel it.`);
    }
    if (!canTransition(web.status, to, web.deliveryMethod)) {
      throw new AppError(
        ERROR_CODES.CONFLICT,
        `A ${web.deliveryMethod} order that is ${web.status.replace(/_/g, " ")} cannot become ${to.replace(/_/g, " ")}.`,
      );
    }

    if (HANDOVER.includes(to)) {
      await this.handOver(id, web, dto);
    } else {
      await this.withStorefront(() =>
        this.db.run(async (tx) => {
          if (to === "cancelled") {
            await this.orders.cancelInTransaction(tx, id, dto.note ?? "Cancelled from the online order desk.");
          } else if (to === "ready_for_pickup") {
            await this.orders.markReadyInTransaction(tx, id);
          }
          await tx.update(schema.webOrders).set({ status: to }).where(eq(schema.webOrders.orderId, id));
          const refundNote = to === "cancelled" && (web.paymentStatus === "paid" || web.paymentStatus === "partially_paid") ? " Paid online — refund it from this order if it should be returned." : "";
          // A cancelled order is no longer waiting on anyone's review.
          if (to === "cancelled" && web.holdReason) await tx.update(schema.webOrders).set({ holdReason: null, heldAt: null }).where(eq(schema.webOrders.orderId, id));
          await this.webOrders.recordEvent(tx, id, to, `${dto.note ?? ""}${refundNote}`.trim() || null, user.id);
        }),
      );
    }
    return this.detail(id);
  }

  async addShipment(id: string, dto: ShipmentDto) {
    return this.withStorefront(async () => {
      await this.db.run(async (tx) => {
        const web = await this.requireWeb(tx, id);
        if (web.deliveryMethod !== "courier") {
          throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Only a courier order has a shipment.");
        }
        await tx.insert(schema.webShipments).values({
          tenantId: RequestContext.requireTenantId(),
          orderId: id,
          courier: dto.courier,
          trackingNumber: dto.trackingNumber ?? null,
          trackingUrl: dto.trackingUrl ?? null,
        });
      });
      return this.detail(id);
    });
  }

  /** Staff checked a held order (a high-risk payment) and let it go on. */
  async releaseHold(id: string, dto: ReleaseHoldDto) {
    const user = RequestContext.requireUser();
    await this.withStorefront(() =>
      this.db.run(async (tx) => {
        const web = await this.requireWeb(tx, id);
        if (!web.holdReason) throw new AppError(ERROR_CODES.CONFLICT, "This order is not held.");
        await tx.update(schema.webOrders).set({ holdReason: null, heldAt: null }).where(eq(schema.webOrders.orderId, id));
        await this.webOrders.recordEvent(tx, id, web.status, `Hold released: ${dto.note}`, user.id, { notify: false });
      }),
    );
    return this.detail(id);
  }

  /**
   * Return the online payments of a cancelled order, through the gateway each
   * was taken on: the whole order, or the advance of a cash-on-delivery
   * order. Cash on delivery has nothing to return — it was never collected.
   * A gateway that is still processing a refund (SSLCommerz) leaves the
   * payment "refund pending"; the payment sweep finishes it.
   */
  async refund(id: string) {
    const user = RequestContext.requireUser();
    return this.withStorefront(async () => {
      const { web, paid } = await this.db.run(async (tx) => {
        const web = await this.requireWeb(tx, id);
        const paid = await tx.query.webPayments.findMany({
          where: (t, { and: a, eq: e, ne: n }) => a(e(t.orderId, id), e(t.status, "paid"), n(t.provider, "cod")),
        });
        return { web, paid };
      });
      if (web.status !== "cancelled") throw new AppError(ERROR_CODES.CONFLICT, "Cancel the order before refunding it.");
      if (paid.length === 0) throw new AppError(ERROR_CODES.CONFLICT, "This order has no online payment to refund.");

      const { tenantSettings } = RequestContext.requireStorefront();
      for (const payment of paid) {
        const amountMinor = Number(Money.roundTo(Money.toMinor(payment.amount), 2) / 100n);
        const gateway = await this.db.run((tx) => this.payments.gatewayFor(tx, payment.provider));
        const name = GATEWAY_NAMES[payment.provider] ?? payment.provider;
        if (!gateway) throw new AppError(ERROR_CODES.PAYMENT_FAILED, `The ${name} account this was paid on is no longer connected. Refund it from ${name}.`);
        let result;
        try {
          result = await gateway.refund({ providerRef: payment.providerRef!, providerTxnId: payment.providerTxnId }, amountMinor, `Order cancelled (${web.trackingToken.slice(0, 8)})`);
        } catch (error) {
          throw new AppError(ERROR_CODES.PAYMENT_FAILED, `The refund was not accepted: ${error instanceof Error ? error.message : "gateway error"}`);
        }
        // One payment at a time, so a refund that fails half way leaves the ones already returned recorded.
        await this.db.run(async (tx) => {
          if (result && result.state === "pending") {
            await tx.update(schema.webPayments).set({ status: "refund_pending", refundRef: result.ref }).where(eq(schema.webPayments.id, payment.id));
            await tx.update(schema.webOrders).set({ paymentStatus: "refund_pending" }).where(eq(schema.webOrders.orderId, id));
            const amount = Money.formatMoney(Money.toMinor(payment.amount), { currency: tenantSettings.currency.base });
            await this.webOrders.recordEvent(tx, id, web.status, `Refund of ${amount} sent to ${name}; waiting for it to complete.`, user.id, { notify: false });
          } else {
            await tx.update(schema.webPayments).set({ status: "refunded", refundedAmount: payment.amount }).where(eq(schema.webPayments.id, payment.id));
          }
        });
      }

      await this.db.run((tx) => this.payments.finishRefundIfDone(tx, id, user.id));
      return this.detail(id);
    });
  }

  // ---------------------------------------------------------------------------

  /**
   * Goods handed over: fulfil the POS order into a sale. Outside a shared
   * transaction because fulfil and SalesService open their own; the web row
   * moves only after the sale exists, so a refused sale changes nothing.
   */
  private async handOver(id: string, web: typeof schema.webOrders.$inferSelect, dto: TransitionDto) {
    const user = RequestContext.requireUser();
    const { items, total, online } = await this.withStorefront(() =>
      this.db.run(async (tx) => {
        const order = await tx.query.orders.findFirst({ where: (t, { eq: e }) => e(t.id, id) });
        const items = await tx.query.orderItems.findMany({ where: (t, { eq: e }) => e(t.orderId, id) });
        const online = await tx.query.webPayments.findMany({
          where: (t, { and: a, eq: e, ne: n }) => a(e(t.orderId, id), e(t.status, "paid"), n(t.provider, "cod")),
        });
        return { items, total: order!.total, online };
      }),
    );

    // What was paid online (all of it, or a bKash advance), then whatever is still owed in cash.
    const payments: { method: "cash" | "card" | "bank_transfer"; amount: string; reference?: string }[] = online.map((p) => onlineTender(p, web.trackingToken));
    const rest = online.reduce((owed, p) => Money.subtract(owed, Money.toMinor(p.amount)), Money.toMinor(total));
    if (Money.isPositive(rest)) {
      if (!dto.payment) throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Record how this cash-on-delivery order was paid.");
      payments.push({
        method: dto.payment.method,
        amount: Money.toDecimalString(rest, 4),
        ...(dto.payment.reference ? { reference: dto.payment.reference } : {}),
      });
    }
    const prepaid = !Money.isPositive(rest);

    await this.withStorefront(() =>
      this.orders.fulfill(id, {
        lines: items
          .map((item) => ({
            orderItemId: item.id,
            quantity: Number(Money.toDecimalString(Money.subtract(Money.toMinor(item.quantity), Money.toMinor(item.fulfilledQuantity)), 4)),
          }))
          .filter((line) => line.quantity > 0),
        cashSessionId: dto.payment?.cashSessionId ?? null,
        payments,
      }),
    );

    await this.withStorefront(() =>
      this.db.run(async (tx) => {
        await tx
          .update(schema.webOrders)
          .set({ status: dto.status as WebOrderStatus, paymentStatus: "paid" })
          .where(eq(schema.webOrders.orderId, id));
        if (!prepaid) {
          await tx
            .update(schema.webPayments)
            .set({ status: "paid" })
            .where(and(eq(schema.webPayments.orderId, id), eq(schema.webPayments.provider, "cod")));
        }
        await this.webOrders.recordEvent(tx, id, dto.status as WebOrderStatus, dto.note ?? null, user.id);
      }),
    );
  }

  private async requireWeb(tx: Transaction, id: string) {
    const web = await tx.query.webOrders.findFirst({ where: (t, { eq: e }) => e(t.orderId, id) });
    if (!web) throw new AppError(ERROR_CODES.NOT_FOUND, "That online order does not exist.");
    return web;
  }

  /**
   * Staff routes have a tenant but no storefront scope. The order views
   * format money with the storefront's currency settings, so the scope is
   * attached here — resolved from the staff member's own tenant, never from
   * anything in the request.
   */
  private async withStorefront<T>(fn: () => Promise<T>): Promise<T> {
    if (!RequestContext.get()?.storefront) {
      const tenantId = RequestContext.requireTenantId();
      const storefront = await this.resolver.forTenant(tenantId, { evenIfDark: true });
      if (!storefront) throw new AppError(ERROR_CODES.STOREFRONT_NOT_FOUND, "Set up the online store first.");
      const store = RequestContext.get()!;
      const userTenant = store.tenantId;
      RequestContext.setStorefront(storefront);
      // setStorefront also sets the tenant; it is the same one, by construction.
      if (store.tenantId !== userTenant) throw new Error("Storefront scope changed the request's tenant");
    }
    return fn();
  }
}

/**
 * An online payment as a tender on the sale. Wallet and SSLCommerz money lands
 * in the shop's bank like a transfer, and the POS has no wallet tender yet, so
 * they are recorded as bank transfers carrying the gateway's transaction id.
 */
function onlineTender(p: { provider: string; providerRef: string | null; providerTxnId: string | null; amount: string }, trackingToken: string) {
  if (p.provider === "bkash" || p.provider === "devbkash") {
    return { method: "bank_transfer" as const, amount: p.amount, reference: `bkash:${p.providerTxnId ?? p.providerRef ?? trackingToken}`.slice(0, 100) };
  }
  if (p.provider === "sslcommerz" || p.provider === "devsslcommerz") {
    return { method: "bank_transfer" as const, amount: p.amount, reference: `sslcommerz:${p.providerTxnId ?? p.providerRef ?? trackingToken}`.slice(0, 100) };
  }
  return { method: "card" as const, amount: p.amount, reference: p.providerRef ?? `web:${trackingToken}` };
}
