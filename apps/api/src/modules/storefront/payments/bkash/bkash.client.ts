import { Money } from "@devsfleet/shared-utils";
import type { HttpsSender } from "../../../../common/http/guarded-https.js";
import type { GatewayOutcome, PaymentProvider, PaymentSession, PaymentSessionRequest, RefundTarget } from "../payment-provider.js";
import { minorToDecimal } from "../payment-provider.js";

/**
 * bKash Tokenized Checkout (v2), one merchant account.
 *
 * The flow: create a payment → the shopper approves it in bKash (wallet
 * number, OTP, PIN) → bKash sends the shopper back to our callback URL →
 * WE execute it. No money moves until execute, so the callback is only a hint:
 * a payment is paid when execute or query says "Completed", for the right
 * amount, and never because a URL said so.
 *
 * Source: developer.bka.sh (Tokenized Checkout, v2). The live base URL is not
 * in the public docs; confirm it with bKash at onboarding.
 */
export const BKASH_BASE_URLS = {
  sandbox: "https://tokenized.sandbox.bka.sh/v2/tokenized-checkout",
  live: "https://tokenized.pay.bka.sh/v2/tokenized-checkout",
} as const;

export type BkashMode = keyof typeof BKASH_BASE_URLS;

export interface BkashCredentials {
  appKey: string;
  appSecret: string;
  username: string;
  password: string;
}

export const BKASH_CREDENTIAL_FIELDS = ["appKey", "appSecret", "username", "password"] as const;

export interface BkashTokenGrant {
  idToken: string;
  refreshToken: string;
  /** Seconds the id token lives (3600). */
  expiresIn: number;
}

/** Where the client gets its access token from: the shared, encrypted cache (bkash-token.service.ts). */
export interface BkashTokenSource {
  idToken(): Promise<string>;
  /** The token was refused: forget it, so the next call fetches a new one. */
  invalidate(): Promise<void>;
}

/** A failed call, classified by what the caller should do about it. */
export class BkashError extends Error {
  constructor(
    message: string,
    /** bKash's own code ("2023"), or null for a transport failure. */
    readonly code: string | null,
    /** retry: timeout, 5xx, maintenance — the outcome is unknown or temporary. */
    readonly kind: "rejected" | "retry" | "auth",
  ) {
    super(message);
  }
}

/** "This payment is already completed": ask bKash where it stands instead of failing. */
export const ALREADY_COMPLETED = new Set(["2062", "2068", "2117"]);
/** Invalid app key. An expired or wrong token comes back as HTTP 401. */
const AUTH_CODES = new Set(["2001"]);
/** Shopper-side failures worth telling them about in plain words. */
const SHOPPER_MESSAGES: Record<string, string> = {
  "2023": "Your bKash balance is not enough for this payment.",
  "2029": "bKash saw this as a duplicate payment. Please try again in a few minutes.",
  "2069": "The bKash payment was cancelled.",
  "2056": "This bKash payment can no longer be completed. Please try again.",
  "503": "bKash is under maintenance. Please try again shortly.",
};

type Body = Record<string, unknown>;

const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : typeof v === "number" ? String(v) : null);

/** bKash answers 200 with an error code in the body as often as it uses HTTP status codes. */
function errorOf(status: number, body: Body): BkashError | null {
  const code = str(body.statusCode) ?? str(body.externalCode) ?? str(body.errorCode);
  const message = str(body.statusMessage) ?? str(body.errorMessageEn) ?? str(body.errorMessage) ?? str(body.message);
  if (status >= 200 && status < 300 && (code === null || code === "0000")) return null;
  if (status === 401 || status === 403 || (code && AUTH_CODES.has(code))) {
    return new BkashError(message ?? "bKash refused the account's credentials.", code, "auth");
  }
  if (status === 429 || status >= 500 || code === "503") return new BkashError(message ?? `bKash answered ${status}.`, code, "retry");
  return new BkashError((code && SHOPPER_MESSAGES[code]) ?? message ?? `bKash refused the request (${code ?? status}).`, code, "rejected");
}

/** bKash amounts: a decimal string with 2 places, e.g. "1250.00". Back to whole paisa exactly. */
export function amountToMinor(value: unknown): number | null {
  const text = str(value);
  if (!text || !/^\d+(\.\d{1,2})?$/.test(text)) return null;
  return Number(Money.roundTo(Money.toMinor(text), 2) / 100n);
}

export interface BkashCallOptions {
  mode: BkashMode;
  send: HttpsSender;
  timeoutMs?: number;
}

async function post(options: BkashCallOptions, path: string, headers: Record<string, string>, body: Body): Promise<Body> {
  const base = BKASH_BASE_URLS[options.mode];
  let response;
  try {
    response = await options.send({
      url: `${base}/${path}`,
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", ...headers },
      body: JSON.stringify(body),
      timeoutMs: options.timeoutMs ?? 30_000,
      maxResponseBytes: 256 * 1024,
      allowedHosts: [new URL(base).host],
    });
  } catch (error) {
    // A timeout leaves the outcome unknown: the caller asks bKash (query) before deciding anything.
    throw new BkashError(`bKash could not be reached (${error instanceof Error ? error.message : "network error"}).`, null, "retry");
  }
  let parsed: Body = {};
  try {
    parsed = JSON.parse(response.body) as Body;
  } catch {
    if (response.status >= 200 && response.status < 300) throw new BkashError("bKash sent an unreadable answer.", null, "retry");
  }
  const error = errorOf(response.status, parsed);
  if (error) throw error;
  return parsed;
}

/** Grant token: called rarely — bKash blocks an account that calls grant/refresh more than twice an hour. */
export async function grantToken(options: BkashCallOptions, credentials: BkashCredentials): Promise<BkashTokenGrant> {
  const body = await post(
    options,
    "auth/grant-token",
    { username: credentials.username, password: credentials.password },
    { app_key: credentials.appKey, app_secret: credentials.appSecret },
  );
  return tokenOf(body);
}

export async function refreshToken(options: BkashCallOptions, credentials: BkashCredentials, refresh: string): Promise<BkashTokenGrant> {
  const body = await post(
    options,
    "auth/refresh-token",
    { username: credentials.username, password: credentials.password },
    { app_key: credentials.appKey, app_secret: credentials.appSecret, refresh_token: refresh },
  );
  return tokenOf(body);
}

function tokenOf(body: Body): BkashTokenGrant {
  const idToken = str(body.id_token);
  const refresh = str(body.refresh_token);
  if (!idToken || !refresh) throw new BkashError("bKash did not return a token.", null, "auth");
  const expiresIn = Number(body.expires_in);
  return { idToken, refreshToken: refresh, expiresIn: Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 3600 };
}

export class BkashClient implements PaymentProvider {
  readonly name = "bkash";

  constructor(
    private readonly options: BkashCallOptions,
    private readonly credentials: BkashCredentials,
    private readonly tokens: BkashTokenSource,
  ) {}

  async createSession(request: PaymentSessionRequest): Promise<PaymentSession> {
    const body = await this.call("payment/create", {
      mode: "0011",
      payerReference: request.phone.replace(/[^\d+]/g, "").slice(0, 32) || request.orderNumber,
      callbackURL: request.returnUrl,
      amount: minorToDecimal(request.amountMinor),
      currency: "BDT",
      intent: "sale",
      merchantInvoiceNumber: request.reference,
    });
    const paymentId = str(body.paymentId) ?? str(body.paymentID);
    const url = str(body.bkashURL);
    if (!paymentId || !url) throw new BkashError("bKash did not open a payment.", null, "retry");
    return { providerRef: paymentId, redirectUrl: url };
  }

  /** Execute: takes the money the shopper approved. On an unclear answer, asks bKash instead of guessing. */
  async complete(paymentId: string): Promise<GatewayOutcome> {
    try {
      const body = await this.call("payment/execute", { paymentId });
      const outcome = outcomeOf(body);
      return outcome.state === "pending" ? this.status(paymentId) : outcome;
    } catch (error) {
      if (error instanceof BkashError && (error.kind === "retry" || (error.code && ALREADY_COMPLETED.has(error.code)))) {
        return this.status(paymentId);
      }
      if (error instanceof BkashError && error.kind === "rejected") return { state: "failed", reason: error.message };
      throw error;
    }
  }

  async status(paymentId: string): Promise<GatewayOutcome> {
    return outcomeOf(await this.call("query/payment", { paymentId }));
  }

  async refund(target: RefundTarget, amountMinor: number, reason: string): Promise<void> {
    if (!target.providerTxnId) throw new BkashError("This bKash payment has no transaction id to refund.", null, "rejected");
    const body = await this.call("refund/payment/transaction", {
      paymentId: target.providerRef,
      trxId: target.providerTxnId,
      refundAmount: minorToDecimal(amountMinor),
      sku: "order",
      reason: reason.slice(0, 255) || "Refund",
    });
    const status = str(body.refundTransactionStatus) ?? str(body.transactionStatus);
    if (status && status !== "Completed") throw new BkashError(`bKash did not complete the refund (${status}).`, null, "retry");
  }

  /** Every call carries the shared token; a refused token is dropped once so the next call fetches a fresh one. */
  private async call(path: string, body: Body): Promise<Body> {
    const idToken = await this.tokens.idToken();
    try {
      return await post(this.options, path, { authorization: idToken, "x-app-key": this.credentials.appKey }, body);
    } catch (error) {
      if (error instanceof BkashError && error.kind === "auth") await this.tokens.invalidate();
      throw error;
    }
  }
}

/** execute and query answer in the same shape. */
export function outcomeOf(body: Body): GatewayOutcome {
  const status = str(body.transactionStatus);
  if (status === "Completed") {
    const amountMinor = amountToMinor(body.amount);
    const txnId = str(body.trxId) ?? str(body.trxID);
    if (amountMinor === null || !txnId) return { state: "failed", reason: "bKash reported a completed payment without an amount or transaction id." };
    return {
      state: "paid",
      amountMinor,
      txnId,
      raw: {
        trxId: txnId,
        amount: str(body.amount),
        // The wallet number is masked: enough for staff to match a statement, not a full phone number.
        payer: maskWallet(str(body.payerAccount) ?? str(body.customerMsisdn)),
        executedAt: str(body.paymentExecuteTime) ?? str(body.updateTime),
      },
    };
  }
  if (status === "Initiated" || status === null || status === "Pending Authorized") {
    return { state: "pending", approved: str(body.verificationStatus) === "Complete" };
  }
  return { state: "failed", reason: `bKash reports the payment as ${status.toLowerCase()}.` };
}

function maskWallet(number: string | null): string | null {
  if (!number) return null;
  return number.length > 5 ? `${number.slice(0, 3)}****${number.slice(-3)}` : "****";
}
