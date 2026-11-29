import { and, eq, inArray, schema, sql, type Transaction, type WebPayment } from "@devsfleet/db";
import type { DeliveryMethod, WebPaymentMethod } from "@devsfleet/shared-types";
import { AppError, ERROR_CODES, Money } from "@devsfleet/shared-utils";
import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Env } from "../../../config/env.js";
import { RequestContext } from "../../../common/context/request-context.js";
import { TenantDatabase } from "../../../database/tenant-database.service.js";
import { OrdersService } from "../../orders/orders.service.js";
import { StorefrontResolver } from "../context/storefront-resolver.service.js";
import { WebOrdersService } from "../orders/web-orders.service.js";
import { moneyView, type MoneyView } from "../pricing/money-view.js";
import { toWire } from "../wire.js";
import { BkashError } from "./bkash/bkash.client.js";
import { DevBkashProvider, type DevBkashDecision } from "./bkash/dev-bkash.provider.js";
import { DevPayProvider } from "./dev-pay.provider.js";
import { PaymentAccountsService } from "./payment-accounts.service.js";
import type { GatewayOutcome, PaymentProvider } from "./payment-provider.js";
import { verifyStripeEvent } from "./stripe.client.js";

export interface PaymentMethodOption {
  method: Uppercase<WebPaymentMethod>;
  label: string;
  available: boolean;
  reason?: string;
  /** Paid online at checkout before a cash-on-delivery order is placed (the delivery charge, by bKash). */
  payNow?: MoneyView;
}

/** The gateways this shop can take money through right now. */
export interface Gateways {
  card: PaymentProvider | null;
  bkash: PaymentProvider | null;
}

/** Where a shopper's return from a redirect gateway landed. */
export interface ReturnResult {
  state: "paid" | "pending" | "failed" | "expired";
  trackingToken: string;
  message?: string;
}

const CARD_METHODS: WebPaymentMethod[] = ["card", "apple_pay", "google_pay"];
/** Gateways that finish a payment only when we execute it after the shopper's approval. */
export const WALLET_PROVIDERS = ["bkash", "devbkash"] as const;
const LABELS: Record<WebPaymentMethod, string> = {
  card: "Credit / debit card",
  apple_pay: "Apple Pay",
  google_pay: "Google Pay",
  bkash: "bKash",
  cod: "Cash on delivery",
};
/** How long after creating a bKash payment the sweep starts asking about it: the shopper is usually still on bKash's page. */
const RECONCILE_AFTER_MINUTES = 2;

/**
 * Online payment for web orders.
 *
 * A gateway only ever moves a web order from `pending_payment` to `placed`.
 * The stock was already held when the order was placed, and the POS order is
 * the same row either way — paying does not create anything, it releases the
 * order to the warehouse.
 *
 * An order may be paid in parts: cash on delivery with the delivery charge
 * paid upfront by bKash has a bKash row (the advance) and a cod row (the rest).
 */
@Injectable()
export class StorefrontPaymentsService {
  private readonly logger = new Logger(StorefrontPaymentsService.name);
  private readonly devPayments: boolean;

  constructor(
    private readonly db: TenantDatabase,
    private readonly orders: OrdersService,
    private readonly webOrders: WebOrdersService,
    private readonly resolver: StorefrontResolver,
    private readonly accounts: PaymentAccountsService,
    config: ConfigService<Env, true>,
  ) {
    this.devPayments =
      config.get("STOREFRONT_DEV_PAYMENTS", { infer: true }) && config.get("NODE_ENV", { infer: true }) !== "production";
  }

  async gateways(tx: Transaction): Promise<Gateways> {
    return { card: await this.cardGateway(tx), bkash: await this.bkashGateway(tx) };
  }

  /** The tenant's card gateway: its own Stripe account, else the dev gateway when enabled. */
  private async cardGateway(tx: Transaction): Promise<PaymentProvider | null> {
    const { settings } = RequestContext.requireStorefront();
    if (!settings.checkout.card.enabled && !this.devPayments) return null;
    const account = settings.checkout.card.enabled ? await this.accounts.find(tx, "stripe") : undefined;
    const stripe = account ? this.accounts.stripe(account) : null;
    if (stripe) return stripe;
    return this.devPayments ? new DevPayProvider() : null;
  }

  /**
   * bKash, when the shop offers it: its own merchant account, only for a shop
   * that sells in taka (bKash takes nothing else), else the simulator in dev.
   */
  private async bkashGateway(tx: Transaction): Promise<PaymentProvider | null> {
    const { settings, tenantSettings } = RequestContext.requireStorefront();
    if (!settings.checkout.bkash.enabled) return null;
    if (tenantSettings.currency.base === "BDT") {
      const account = await this.accounts.find(tx, "bkash");
      const client = account ? this.accounts.bkash(account) : null;
      if (client) return client;
    }
    return this.devPayments ? new DevBkashProvider() : null;
  }

  /** The gateway a stored payment was taken on, to complete, query or refund it. */
  async gatewayFor(tx: Transaction, provider: string): Promise<PaymentProvider | null> {
    switch (provider) {
      case "stripe": {
        const account = await this.accounts.find(tx, "stripe", false);
        return account ? this.accounts.stripe(account) : null;
      }
      case "bkash": {
        const account = await this.accounts.find(tx, "bkash", false);
        return account ? this.accounts.bkash(account) : null;
      }
      case "devpay":
        return this.devPayments ? new DevPayProvider() : null;
      case "devbkash":
        return this.devPayments ? new DevBkashProvider() : null;
      default:
        return null;
    }
  }

  /**
   * The delivery charge a cash-on-delivery order pays upfront, or 0. Only for
   * a courier order with a charge, and only while bKash can take it — a shop
   * whose bKash account is switched off still sells on plain cash on delivery.
   */
  codAdvance(deliveryMethod: DeliveryMethod, deliveryGross: bigint, gateways: Gateways): bigint {
    const { settings } = RequestContext.requireStorefront();
    if (settings.checkout.bkash.codAdvance !== "delivery" || !gateways.bkash) return 0n;
    return deliveryMethod === "courier" && Money.isPositive(deliveryGross) ? deliveryGross : 0n;
  }

  options(total: bigint, deliveryMethod: DeliveryMethod, gateways: Gateways, advance = 0n): PaymentMethodOption[] {
    const { settings, tenantSettings } = RequestContext.requireStorefront();
    const money = (minor: bigint) => moneyView(minor, tenantSettings.currency.base, tenantSettings.currency.decimals);
    const card = CARD_METHODS.map((method) => ({
      method: toWire(method),
      label: LABELS[method],
      available: !!gateways.card,
      ...(gateways.card ? {} : { reason: "Online payment is not set up yet" }),
    }));
    const bkash: PaymentMethodOption[] = settings.checkout.bkash.enabled
      ? [
          {
            method: "BKASH",
            label: LABELS.bkash,
            available: !!gateways.bkash,
            ...(gateways.bkash ? {} : { reason: tenantSettings.currency.base === "BDT" ? "bKash is not set up yet" : "bKash takes payments in taka only" }),
          },
        ]
      : [];

    const cod = settings.checkout.cod;
    const codMax = Money.toMinor(cod.maxTotal);
    const codAvailable = cod.enabled && total <= codMax;
    return [
      ...bkash,
      ...card,
      {
        method: "COD",
        label: deliveryMethod === "pickup" ? "Pay at the store" : LABELS.cod,
        available: codAvailable,
        ...(codAvailable && Money.isPositive(advance) ? { payNow: money(advance) } : {}),
        ...(codAvailable
          ? {}
          : {
              reason: !cod.enabled
                ? "Not available"
                : `Available for orders up to ${Money.formatMoney(codMax, { currency: tenantSettings.currency.base })}`,
            }),
      },
    ];
  }

  /**
   * Open a gateway session for what is still owed online on an order that has
   * been placed and committed: the whole total, or the advance on a cash-on-
   * delivery order. Also the shopper's "try again" after a cancelled or
   * failed attempt. Outside any transaction: it is a network call, and a slow
   * gateway must not hold row locks on the stock it reserved.
   */
  async start(orderId: string): Promise<string> {
    const { siteUrl, tenantSettings } = RequestContext.requireStorefront();
    const tenantId = RequestContext.requireTenantId();

    // An earlier bKash attempt the shopper may have finished in another tab: settle it before opening another.
    const earlier = await this.db.run((tx) =>
      tx.query.webPayments.findMany({
        where: (t, { and: a, eq: e }) => a(e(t.orderId, orderId), e(t.status, "pending"), inArray(t.provider, [...WALLET_PROVIDERS])),
      }),
    );
    for (const payment of earlier) {
      const outcome = await this.settle(payment, { execute: true });
      if (outcome.state === "pending" && outcome.approved) {
        throw new AppError(ERROR_CODES.CONFLICT, "Your earlier bKash payment is still being confirmed. Please wait a minute.");
      }
      // Never approved: retire it, so only the new attempt can take money.
      if (outcome.state === "pending") await this.markFailed(payment.provider, payment.providerRef!, "Replaced by a new attempt.");
    }

    const { order, web, gateway, due, attempt } = await this.db.run(async (tx) => {
      const order = await tx.query.orders.findFirst({ where: (t, { eq: e }) => e(t.id, orderId) });
      const web = await tx.query.webOrders.findFirst({ where: (t, { eq: e }) => e(t.orderId, orderId) });
      const rows = await tx.query.webPayments.findMany({ where: (t, { eq: e }) => e(t.orderId, orderId) });
      if (!order || !web) return { order, web, gateway: null, due: 0n, attempt: 0 };
      const gateways = await this.gateways(tx);
      const viaBkash = web.paymentMethod === "bkash" || web.paymentMethod === "cod";
      const cash = rows.filter((r) => r.provider === "cod").reduce((sum, r) => Money.add(sum, Money.toMinor(r.amount)), 0n);
      const paidOnline = rows.filter((r) => r.provider !== "cod" && r.status === "paid").reduce((sum, r) => Money.add(sum, Money.toMinor(r.amount)), 0n);
      const due = Money.subtract(Money.subtract(Money.toMinor(order.total), cash), paidOnline);
      return { order, web, gateway: viaBkash ? gateways.bkash : gateways.card, due, attempt: rows.filter((r) => r.provider !== "cod").length + 1 };
    });
    if (!order || !web || !gateway) throw new AppError(ERROR_CODES.PAYMENT_FAILED, "Online payment is not available.");
    if (web.status !== "pending_payment" || !Money.isPositive(due)) {
      throw new AppError(ERROR_CODES.CONFLICT, "This order has nothing left to pay online.");
    }

    const amountMinor = Number(Money.roundTo(due, tenantSettings.currency.decimals) / 100n);
    let session;
    try {
      session = await gateway.createSession({
        orderId,
        orderNumber: order.orderNumber,
        tenantId,
        reference: `${order.orderNumber}-${attempt}`,
        amountMinor,
        currency: tenantSettings.currency.base,
        email: web.contactEmail,
        phone: web.contactPhone,
        trackingToken: web.trackingToken,
        successUrl: `${siteUrl}/checkout/success?order=${web.trackingToken}`,
        cancelUrl: `${siteUrl}/checkout?cancelled=${web.trackingToken}`,
        // In the path, not the query: bKash adds its own query parameters to this URL.
        returnUrl: `${siteUrl}/checkout/pay/return/${web.trackingToken}`,
      });
    } catch (error) {
      if (error instanceof BkashError) {
        this.logger.warn({ orderId, code: error.code, kind: error.kind }, "bKash refused to open a payment");
        throw new AppError(
          error.kind === "rejected" ? ERROR_CODES.PAYMENT_FAILED : ERROR_CODES.PAYMENT_GATEWAY_UNAVAILABLE,
          error.kind === "rejected" ? error.message : "bKash is not answering right now. Please try again in a minute.",
        );
      }
      throw error;
    }

    await this.db.run((tx) =>
      tx.insert(schema.webPayments).values({
        tenantId,
        orderId,
        provider: gateway.name,
        providerRef: session.providerRef,
        // The advance on a cash-on-delivery order is a bKash payment too.
        method: web.paymentMethod === "cod" ? "bkash" : web.paymentMethod,
        amount: Money.toDecimalString(due, 4),
        status: "pending",
      }),
    );
    return session.redirectUrl;
  }

  /** "Try again" from the checkout page after a cancelled or failed online payment. */
  async retry(trackingToken: string): Promise<{ url: string }> {
    const { siteUrl } = RequestContext.requireStorefront();
    const find = () => this.db.run((tx) => tx.query.webOrders.findFirst({ where: (t, { eq: e }) => e(t.trackingToken, trackingToken) }));
    const web = await find();
    // Card sessions are not retried here: an open Stripe session can still be paid, and a second one would take the money twice.
    if (!web || (web.paymentMethod !== "bkash" && web.paymentMethod !== "cod")) throw new AppError(ERROR_CODES.NOT_FOUND, "That order does not exist.");
    if (web.status === "cancelled") throw new AppError(ERROR_CODES.CONFLICT, "This order was cancelled because it was not paid in time.");
    try {
      if (web.status === "pending_payment") return { url: await this.start(web.orderId) };
    } catch (error) {
      // The earlier attempt turned out to be paid: the shopper is done.
      if ((await find())?.status !== "pending_payment") return { url: `${siteUrl}/checkout/success?order=${trackingToken}` };
      throw error;
    }
    return { url: `${siteUrl}/checkout/success?order=${trackingToken}` };
  }

  /**
   * The shopper is back from bKash. What the URL says is only a hint: the
   * payment counts when execute or query says so, for the amount we asked.
   */
  async completeReturn(trackingToken: string, providerRef: string, status: string): Promise<ReturnResult> {
    const found = await this.db.run(async (tx) => {
      const web = await tx.query.webOrders.findFirst({ where: (t, { eq: e }) => e(t.trackingToken, trackingToken) });
      const payment = web
        ? await tx.query.webPayments.findFirst({
            where: (t, { and: a, eq: e }) => a(e(t.orderId, web.orderId), e(t.providerRef, providerRef), inArray(t.provider, [...WALLET_PROVIDERS])),
          })
        : undefined;
      return web && payment ? { web, payment } : null;
    });
    // One answer for an unknown order and a payment that is not its own.
    if (!found) throw new AppError(ERROR_CODES.NOT_FOUND, "That payment does not exist.");

    let outcome = await this.settle(found.payment, { execute: status === "success" });
    if (status !== "success" && outcome.state === "pending") {
      // bKash still calls it "Initiated", but the shopper left its page: this attempt is over.
      const reason = status === "cancel" ? "You cancelled the bKash payment." : "The bKash payment did not go through.";
      await this.markFailed(found.payment.provider, providerRef, reason);
      outcome = { state: "failed", reason };
    }
    const web = await this.db.run((tx) => tx.query.webOrders.findFirst({ where: (t, { eq: e }) => e(t.orderId, found.web.orderId) }));
    if (web?.status === "cancelled") {
      return outcome.state === "paid"
        ? { state: "expired", trackingToken, message: "Your payment arrived after the order was cancelled. The shop will refund it." }
        : { state: "expired", trackingToken, message: "This order was cancelled because it was not paid in time." };
    }
    if (outcome.state === "paid") return { state: "paid", trackingToken };
    if (outcome.state === "pending") return { state: "pending", trackingToken, message: "We're still confirming your bKash payment." };
    return { state: "failed", trackingToken, message: outcome.reason };
  }

  /**
   * Find out where one pending online payment stands and record it. `execute`:
   * finish an approved payment (the shopper came back saying success, or the
   * sweep found it approved). Never executes for an order that is no longer
   * waiting — unexecuted, the shopper's money stays theirs.
   */
  async settle(payment: WebPayment, { execute }: { execute: boolean }): Promise<GatewayOutcome> {
    if (payment.status === "paid") return { state: "paid", amountMinor: 0, txnId: payment.providerTxnId ?? "", raw: {} };
    if (payment.status !== "pending" || !payment.providerRef) return { state: "failed", reason: "This payment attempt has ended. Please try again." };

    const { gateway, waiting } = await this.db.run(async (tx) => {
      const web = await tx.query.webOrders.findFirst({ where: (t, { eq: e }) => e(t.orderId, payment.orderId), columns: { status: true } });
      return { gateway: await this.gatewayFor(tx, payment.provider), waiting: web?.status === "pending_payment" };
    });
    if (!gateway?.status) return { state: "pending", approved: false }; // Stripe: its webhook decides.

    let outcome: GatewayOutcome;
    try {
      outcome = await gateway.status(payment.providerRef);
      if (outcome.state === "pending" && outcome.approved && waiting && execute && gateway.complete) {
        outcome = await gateway.complete(payment.providerRef);
      }
    } catch (error) {
      this.logger.warn({ paymentId: payment.id, err: error instanceof BkashError ? { code: error.code, kind: error.kind } : error }, "Could not settle an online payment");
      return { state: "pending", approved: false };
    }

    if (outcome.state === "paid") {
      await this.confirmPaid(payment.provider, payment.providerRef, outcome.amountMinor, { ...outcome.raw }, outcome.txnId);
    } else if (outcome.state === "failed") {
      await this.markFailed(payment.provider, payment.providerRef, outcome.reason);
    } else if (!waiting && !outcome.approved) {
      // The order lapsed and the shopper never approved: nothing can complete it any more.
      await this.markFailed(payment.provider, payment.providerRef, "The order was cancelled before the payment was approved.");
    }
    return outcome;
  }

  /**
   * The gateway says paid. Idempotent — a webhook arrives at least once, and
   * a shopper's return and the sweep may both get here — and the amount must
   * match the payment row to the fils, or nothing moves.
   */
  async confirmPaid(provider: string, providerRef: string, amountMinor: number, raw: Record<string, unknown>, txnId: string | null = null): Promise<void> {
    await this.db.run(async (tx) => {
      const payment = await tx.query.webPayments.findFirst({
        where: (t, { and: a, eq: e }) => a(e(t.provider, provider), e(t.providerRef, providerRef)),
      });
      if (!payment) throw new AppError(ERROR_CODES.NOT_FOUND, "Unknown payment.");
      if (payment.status === "paid") return;

      const expected = Number(Money.roundTo(Money.toMinor(payment.amount), 2) / 100n);
      if (amountMinor !== expected) {
        this.logger.error({ providerRef, amountMinor, expected }, "Paid amount does not match the order");
        throw new AppError(ERROR_CODES.PAYMENT_FAILED, "The amount paid does not match the order.");
      }

      await tx
        .update(schema.webPayments)
        .set({ status: "paid", raw, ...(txnId ? { providerTxnId: txnId } : {}) })
        .where(eq(schema.webPayments.id, payment.id));
      const web = await tx.query.webOrders.findFirst({ where: (t, { eq: e }) => e(t.orderId, payment.orderId) });
      if (!web) return;
      const order = await tx.query.orders.findFirst({ where: (t, { eq: e }) => e(t.id, payment.orderId), columns: { total: true } });
      const paidOnline = (await tx.query.webPayments.findMany({ where: (t, { and: a, eq: e }) => a(e(t.orderId, payment.orderId), e(t.status, "paid")) }))
        .filter((p) => p.provider !== "cod")
        .reduce((sum, p) => Money.add(sum, Money.toMinor(p.amount)), 0n);
      const paymentStatus = order && paidOnline >= Money.toMinor(order.total) ? "paid" : "partially_paid";
      const label = provider === "stripe" || provider === "devpay" ? "online" : "by bKash";
      const { tenantSettings } = RequestContext.requireStorefront();
      const amount = Money.formatMoney(Money.toMinor(payment.amount), { currency: tenantSettings.currency.base });
      const what = paymentStatus === "paid" ? `Paid ${label}` : `Delivery charge ${amount} paid ${label}; the rest is cash on delivery`;
      const ref = txnId ? ` (TrxID ${txnId})` : "";

      if (web.status === "pending_payment") {
        await tx
          .update(schema.webOrders)
          .set({ status: "placed", paymentStatus, placedAt: new Date() })
          .where(eq(schema.webOrders.orderId, web.orderId));
        await this.webOrders.recordEvent(tx, web.orderId, "placed", `${what}${ref}.`);
      } else {
        // Paid after the order lapsed. The money is real; staff refund it.
        await tx.update(schema.webOrders).set({ paymentStatus }).where(eq(schema.webOrders.orderId, web.orderId));
        await this.webOrders.recordEvent(tx, web.orderId, web.status, `Payment received after the order was cancelled${ref} — refund required.`, null, { notify: false });
        this.logger.warn({ orderId: web.orderId }, "Late payment on a cancelled web order");
      }
    });
  }

  async markFailed(provider: string, providerRef: string, reason?: string): Promise<void> {
    await this.db.run((tx) =>
      tx
        .update(schema.webPayments)
        .set({ status: "failed", ...(reason ? { raw: { failure: reason } } : {}) })
        .where(and(eq(schema.webPayments.provider, provider), eq(schema.webPayments.providerRef, providerRef), eq(schema.webPayments.status, "pending"))),
    );
  }

  /**
   * A Stripe webhook. It names the payment account in its URL; that account
   * says whose it is and which secret signs it. The tenant is set from the
   * account before anything is read, so the rest runs under RLS like any
   * storefront request.
   */
  async stripeWebhook(accountId: string, rawBody: Buffer | undefined, signature: string | undefined): Promise<void> {
    const account = await this.db.runAsPlatformAdmin(async (tx) =>
      tx.query.storefrontPaymentAccounts.findFirst({
        where: (t, { and: a, eq: e }) => a(e(t.id, accountId), e(t.provider, "stripe"), e(t.isActive, true)),
      }),
    );
    const secret = account ? this.accounts.stripeWebhookSecret(account) : null;
    const event = secret ? verifyStripeEvent(rawBody, signature, secret) : null;
    // One answer for an unknown account and a bad signature, so neither can be probed.
    if (!account || !event) throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Invalid webhook.");

    const storefront = await this.resolver.forTenant(account.tenantId);
    if (!storefront) return; // A dark shop: nothing to update, and Stripe must not retry forever.
    RequestContext.setStorefront(storefront);

    const session = event.data.object as { id?: string; payment_status?: string; amount_total?: number; payment_intent?: unknown };
    if (!session.id) return;
    if (
      (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") &&
      session.payment_status === "paid"
    ) {
      const intent = typeof session.payment_intent === "string" ? session.payment_intent : null;
      await this.confirmPaid("stripe", session.id, session.amount_total ?? 0, { eventId: event.id, paymentIntent: intent }, intent);
    } else if (event.type === "checkout.session.expired" || event.type === "checkout.session.async_payment_failed") {
      await this.markFailed("stripe", session.id);
    }
  }

  /** The dev gateway's "Pay" / "Decline" buttons. Refused unless dev payments are on. */
  async devComplete(providerRef: string, outcome: "success" | "fail"): Promise<{ status: string; trackingToken: string }> {
    if (!this.devPayments) throw new AppError(ERROR_CODES.NOT_FOUND, "Not found.");
    const payment = await this.db.run(async (tx) => {
      const found = await tx.query.webPayments.findFirst({
        where: (t, { and: a, eq: e }) => a(e(t.provider, "devpay"), e(t.providerRef, providerRef)),
      });
      const web = found ? await tx.query.webOrders.findFirst({ where: (t, { eq: e }) => e(t.orderId, found.orderId) }) : null;
      return found && web ? { ...found, trackingToken: web.trackingToken } : null;
    });
    if (!payment) throw new AppError(ERROR_CODES.NOT_FOUND, "Unknown payment.");

    if (outcome === "success") {
      await this.confirmPaid("devpay", providerRef, Number(Money.roundTo(Money.toMinor(payment.amount), 2) / 100n), { dev: true });
    } else {
      await this.markFailed("devpay", providerRef);
    }
    return { status: outcome, trackingToken: payment.trackingToken };
  }

  /** The bKash simulator page's buttons. Answers the URL bKash would send the shopper back to. */
  async devBkashDecide(providerRef: string, decision: DevBkashDecision): Promise<{ redirectUrl: string }> {
    if (!this.devPayments) throw new AppError(ERROR_CODES.NOT_FOUND, "Not found.");
    const redirectUrl = DevBkashProvider.decide(providerRef, decision);
    if (!redirectUrl) throw new AppError(ERROR_CODES.NOT_FOUND, "That test payment is no longer open.");
    return { redirectUrl };
  }

  /**
   * bKash payments the shopper never came back from (closed the tab, lost the
   * connection after the PIN): ask bKash, and finish the approved ones while
   * the order still waits. Run across every tenant by the payment sweep.
   */
  async reconcilePending(): Promise<number> {
    const pending = await this.db.runAsPlatformAdmin((tx) =>
      tx
        .select({ id: schema.webPayments.id, tenantId: schema.webPayments.tenantId })
        .from(schema.webPayments)
        .where(
          and(
            eq(schema.webPayments.status, "pending"),
            inArray(schema.webPayments.provider, [...WALLET_PROVIDERS]),
            sql`${schema.webPayments.createdAt} < now() - make_interval(mins => ${RECONCILE_AFTER_MINUTES})`,
          ),
        )
        .limit(100),
    );
    let settled = 0;
    for (const { id, tenantId } of pending) {
      await this.inTenant(tenantId, `reconcile-${id}`, async () => {
        const payment = await this.db.run((tx) => tx.query.webPayments.findFirst({ where: (t, { eq: e }) => e(t.id, id) }));
        if (!payment) return;
        const outcome = await this.settle(payment, { execute: true });
        if (outcome.state !== "pending") settled++;
      });
    }
    return settled;
  }

  /**
   * Online orders nobody paid for. Their stock hold is released by cancelling
   * the POS order, so an abandoned checkout cannot sit on the last unit.
   * Run across every tenant by the expiry sweep, one order at a time under
   * that order's own tenant. A bKash payment is asked about first, so an order
   * whose money arrived is never cancelled for want of a callback.
   */
  async expireUnpaid(olderThanMinutes: number): Promise<number> {
    const stale = await this.db.runAsPlatformAdmin((tx) =>
      tx
        .select({ orderId: schema.webOrders.orderId, tenantId: schema.webOrders.tenantId })
        .from(schema.webOrders)
        .where(
          and(
            eq(schema.webOrders.status, "pending_payment"),
            sql`${schema.webOrders.createdAt} < now() - make_interval(mins => ${olderThanMinutes})`,
          ),
        )
        .limit(200),
    );

    let expired = 0;
    for (const { orderId, tenantId } of stale) {
      await this.inTenant(tenantId, `expire-${orderId}`, async () => {
        const wallet = await this.db.run((tx) =>
          tx.query.webPayments.findMany({
            where: (t, { and: a, eq: e }) => a(e(t.orderId, orderId), e(t.status, "pending"), inArray(t.provider, [...WALLET_PROVIDERS])),
          }),
        );
        for (const payment of wallet) await this.settle(payment, { execute: true });

        await this.db.run(async (tx) => {
          const web = await tx.query.webOrders.findFirst({ where: (t, { eq: e }) => e(t.orderId, orderId) });
          // Paid between the scan and now: leave it.
          if (web?.status !== "pending_payment" || web.paymentStatus === "paid" || web.paymentStatus === "partially_paid") return;
          await this.orders.cancelInTransaction(tx, orderId, "Online payment was not completed in time.");
          await tx.update(schema.webOrders).set({ status: "cancelled" }).where(eq(schema.webOrders.orderId, orderId));
          await this.webOrders.recordEvent(tx, orderId, "cancelled", "Payment was not completed in time.", null, { notify: false });
          expired++;
        });

        // Whatever was still open can no longer complete: the order is gone.
        for (const payment of wallet) {
          const fresh = await this.db.run((tx) => tx.query.webPayments.findFirst({ where: (t, { eq: e }) => e(t.id, payment.id) }));
          if (fresh?.status === "pending") await this.settle(fresh, { execute: false });
        }
      });
    }
    return expired;
  }

  private async inTenant(tenantId: string, requestId: string, fn: () => Promise<void>): Promise<void> {
    const storefront = await this.resolver.forTenant(tenantId);
    if (!storefront) return;
    await RequestContext.run({ requestId, startedAt: Date.now() }, async () => {
      RequestContext.setStorefront(storefront);
      await fn();
    });
  }
}
