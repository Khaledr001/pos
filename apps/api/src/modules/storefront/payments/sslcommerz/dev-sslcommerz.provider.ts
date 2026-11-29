import { randomBytes } from "node:crypto";
import type { GatewayOutcome, PaymentProvider, PaymentSession, PaymentSessionRequest } from "../payment-provider.js";

type SimState = "created" | "paid" | "risky" | "failed" | "cancelled";

interface SimPayment {
  amountMinor: number;
  state: SimState;
  valId: string | null;
  bankTranId: string | null;
  callbackBase: string;
}

/** One process's simulated SSLCommerz. Lost on restart — a payment it forgot fails, as an expired session would. */
const payments = new Map<string, SimPayment>();

export type DevSslcommerzDecision = "pay" | "pay_risky" | "fail" | "cancel";

/**
 * A pretend SSLCommerz for local development and automated tests: the same
 * session → hosted page → form POST back → validation steps, with the
 * shopper's side on a storefront test page that posts a real form to the
 * API's return URL. Refused unless STOREFRONT_DEV_PAYMENTS is on.
 */
export class DevSslcommerzProvider implements PaymentProvider {
  readonly name = "devsslcommerz";

  constructor(private readonly callbackBase: string) {}

  async createSession(request: PaymentSessionRequest): Promise<PaymentSession> {
    const providerRef = request.reference;
    payments.set(providerRef, { amountMinor: request.amountMinor, state: "created", valId: null, bankTranId: null, callbackBase: this.callbackBase });
    const url = new URL(request.successUrl);
    url.pathname = "/checkout/pay/dev-sslcommerz";
    url.search = "";
    url.searchParams.set("ref", providerRef);
    url.searchParams.set("amount", String(request.amountMinor));
    return { providerRef, redirectUrl: url.toString() };
  }

  /** The test page's buttons: what SSLCommerz would post back to the shop, and where. */
  static decide(providerRef: string, decision: DevSslcommerzDecision): { action: string; fields: Record<string, string> } | null {
    const payment = payments.get(providerRef);
    if (!payment || payment.state !== "created") return null;
    const result = decision === "fail" ? "fail" : decision === "cancel" ? "cancel" : "success";
    if (result === "success") {
      payment.state = decision === "pay_risky" ? "risky" : "paid";
      payment.valId = `DEVVAL${randomBytes(5).toString("hex").toUpperCase()}`;
      payment.bankTranId = `DEVBTX${randomBytes(4).toString("hex").toUpperCase()}`;
    } else {
      payment.state = result === "fail" ? "failed" : "cancelled";
    }
    const status = result === "success" ? "VALID" : result === "fail" ? "FAILED" : "CANCELLED";
    return {
      action: `${payment.callbackBase}/return/${result}`,
      fields: { tran_id: providerRef, status, ...(payment.valId ? { val_id: payment.valId } : {}) },
    };
  }

  async validate(valId: string, tranId: string): Promise<GatewayOutcome> {
    const payment = payments.get(tranId);
    if (!payment || payment.valId !== valId || (payment.state !== "paid" && payment.state !== "risky")) {
      return { state: "failed", reason: "SSLCommerz does not recognise this payment." };
    }
    const risky = payment.state === "risky";
    return {
      state: "paid",
      amountMinor: payment.amountMinor,
      txnId: payment.bankTranId!,
      raw: { valId, bankTranId: payment.bankTranId, cardType: "VISA-Dutch Bangla", cardNo: "411111XXXXXX1111", riskLevel: risky ? "1" : "0", riskTitle: risky ? "Pending verification" : "Safe", simulated: true },
    };
  }

  async status(tranId: string): Promise<GatewayOutcome> {
    const payment = payments.get(tranId);
    if (!payment) return { state: "failed", reason: "The test payment no longer exists." };
    if (payment.valId && (payment.state === "paid" || payment.state === "risky")) return this.validate(payment.valId, tranId);
    if (payment.state === "failed") return { state: "failed", reason: "The payment did not go through." };
    if (payment.state === "cancelled") return { state: "failed", reason: "You cancelled the payment." };
    return { state: "pending", approved: false };
  }

  async refund(): Promise<void> {
    // No money moved.
  }
}
