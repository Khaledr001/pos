import { createHash } from "node:crypto";
import type { HttpsSender } from "../../../../common/http/guarded-https.js";
import {
  decimalToMinor,
  minorToDecimal,
  type GatewayOutcome,
  type PaymentProvider,
  type PaymentSession,
  type PaymentSessionRequest,
  type RefundResult,
  type RefundTarget,
} from "../payment-provider.js";

/**
 * SSLCommerz (v4), one store.
 *
 * The flow: open a session → the shopper pays on SSLCommerz's page (cards,
 * mobile banking, net banking) → SSLCommerz sends them back to our success,
 * fail or cancel URL and, separately, posts an IPN. Neither is believed: a
 * payment counts only when the Validation API, asked with the `val_id`, says
 * VALID or VALIDATED for our `tran_id`, in taka, for the amount we asked.
 *
 * Source: developer.sslcommerz.com/doc/v4. Field names of the transaction
 * query and refund answers are only partly documented; the sandbox run
 * records them as fixtures.
 */
export const SSLCOMMERZ_HOSTS = {
  sandbox: "https://sandbox.sslcommerz.com",
  live: "https://securepay.sslcommerz.com",
} as const;

export type SslcommerzMode = keyof typeof SSLCOMMERZ_HOSTS;

export interface SslcommerzCredentials {
  storeId: string;
  storePassword: string;
}

export const SSLCOMMERZ_CREDENTIAL_FIELDS = ["storeId", "storePassword"] as const;

/** SSLCommerz refuses a session below this many taka. */
export const SSLCOMMERZ_MIN_MINOR = 1000;
/** `tran_id` is a string of at most 30 characters. */
export const SSLCOMMERZ_TRAN_ID_MAX = 30;

export class SslcommerzError extends Error {
  constructor(
    message: string,
    /** retry: timeout, 5xx — the outcome is unknown or temporary. auth: the store's credentials are refused. */
    readonly kind: "rejected" | "retry" | "auth",
  ) {
    super(message);
  }
}

type Body = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : typeof v === "number" ? String(v) : null);

export interface SslcommerzOptions {
  mode: SslcommerzMode;
  send: HttpsSender;
  /** `<API_PUBLIC_URL>/<prefix>/storefront/payments/sslcommerz/<accountId>`: where SSLCommerz sends shoppers and IPNs back. */
  callbackBase: string;
  timeoutMs?: number;
}

export class SslcommerzClient implements PaymentProvider {
  readonly name: string = "sslcommerz";

  constructor(
    private readonly options: SslcommerzOptions,
    private readonly credentials: SslcommerzCredentials,
  ) {}

  async createSession(request: PaymentSessionRequest): Promise<PaymentSession> {
    if (request.reference.length > SSLCOMMERZ_TRAN_ID_MAX) throw new SslcommerzError("The payment reference is too long for SSLCommerz.", "rejected");
    if (request.currency !== "BDT") throw new SslcommerzError("SSLCommerz takes payments in taka here.", "rejected");
    if (request.amountMinor < SSLCOMMERZ_MIN_MINOR) throw new SslcommerzError("SSLCommerz takes payments of ৳10 or more.", "rejected");

    const customer = request.customer;
    const base = this.options.callbackBase;
    const body = await this.call("POST", "/gwprocess/v4/api.php", {
      store_id: this.credentials.storeId,
      store_passwd: this.credentials.storePassword,
      total_amount: minorToDecimal(request.amountMinor),
      currency: "BDT",
      tran_id: request.reference,
      success_url: `${base}/return/success`,
      fail_url: `${base}/return/fail`,
      cancel_url: `${base}/return/cancel`,
      ipn_url: `${base}/ipn`,
      cus_name: (customer?.name ?? request.email).slice(0, 50),
      cus_email: request.email.slice(0, 50),
      cus_add1: (customer?.address || "N/A").slice(0, 50),
      cus_city: (customer?.city || "N/A").slice(0, 50),
      // Bangladeshi checkout does not ask for a postcode yet; SSLCommerz requires the field.
      cus_postcode: (customer?.postcode || "0000").slice(0, 30),
      cus_country: (customer?.country || "Bangladesh").slice(0, 50),
      cus_phone: request.phone.slice(0, 20),
      shipping_method: request.shipping === "courier" ? "Courier" : "NO",
      num_of_item: String(Math.max(1, request.itemCount ?? 1)),
      product_name: `Order ${request.orderNumber}`.slice(0, 255),
      product_category: "Retail",
      product_profile: "physical-goods",
      value_a: request.orderId,
    });
    const status = str(body.status);
    const url = str(body.GatewayPageURL);
    if (status !== "SUCCESS" || !url) {
      throw new SslcommerzError(str(body.failedreason) ?? "SSLCommerz did not open a payment.", /store|credential|passw/i.test(str(body.failedreason) ?? "") ? "auth" : "rejected");
    }
    return { providerRef: request.reference, redirectUrl: url };
  }

  /**
   * The Validation API: the only thing that makes a payment paid. `tranId`
   * is ours, so a `val_id` belonging to another order — or another store —
   * cannot pay this one.
   */
  async validate(valId: string, tranId: string): Promise<GatewayOutcome> {
    const body = await this.call("GET", "/validator/api/validationserverAPI.php", {
      val_id: valId,
      store_id: this.credentials.storeId,
      store_passwd: this.credentials.storePassword,
      format: "json",
      v: "1",
    });
    return validationOutcome(body, tranId);
  }

  /** Where a payment stands, found by our `tran_id`: for a shopper who never came back and an IPN that never came. */
  async status(tranId: string): Promise<GatewayOutcome> {
    const body = await this.call("GET", "/validator/api/merchantTransIDvalidationAPI.php", {
      tran_id: tranId,
      store_id: this.credentials.storeId,
      store_passwd: this.credentials.storePassword,
      format: "json",
    });
    assertConnected(body);
    const elements = Array.isArray(body.element) ? (body.element as Body[]) : [];
    const valid = elements.find((e) => ["VALID", "VALIDATED"].includes(str(e.status) ?? ""));
    const valId = valid ? str(valid.val_id) : null;
    if (valId) return this.validate(valId, tranId);
    if (elements.some((e) => str(e.status) === "PENDING")) return { state: "pending", approved: false };
    const ended = elements.find((e) => ["FAILED", "CANCELLED", "EXPIRED"].includes(str(e.status) ?? ""));
    if (ended) return { state: "failed", reason: endedReason(str(ended.status)) };
    // Nothing yet: the shopper is still on SSLCommerz's page, or never started.
    return { state: "pending", approved: false };
  }

  async refund(target: RefundTarget, amountMinor: number, reason: string): Promise<RefundResult> {
    if (!target.providerTxnId) throw new SslcommerzError("This SSLCommerz payment has no bank transaction id to refund.", "rejected");
    const body = await this.call("GET", "/validator/api/merchantTransIDvalidationAPI.php", {
      bank_tran_id: target.providerTxnId,
      refund_amount: minorToDecimal(amountMinor),
      refund_remarks: (reason || "Refund").slice(0, 255),
      refe_id: target.providerRef,
      store_id: this.credentials.storeId,
      store_passwd: this.credentials.storePassword,
      format: "json",
      v: "1",
    });
    assertConnected(body);
    const status = str(body.status)?.toLowerCase();
    const ref = str(body.refund_ref_id);
    if (status === "success") return { state: "refunded" };
    if (status === "processing" && ref) return { state: "pending", ref };
    throw new SslcommerzError(str(body.errorReason) ?? "SSLCommerz did not accept the refund.", "rejected");
  }

  async refundStatus(ref: string): Promise<"refunded" | "pending" | "failed"> {
    const body = await this.call("GET", "/validator/api/merchantTransIDvalidationAPI.php", {
      refund_ref_id: ref,
      store_id: this.credentials.storeId,
      store_passwd: this.credentials.storePassword,
      format: "json",
    });
    assertConnected(body);
    const status = str(body.status)?.toLowerCase();
    return status === "refunded" ? "refunded" : status === "processing" ? "pending" : "failed";
  }

  /** Test connection: a query for a payment that cannot exist. A connected answer means the store ID and password work. */
  async testConnection(): Promise<void> {
    const body = await this.call("GET", "/validator/api/merchantTransIDvalidationAPI.php", {
      tran_id: "connection-check",
      store_id: this.credentials.storeId,
      store_passwd: this.credentials.storePassword,
      format: "json",
    });
    assertConnected(body);
  }

  private async call(method: "GET" | "POST", path: string, params: Record<string, string>): Promise<Body> {
    const host = SSLCOMMERZ_HOSTS[this.options.mode];
    const query = new URLSearchParams(params).toString();
    let response;
    try {
      response = await this.options.send({
        url: method === "GET" ? `${host}${path}?${query}` : `${host}${path}`,
        method,
        headers: { accept: "application/json", ...(method === "POST" ? { "content-type": "application/x-www-form-urlencoded" } : {}) },
        ...(method === "POST" ? { body: query } : {}),
        timeoutMs: this.options.timeoutMs ?? 30_000,
        maxResponseBytes: 256 * 1024,
        allowedHosts: [new URL(host).host],
      });
    } catch {
      // Never the transport's message: the URL it might quote carries the store password.
      throw new SslcommerzError("SSLCommerz could not be reached.", "retry");
    }
    if (response.status >= 500 || response.status === 429) throw new SslcommerzError(`SSLCommerz answered ${response.status}.`, "retry");
    if (response.status === 401 || response.status === 403) throw new SslcommerzError("SSLCommerz refused the store's credentials.", "auth");
    try {
      return JSON.parse(response.body) as Body;
    } catch {
      throw new SslcommerzError("SSLCommerz sent an unreadable answer.", "retry");
    }
  }
}

/** The transaction query and refund answers say whether the store's credentials were accepted. */
function assertConnected(body: Body): void {
  const connect = str(body.APIConnect);
  if (connect === "DONE" || connect === null) return;
  if (connect === "INVALID_REQUEST" || connect === "INACTIVE") {
    throw new SslcommerzError(connect === "INACTIVE" ? "The SSLCommerz store is inactive." : "SSLCommerz refused the store ID or password.", "auth");
  }
  throw new SslcommerzError(`SSLCommerz could not answer (${connect}).`, "retry");
}

function endedReason(status: string | null): string {
  if (status === "CANCELLED") return "You cancelled the payment.";
  if (status === "EXPIRED") return "The payment page timed out. Please try again.";
  return "The payment did not go through.";
}

/** One Validation API answer, checked against the payment it claims to be. */
export function validationOutcome(body: Body, tranId: string): GatewayOutcome {
  const status = str(body.status);
  if (status !== "VALID" && status !== "VALIDATED") {
    return status === "INVALID_TRANSACTION" ? { state: "failed", reason: "SSLCommerz does not recognise this payment." } : { state: "failed", reason: endedReason(status) };
  }
  if (str(body.tran_id) !== tranId) return { state: "failed", reason: "The payment belongs to another order." };
  // We open every session in taka; a payment in anything else is not ours to accept as-is.
  const currency = str(body.currency_type) ?? str(body.currency);
  if (currency !== "BDT") return { state: "failed", reason: `The payment was made in ${currency ?? "an unknown currency"}, not taka.` };
  const amountMinor = decimalToMinor(str(body.currency_amount) ?? str(body.amount));
  const txnId = str(body.bank_tran_id);
  if (amountMinor === null || !txnId) return { state: "failed", reason: "SSLCommerz reported a payment without an amount or transaction id." };
  return {
    state: "paid",
    amountMinor,
    txnId,
    raw: {
      valId: str(body.val_id),
      bankTranId: txnId,
      cardType: str(body.card_type),
      cardBrand: str(body.card_brand),
      // Already masked by SSLCommerz (e.g. 432149XXXXXX0667).
      cardNo: str(body.card_no),
      storeAmount: str(body.store_amount),
      riskLevel: str(body.risk_level),
      riskTitle: str(body.risk_title),
      validatedOn: str(body.validated_on),
    },
  };
}

/**
 * The IPN's own signature, per the documented steps: the fields named in
 * `verify_key`, plus `store_passwd` = md5(password), sorted by key, joined as
 * a query string, md5'd. Extra protection only — the Validation API decides —
 * and checked against a real sandbox IPN before it is ever enforced.
 */
export function ipnSignatureMatches(fields: Record<string, string>, storePassword: string): boolean {
  const keys = (fields.verify_key ?? "").split(",").map((k) => k.trim()).filter(Boolean);
  const sign = fields.verify_sign ?? "";
  if (keys.length === 0 || !sign) return false;
  const pairs: [string, string][] = keys.map((k) => [k, fields[k] ?? ""]);
  pairs.push(["store_passwd", createHash("md5").update(storePassword).digest("hex")]);
  pairs.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const expected = createHash("md5").update(pairs.map(([k, v]) => `${k}=${v}`).join("&")).digest("hex");
  return expected === sign.toLowerCase();
}

/** Whether a paid outcome came with SSLCommerz's high-risk flag. */
export function isHighRisk(outcome: GatewayOutcome): boolean {
  return outcome.state === "paid" && outcome.raw.riskLevel === "1";
}
