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

export interface PaymentProvider {
  readonly name: string;
  createSession(request: PaymentSessionRequest): Promise<PaymentSession>;
  refund(target: RefundTarget, amountMinor: number, reason: string): Promise<void>;
  /**
   * Gateways where the merchant completes the payment after the shopper
   * approves it (bKash "execute"). Nothing is taken until this runs.
   */
  complete?(providerRef: string): Promise<GatewayOutcome>;
  /** Ask the gateway where a payment stands, without changing it. */
  status?(providerRef: string): Promise<GatewayOutcome>;
}

/** Whole minor units (2 decimals) → the exact Money minor scale and back. */
export function minorToDecimal(amountMinor: number): string {
  const sign = amountMinor < 0 ? "-" : "";
  const abs = Math.abs(Math.trunc(amountMinor));
  return `${sign}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}
