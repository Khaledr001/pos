import { randomBytes, randomUUID } from "node:crypto";
import type { GatewayOutcome, PaymentProvider, PaymentSession, PaymentSessionRequest } from "../payment-provider.js";

type SimState = "created" | "approved" | "cancelled" | "insufficient" | "completed";

interface SimPayment {
  amountMinor: number;
  returnUrl: string;
  state: SimState;
  txnId: string | null;
}

/** One process's simulated bKash. Lost on restart — a payment it forgot fails, as an expired bKash payment would. */
const payments = new Map<string, SimPayment>();

export type DevBkashDecision = "approve" | "cancel" | "insufficient";

/**
 * A pretend bKash for local development and automated tests: the same
 * create → approve → callback → execute → query steps, with the shopper's
 * side on a storefront test page. Refused unless STOREFRONT_DEV_PAYMENTS is
 * on, which env.ts refuses in production.
 */
export class DevBkashProvider implements PaymentProvider {
  readonly name = "devbkash";

  async createSession(request: PaymentSessionRequest): Promise<PaymentSession> {
    const providerRef = `devbk_${randomUUID()}`;
    payments.set(providerRef, { amountMinor: request.amountMinor, returnUrl: request.returnUrl, state: "created", txnId: null });
    const url = new URL(request.successUrl);
    url.pathname = "/checkout/pay/dev-bkash";
    url.search = "";
    url.searchParams.set("ref", providerRef);
    url.searchParams.set("amount", String(request.amountMinor));
    return { providerRef, redirectUrl: url.toString() };
  }

  /** The test page's buttons. Answers where bKash would send the shopper back. */
  static decide(providerRef: string, decision: DevBkashDecision): string | null {
    const payment = payments.get(providerRef);
    if (!payment || payment.state !== "created") return null;
    payment.state = decision === "approve" ? "approved" : decision === "cancel" ? "cancelled" : "insufficient";
    const status = decision === "approve" ? "success" : decision === "cancel" ? "cancel" : "failure";
    const back = new URL(payment.returnUrl);
    back.searchParams.set("paymentID", providerRef);
    back.searchParams.set("status", status);
    return back.toString();
  }

  async complete(providerRef: string): Promise<GatewayOutcome> {
    const payment = payments.get(providerRef);
    if (payment?.state === "approved") {
      payment.state = "completed";
      payment.txnId = `DEV${randomBytes(4).toString("hex").toUpperCase()}`;
    }
    return this.status(providerRef);
  }

  async status(providerRef: string): Promise<GatewayOutcome> {
    const payment = payments.get(providerRef);
    if (!payment) return { state: "failed", reason: "The test bKash payment no longer exists." };
    switch (payment.state) {
      case "completed":
        return { state: "paid", amountMinor: payment.amountMinor, txnId: payment.txnId!, raw: { trxId: payment.txnId, simulated: true } };
      case "created":
        return { state: "pending", approved: false };
      case "approved":
        return { state: "pending", approved: true };
      case "cancelled":
        return { state: "failed", reason: "The bKash payment was cancelled." };
      case "insufficient":
        return { state: "failed", reason: "Your bKash balance is not enough for this payment." };
    }
  }

  async refund(): Promise<void> {
    // No money moved.
  }
}
