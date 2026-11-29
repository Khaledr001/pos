/**
 * An online payment gateway, as checkout sees it. Stripe, bKash and the two
 * dev gateways implement it.
 *
 * Amounts here are whole minor units of the shop's currency (fils, paisa): the
 * order total is already rounded to the currency's decimals, so they are exact.
 */
export interface PaymentSessionRequest {
  orderId: string;
  orderNumber: string;
  tenantId: string;
  /** Unique per payment attempt; what the gateway's statement shows against the money. */
  reference: string;
  amountMinor: number;
  currency: string;
  email: string;
  /** The shopper's phone, where a wallet gateway wants a payer reference. */
  phone: string;
  trackingToken: string;
  successUrl: string;
  cancelUrl: string;
  /** Where a redirect gateway (bKash) sends the shopper back, with its own query parameters added. */
  returnUrl: string;
  /** Who is paying and where it goes, for gateways that ask (SSLCommerz). From the order's snapshot. */
  customer?: { name: string; address: string; city: string; postcode: string | null; country: string };
  shipping?: "courier" | "pickup";
  itemCount?: number;
}

export interface PaymentSession {
  providerRef: string;
  redirectUrl: string;
}

/** What a gateway says about one payment, after asking it ourselves. */
export type GatewayOutcome =
  | { state: "paid"; amountMinor: number; txnId: string; raw: Record<string, unknown> }
  /** Not finished. `approved`: the shopper approved it and only our completion is missing. */
  | { state: "pending"; approved: boolean }
  | { state: "failed"; reason: string };

export interface RefundTarget {
  providerRef: string;
  providerTxnId: string | null;
}

/** A refund the gateway finished, or accepted and is still processing (polled by its reference). */
export type RefundResult = { state: "refunded" } | { state: "pending"; ref: string };

export interface PaymentProvider {
  readonly name: string;
  createSession(request: PaymentSessionRequest): Promise<PaymentSession>;
  /** Resolves with nothing when the money is back. */
  refund(target: RefundTarget, amountMinor: number, reason: string): Promise<RefundResult | void>;
  /** Where a refund the gateway is still processing stands. */
  refundStatus?(ref: string): Promise<"refunded" | "pending" | "failed">;
  /**
   * Gateways where the merchant completes the payment after the shopper
   * approves it (bKash "execute"). Nothing is taken until this runs.
   */
  complete?(providerRef: string): Promise<GatewayOutcome>;
  /** Ask the gateway where a payment stands, without changing it. */
  status?(providerRef: string): Promise<GatewayOutcome>;
  /**
   * Gateways that hand back a proof of payment with the shopper (SSLCommerz
   * `val_id`): check that proof with the gateway, for this payment only.
   */
  validate?(proof: string, providerRef: string): Promise<GatewayOutcome>;
}

/** A gateway's decimal amount ("1250.50") as whole paisa/fils, exactly; null when it isn't one. */
export function decimalToMinor(value: unknown): number | null {
  const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

/** Whole minor units (2 decimals) → a 2-decimal string. */
export function minorToDecimal(amountMinor: number): string {
  const sign = amountMinor < 0 ? "-" : "";
  const abs = Math.abs(Math.trunc(amountMinor));
  return `${sign}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}
