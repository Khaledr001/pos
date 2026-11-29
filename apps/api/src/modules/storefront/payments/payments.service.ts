import { randomBytes } from "node:crypto";
import { and, eq, inArray, schema, sql, type Transaction, type WebPayment } from "@devsfleet/db";
import { REGION_PRESETS, type DeliveryMethod, type WebPaymentMethod } from "@devsfleet/shared-types";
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
import { DevSslcommerzProvider, type DevSslcommerzDecision } from "./sslcommerz/dev-sslcommerz.provider.js";
import { ipnSignatureMatches, SSLCOMMERZ_MIN_MINOR, SslcommerzError } from "./sslcommerz/sslcommerz.client.js";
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
  /** Paid online at checkout before a cash-on-delivery order is placed (the delivery charge). */
  payNow?: MoneyView;
  /** How the shopper pays `payNow`: "bKash" or "online". */
  payNowVia?: string;
}

/** The gateways this shop can take money through right now. */
export interface Gateways {
  card: PaymentProvider | null;
  bkash: PaymentProvider | null;
  sslcommerz: PaymentProvider | null;
}

/** ৳10 in the Money minor scale (10^4): SSLCommerz's smallest payment. */
const SSLCOMMERZ_MIN = BigInt(SSLCOMMERZ_MIN_MINOR) * 100n;

/** Where a shopper's return from a redirect gateway landed. */
export interface ReturnResult {
  state: "paid" | "pending" | "failed" | "expired";
  trackingToken: string;
  message?: string;
}

const CARD_METHODS: WebPaymentMethod[] = ["card", "apple_pay", "google_pay"];
/**
 * Gateways that send the shopper away and back, and that we ask ourselves
 * where a payment stands (bKash: we execute it; SSLCommerz: we validate it).
 */
export const REDIRECT_PROVIDERS = ["bkash", "devbkash", "sslcommerz", "devsslcommerz"] as const;
const SSLCOMMERZ_PROVIDERS = ["sslcommerz", "devsslcommerz"];
/** A redirect gateway's methods, as the order records them. */
const REDIRECT_METHODS: WebPaymentMethod[] = ["bkash", "sslcommerz"];
const LABELS: Record<WebPaymentMethod, string> = {
  card: "Credit / debit card",
  apple_pay: "Apple Pay",
  google_pay: "Google Pay",
  bkash: "bKash",
  sslcommerz: "Card, mobile banking & net banking",
  cod: "Cash on delivery",
};
/** How an event or a shopper names the gateway that took the money. */
const PAID_VIA: Record<string, string> = {
  stripe: "online",
  devpay: "online",
  bkash: "by bKash",
  devbkash: "by bKash",
  sslcommerz: "online (SSLCommerz)",
  devsslcommerz: "online (SSLCommerz)",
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
    return { card: await this.cardGateway(tx), bkash: await this.bkashGateway(tx), sslcommerz: await this.sslcommerzGateway(tx) };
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

  /**
   * SSLCommerz, when the shop offers it: its own store, for a shop selling in
   * taka and a server SSLCommerz can send shoppers back to; else the simulator in dev.
   */
  private async sslcommerzGateway(tx: Transaction): Promise<PaymentProvider | null> {
    const { settings, tenantSettings } = RequestContext.requireStorefront();
    if (!settings.checkout.sslcommerz.enabled) return null;
    if (tenantSettings.currency.base === "BDT") {
      const account = await this.accounts.find(tx, "sslcommerz");
      const client = account ? this.accounts.sslcommerz(account) : null;
      if (client) return client;
    }
    return this.devSslcommerz();
  }

  private devSslcommerz(): DevSslcommerzProvider | null {
    const base = this.devPayments ? this.accounts.sslcommerzCallbackBase("dev") : null;
    return base ? new DevSslcommerzProvider(base) : null;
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
      case "sslcommerz": {
        const account = await this.accounts.find(tx, "sslcommerz", false);
        return account ? this.accounts.sslcommerz(account) : null;
      }
      case "devsslcommerz":
        return this.devSslcommerz();
      default:
        return null;
    }
  }

  /**
   * The delivery charge a cash-on-delivery order pays upfront, or 0. Only for
   * a courier order with a charge, and only while the chosen gateway can take
   * it — a shop whose gateway is switched off still sells on plain cash on
   * delivery. SSLCommerz takes nothing below ৳10.
   */
  codAdvance(deliveryMethod: DeliveryMethod, deliveryGross: bigint, gateways: Gateways): bigint {
    const { settings } = RequestContext.requireStorefront();
    const { advance, advanceVia } = settings.checkout.cod;
    if (advance !== "delivery" || !gateways[advanceVia]) return 0n;
    if (advanceVia === "sslcommerz" && deliveryGross < SSLCOMMERZ_MIN) return 0n;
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
    const sslOk = !!gateways.sslcommerz && total >= SSLCOMMERZ_MIN;
    const ssl: PaymentMethodOption[] = settings.checkout.sslcommerz.enabled
      ? [
          {
            method: "SSLCOMMERZ",
            label: LABELS.sslcommerz,
            available: sslOk,
            ...(sslOk
              ? {}
              : {
                  reason: gateways.sslcommerz
                    ? "Available for orders of ৳10 or more"
                    : tenantSettings.currency.base === "BDT"
                      ? "Online payment is not set up yet"
                      : "Takes payments in taka only",
                }),
          },
        ]
      : [];

    const cod = settings.checkout.cod;
    const codMax = Money.toMinor(cod.maxTotal);
    const codAvailable = cod.enabled && total <= codMax;
    return [
      ...bkash,
      ...ssl,
      ...card,
      {
        method: "COD",
        label: deliveryMethod === "pickup" ? "Pay at the store" : LABELS.cod,
        available: codAvailable,
        ...(codAvailable && Money.isPositive(advance) ? { payNow: money(advance), payNowVia: cod.advanceVia === "bkash" ? "bKash" : "online" } : {}),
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

    // An earlier attempt the shopper may have finished in another tab: settle it before opening another.
    const earlier = await this.db.run((tx) =>
      tx.query.webPayments.findMany({
        where: (t, { and: a, eq: e }) => a(e(t.orderId, orderId), e(t.status, "pending"), inArray(t.provider, [...REDIRECT_PROVIDERS])),
      }),
    );
    for (const payment of earlier) {
      const outcome = await this.settle(payment, { execute: true });
      if (outcome.state === "pending" && outcome.approved) {
        throw new AppError(ERROR_CODES.CONFLICT, "Your earlier payment is still being confirmed. Please wait a minute.");
      }
      // bKash, never approved: retire it, so only the new attempt can take money. An SSLCommerz page
      // stays payable until it expires, so it stays pending and its IPN or the sweep still lands it.
      if (outcome.state === "pending" && !SSLCOMMERZ_PROVIDERS.includes(payment.provider)) {
        await this.markFailed(payment.provider, payment.providerRef!, "Replaced by a new attempt.");
      }
    }

    const { order, web, gateway, via, due, attempt, customer, itemCount } = await this.db.run(async (tx) => {
      const order = await tx.query.orders.findFirst({ where: (t, { eq: e }) => e(t.id, orderId) });
      const web = await tx.query.webOrders.findFirst({ where: (t, { eq: e }) => e(t.orderId, orderId) });
      const rows = await tx.query.webPayments.findMany({ where: (t, { eq: e }) => e(t.orderId, orderId) });
      if (!order || !web) return { order, web, gateway: null, via: null, due: 0n, attempt: 0, customer: undefined, itemCount: 0 };
      const gateways = await this.gateways(tx);
      const { advanceVia } = RequestContext.requireStorefront().settings.checkout.cod;
      const via: WebPaymentMethod = web.paymentMethod === "cod" ? advanceVia : web.paymentMethod;
      const gateway = via === "bkash" ? gateways.bkash : via === "sslcommerz" ? gateways.sslcommerz : gateways.card;
      const address = (web.shippingAddress ?? {}) as Record<string, string>;
      const { region } = RequestContext.requireStorefront().settings;
      const items = await tx.query.orderItems.findMany({ where: (t, { eq: e }) => e(t.orderId, orderId), columns: { id: true } });
      const cash = rows.filter((r) => r.provider === "cod").reduce((sum, r) => Money.add(sum, Money.toMinor(r.amount)), 0n);
      const paidOnline = rows.filter((r) => r.provider !== "cod" && r.status === "paid").reduce((sum, r) => Money.add(sum, Money.toMinor(r.amount)), 0n);
      const due = Money.subtract(Money.subtract(Money.toMinor(order.total), cash), paidOnline);
      return {
        order,
        web,
        gateway,
        via,
        due,
        attempt: rows.filter((r) => r.provider !== "cod").length + 1,
        customer: {
          name: address.fullName || web.contactName,
          address: [address.street, address.building, address.area].filter(Boolean).join(", "),
          city: region.zones.find((z) => z.code === address.emirate)?.name ?? address.emirate ?? "",
          postcode: address.postcode || null,
          country: REGION_PRESETS[region.country]?.label ?? region.country,
        },
        itemCount: items.length,
      };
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
        // Unique across every shop on the platform (SSLCommerz's tran_id and our index are not per tenant), and ≤30 characters.
        reference: `${order.orderNumber.slice(0, 22)}-${attempt}${randomBytes(2).toString("hex")}`,
        amountMinor,
        currency: tenantSettings.currency.base,
        email: web.contactEmail,
        phone: web.contactPhone,
        trackingToken: web.trackingToken,
        successUrl: `${siteUrl}/checkout/success?order=${web.trackingToken}`,
        cancelUrl: `${siteUrl}/checkout?cancelled=${web.trackingToken}`,
        // In the path, not the query: bKash adds its own query parameters to this URL.
        returnUrl: `${siteUrl}/checkout/pay/return/${web.trackingToken}`,
        customer,
        shipping: web.deliveryMethod,
        itemCount,
      });
    } catch (error) {
      if (error instanceof BkashError || error instanceof SslcommerzError) {
        const name = error instanceof BkashError ? "bKash" : "SSLCommerz";
        this.logger.warn({ orderId, gateway: name, kind: error.kind }, "A gateway refused to open a payment");
        throw new AppError(
          error.kind === "rejected" ? ERROR_CODES.PAYMENT_FAILED : ERROR_CODES.PAYMENT_GATEWAY_UNAVAILABLE,
          error.kind === "rejected" ? error.message : `${name} is not answering right now. Please try again in a minute.`,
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
        // The advance on a cash-on-delivery order is recorded under the gateway that took it.
        method: via!,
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
    if (!web || (!REDIRECT_METHODS.includes(web.paymentMethod) && web.paymentMethod !== "cod")) throw new AppError(ERROR_CODES.NOT_FOUND, "That order does not exist.");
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
            where: (t, { and: a, eq: e }) => a(e(t.orderId, web.orderId), e(t.providerRef, providerRef), inArray(t.provider, [...REDIRECT_PROVIDERS])),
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
  async settle(payment: WebPayment, { execute, proof }: { execute: boolean; proof?: string }): Promise<GatewayOutcome> {
    if (payment.status === "paid") return { state: "paid", amountMinor: 0, txnId: payment.providerTxnId ?? "", raw: {} };
    // A retired attempt is looked at again only with the gateway's proof in hand: SSLCommerz can still
    // take money on a page we stopped waiting for, and that money has to be recorded (and refunded).
    const reopen = payment.status === "failed" && !!proof;
    if ((payment.status !== "pending" && !reopen) || !payment.providerRef) return { state: "failed", reason: "This payment attempt has ended. Please try again." };

    const { gateway, waiting } = await this.db.run(async (tx) => {
      const web = await tx.query.webOrders.findFirst({ where: (t, { eq: e }) => e(t.orderId, payment.orderId), columns: { status: true } });
      return { gateway: await this.gatewayFor(tx, payment.provider), waiting: web?.status === "pending_payment" };
    });
    if (!gateway?.status) return { state: "pending", approved: false }; // Stripe: its webhook decides.

    let outcome: GatewayOutcome;
    try {
      outcome = proof && gateway.validate ? await gateway.validate(proof, payment.providerRef) : await gateway.status(payment.providerRef);
      if (reopen && outcome.state !== "paid") return outcome;
      if (outcome.state === "pending" && outcome.approved && waiting && execute && gateway.complete) {
        outcome = await gateway.complete(payment.providerRef);
      }
    } catch (error) {
      const err = error instanceof BkashError ? { code: error.code, kind: error.kind } : error instanceof SslcommerzError ? { kind: error.kind, message: error.message } : error;
      this.logger.warn({ paymentId: payment.id, err }, "Could not settle an online payment");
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
      const label = PAID_VIA[provider] ?? "online";
      const { tenantSettings } = RequestContext.requireStorefront();
      const amount = Money.formatMoney(Money.toMinor(payment.amount), { currency: tenantSettings.currency.base });
      const what = paymentStatus === "paid" ? `Paid ${label}` : `Delivery charge ${amount} paid ${label}; the rest is cash on delivery`;
      const ref = txnId ? ` (TrxID ${txnId})` : "";

      // The gateway's own fraud flag (SSLCommerz risk_level 1): the money is recorded, the goods wait for a person.
      const hold =
        raw.riskLevel === "1" ? `High-risk payment${typeof raw.riskTitle === "string" && raw.riskTitle ? ` (${raw.riskTitle})` : ""} — check the customer before shipping.` : null;

      if (web.status === "pending_payment") {
        await tx
          .update(schema.webOrders)
          .set({ status: "placed", paymentStatus, placedAt: new Date(), ...(hold ? { holdReason: hold.slice(0, 200), heldAt: new Date() } : {}) })
          .where(eq(schema.webOrders.orderId, web.orderId));
        await this.webOrders.recordEvent(tx, web.orderId, "placed", `${what}${ref}.`);
        if (hold) await this.webOrders.recordEvent(tx, web.orderId, "placed", `Held for review: ${hold}`, null, { notify: false });
      } else {
        // Money for an order that was not waiting for it: paid after it lapsed, or a second attempt
        // that went through after the first. It is real; staff refund it.
        await tx.update(schema.webOrders).set({ paymentStatus: web.status === "cancelled" ? paymentStatus : web.paymentStatus }).where(eq(schema.webOrders.orderId, web.orderId));
        const note =
          web.status === "cancelled"
            ? `Payment received after the order was cancelled${ref} — refund required.`
            : `A second online payment arrived for an order already paid${ref} — refund one of them.`;
        await this.webOrders.recordEvent(tx, web.orderId, web.status, note, null, { notify: false });
        this.logger.warn({ orderId: web.orderId }, "Online payment for an order that was not waiting for one");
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
            inArray(schema.webPayments.provider, [...REDIRECT_PROVIDERS]),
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
            where: (t, { and: a, eq: e }) => a(e(t.orderId, orderId), e(t.status, "pending"), inArray(t.provider, [...REDIRECT_PROVIDERS])),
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

  // ---------------------------------------------------------------------------
  // SSLCommerz callbacks. They reach the API host directly, with no shop
  // hostname: the account id in the URL says whose payment it is, and the
  // tenant is set from it before anything is read.

  /**
   * The shopper is back from SSLCommerz (a form POST to our API). What the
   * form says is only a hint: a payment counts when the Validation API says
   * so for this payment. Answers where to send the shopper's browser next.
   */
  async sslcommerzReturn(accountId: string, result: string, fields: Record<string, string>): Promise<string> {
    const found = await this.findSslcommerzPayment(accountId, fields.tran_id);
    // One answer for an unknown account, an unknown payment and someone else's payment.
    if (!found) throw new AppError(ERROR_CODES.NOT_FOUND, "That payment does not exist.");

    const url = await this.inTenant(found.tenantId, `sslcz-return-${found.payment.id}`, async () => {
      const { siteUrl } = RequestContext.requireStorefront();
      let outcome = await this.settle(found.payment, { execute: true, proof: result === "success" ? fields.val_id : undefined });
      if (result !== "success" && outcome.state === "pending") {
        // SSLCommerz has nothing on it yet, but the shopper left its page: this attempt is over.
        const reason = result === "cancel" ? "You cancelled the payment." : "The payment did not go through.";
        await this.markFailed(found.payment.provider, found.payment.providerRef!, reason);
        outcome = { state: "failed", reason };
      }
      const web = await this.db.run((tx) => tx.query.webOrders.findFirst({ where: (t, { eq: e }) => e(t.orderId, found.payment.orderId) }));
      if (!web) throw new AppError(ERROR_CODES.NOT_FOUND, "That payment does not exist.");
      const back = (state: ReturnResult["state"], message: string) =>
        `${siteUrl}/checkout/pay/return/${web.trackingToken}?gateway=sslcommerz&state=${state}&message=${encodeURIComponent(message)}`;
      if (web.status === "cancelled") {
        return back(
          "expired",
          outcome.state === "paid" ? "Your payment arrived after the order was cancelled. The shop will refund it." : "This order was cancelled because it was not paid in time.",
        );
      }
      if (outcome.state === "paid") return `${siteUrl}/checkout/success?order=${web.trackingToken}`;
      if (outcome.state === "pending") return back("pending", "We're still confirming your payment.");
      return back("failed", outcome.reason);
    });
    if (!url) throw new AppError(ERROR_CODES.NOT_FOUND, "That payment does not exist.");
    return url;
  }

  /** SSLCommerz's IPN. Same rule as the return: the Validation API decides, and a repeat changes nothing. */
  async sslcommerzIpn(accountId: string, fields: Record<string, string>): Promise<void> {
    const found = await this.findSslcommerzPayment(accountId, fields.tran_id);
    if (!found) throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Invalid notification.");
    if (found.storePassword && !ipnSignatureMatches(fields, found.storePassword)) {
      // Not enforced until a real sandbox IPN confirms the documented hash steps; the Validation API decides anyway.
      this.logger.warn({ paymentId: found.payment.id }, "SSLCommerz IPN signature did not match the documented scheme");
    }
    const valid = fields.status === "VALID" || fields.status === "VALIDATED";
    await this.inTenant(found.tenantId, `sslcz-ipn-${found.payment.id}`, async () => {
      await this.settle(found.payment, { execute: true, proof: valid ? fields.val_id : undefined });
    });
  }

  /** The bKash simulator's sibling: the SSLCommerz test page's buttons. */
  async devSslcommerzDecide(providerRef: string, decision: DevSslcommerzDecision): Promise<{ action: string; fields: Record<string, string> }> {
    if (!this.devPayments) throw new AppError(ERROR_CODES.NOT_FOUND, "Not found.");
    const post = DevSslcommerzProvider.decide(providerRef, decision);
    if (!post) throw new AppError(ERROR_CODES.NOT_FOUND, "That test payment is no longer open.");
    return post;
  }

  private async findSslcommerzPayment(accountId: string, tranId: string | undefined) {
    if (!tranId) return null;
    if (accountId === "dev") {
      if (!this.devPayments) return null;
      const payment = await this.db.runAsPlatformAdmin((tx) =>
        tx.query.webPayments.findFirst({ where: (t, { and: a, eq: e }) => a(e(t.provider, "devsslcommerz"), e(t.providerRef, tranId)) }),
      );
      return payment ? { payment, tenantId: payment.tenantId, storePassword: null } : null;
    }
    if (!/^[0-9a-f-]{36}$/i.test(accountId)) return null;
    return this.db.runAsPlatformAdmin(async (tx) => {
      const account = await tx.query.storefrontPaymentAccounts.findFirst({
        where: (t, { and: a, eq: e }) => a(e(t.id, accountId), e(t.provider, "sslcommerz")),
      });
      if (!account) return null;
      const payment = await tx.query.webPayments.findFirst({
        where: (t, { and: a, eq: e }) => a(e(t.provider, "sslcommerz"), e(t.providerRef, tranId), e(t.tenantId, account.tenantId)),
      });
      const storePassword = (this.accounts.credentials<{ storePassword: string }>(account).storePassword as string | undefined) ?? null;
      return payment ? { payment, tenantId: account.tenantId, storePassword } : null;
    });
  }

  // ---------------------------------------------------------------------------
  // Refunds a gateway is still processing

  /**
   * Refunds SSLCommerz accepted but had not finished: ask again until each is
   * refunded (the order then becomes refunded and the shopper is told) or
   * turned down (the payment counts as paid again, for staff to retry).
   */
  async reconcileRefunds(): Promise<number> {
    const pending = await this.db.runAsPlatformAdmin((tx) =>
      tx
        .select({ id: schema.webPayments.id, tenantId: schema.webPayments.tenantId })
        .from(schema.webPayments)
        .where(eq(schema.webPayments.status, "refund_pending"))
        .limit(100),
    );
    let settled = 0;
    for (const { id, tenantId } of pending) {
      await this.inTenant(tenantId, `refund-${id}`, async () => {
        const payment = await this.db.run((tx) => tx.query.webPayments.findFirst({ where: (t, { eq: e }) => e(t.id, id) }));
        if (!payment?.refundRef) return;
        const gateway = await this.db.run((tx) => this.gatewayFor(tx, payment.provider));
        if (!gateway?.refundStatus) return;
        let state: "refunded" | "pending" | "failed";
        try {
          state = await gateway.refundStatus(payment.refundRef);
        } catch (error) {
          this.logger.warn({ paymentId: id, err: error instanceof SslcommerzError ? error.message : error }, "Could not check a refund");
          return;
        }
        if (state === "pending") return;
        await this.db.run(async (tx) => {
          if (state === "refunded") {
            await tx.update(schema.webPayments).set({ status: "refunded", refundedAmount: payment.amount }).where(eq(schema.webPayments.id, id));
            await this.finishRefundIfDone(tx, payment.orderId, null);
          } else {
            await tx.update(schema.webPayments).set({ status: "paid", refundRef: null }).where(eq(schema.webPayments.id, id));
            await tx.update(schema.webOrders).set({ paymentStatus: "paid" }).where(eq(schema.webOrders.orderId, payment.orderId));
            const web = await tx.query.webOrders.findFirst({ where: (t, { eq: e }) => e(t.orderId, payment.orderId) });
            await this.webOrders.recordEvent(tx, payment.orderId, web?.status ?? "cancelled", "The gateway did not complete the refund. Try the refund again.", null, { notify: false });
          }
        });
        settled++;
      });
    }
    return settled;
  }

  /** Once no online payment on the order is paid or still being refunded, the order is refunded and the shopper told. */
  async finishRefundIfDone(tx: Transaction, orderId: string, actorId: string | null): Promise<boolean> {
    const rows = await tx.query.webPayments.findMany({ where: (t, { eq: e }) => e(t.orderId, orderId) });
    const online = rows.filter((r) => r.provider !== "cod");
    if (online.some((r) => r.status === "paid" || r.status === "refund_pending")) return false;
    const refunded = online.filter((r) => r.status === "refunded").reduce((sum, r) => Money.add(sum, Money.toMinor(r.amount)), 0n);
    const { tenantSettings } = RequestContext.requireStorefront();
    await tx.update(schema.webOrders).set({ status: "refunded", paymentStatus: "refunded" }).where(eq(schema.webOrders.orderId, orderId));
    await this.webOrders.recordEvent(tx, orderId, "refunded", `Refunded ${Money.formatMoney(refunded, { currency: tenantSettings.currency.base })} to the original payment.`, actorId);
    return true;
  }

  private async inTenant<T>(tenantId: string, requestId: string, fn: () => Promise<T>): Promise<T | null> {
    const storefront = await this.resolver.forTenant(tenantId);
    if (!storefront) return null;
    return RequestContext.run({ requestId, startedAt: Date.now() }, async () => {
      RequestContext.setStorefront(storefront);
      return fn();
    });
  }
}
