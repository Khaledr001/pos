import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { GuardedRequest, GuardedResponse, HttpsSender } from "../../../../common/http/guarded-https.js";
import { DevSslcommerzProvider } from "./dev-sslcommerz.provider.js";
import { ipnSignatureMatches, isHighRisk, SslcommerzClient, SslcommerzError, validationOutcome } from "./sslcommerz.client.js";

const credentials = { storeId: "teststore", storePassword: "s3cret" };
const callbackBase = "https://pos-api.example.com/api/v1/storefront/payments/sslcommerz/acc-1";

/** A scripted SSLCommerz: answers by path, and records what it was sent. */
function fakeSslcommerz(answers: Record<string, (params: URLSearchParams) => { status?: number; body: unknown } | Error>) {
  const sent: { path: string; request: GuardedRequest; params: URLSearchParams }[] = [];
  const send: HttpsSender = async (request) => {
    const url = new URL(request.url);
    const params = request.method === "POST" ? new URLSearchParams(request.body ?? "") : url.searchParams;
    sent.push({ path: url.pathname, request, params });
    const answer = answers[url.pathname]?.(params) ?? { status: 404, body: {} };
    if (answer instanceof Error) throw answer;
    const text = JSON.stringify(answer.body);
    return { status: answer.status ?? 200, body: text, bytes: Buffer.from(text), contentType: "application/json" } satisfies GuardedResponse;
  };
  return { send, sent };
}

const client = (send: HttpsSender) => new SslcommerzClient({ mode: "sandbox", send, callbackBase }, credentials);

const request = {
  orderId: "o1",
  orderNumber: "ORD-DHK-2026-000001",
  tenantId: "t1",
  reference: "ORD-DHK-2026-000001-1ab",
  amountMinor: 145_050,
  currency: "BDT",
  email: "a@b.c",
  phone: "01700000000",
  trackingToken: "tok",
  successUrl: "https://shop.example/checkout/success?order=tok",
  cancelUrl: "https://shop.example/checkout?cancelled=tok",
  returnUrl: "https://shop.example/checkout/pay/return/tok",
  customer: { name: "Rahim", address: "House 1, Road 2, Dhanmondi", city: "Dhaka", postcode: null, country: "Bangladesh" },
  shipping: "courier" as const,
  itemCount: 3,
};

const VALIDATION = "/validator/api/validationserverAPI.php";
const QUERY = "/validator/api/merchantTransIDvalidationAPI.php";
const valid = (over: Record<string, unknown> = {}) => ({
  status: "VALID",
  tran_id: request.reference,
  val_id: "VAL1",
  amount: "1450.50",
  currency_type: "BDT",
  currency_amount: "1450.50",
  bank_tran_id: "BTX9",
  card_type: "VISA-Dutch Bangla",
  card_no: "432149XXXXXX0667",
  risk_level: "0",
  risk_title: "Safe",
  ...over,
});

describe("SslcommerzClient.createSession", () => {
  it("opens a session with our callbacks, the order's customer and the amount in taka, on the pinned host", async () => {
    const ssl = fakeSslcommerz({ "/gwprocess/v4/api.php": () => ({ body: { status: "SUCCESS", sessionkey: "S1", GatewayPageURL: "https://sandbox.sslcommerz.com/EasyCheckOut/S1" } }) });
    const session = await client(ssl.send).createSession(request);

    expect(session).toEqual({ providerRef: request.reference, redirectUrl: "https://sandbox.sslcommerz.com/EasyCheckOut/S1" });
    const [call] = ssl.sent;
    expect(call!.request.method).toBe("POST");
    expect(call!.request.allowedHosts).toEqual(["sandbox.sslcommerz.com"]);
    expect(Object.fromEntries(call!.params)).toMatchObject({
      store_id: "teststore",
      total_amount: "1450.50",
      currency: "BDT",
      tran_id: request.reference,
      success_url: `${callbackBase}/return/success`,
      fail_url: `${callbackBase}/return/fail`,
      cancel_url: `${callbackBase}/return/cancel`,
      ipn_url: `${callbackBase}/ipn`,
      cus_city: "Dhaka",
      cus_postcode: "0000",
      shipping_method: "Courier",
      num_of_item: "3",
      product_profile: "physical-goods",
    });
  });

  it("refuses what SSLCommerz would refuse, before calling it", async () => {
    const ssl = fakeSslcommerz({});
    await expect(client(ssl.send).createSession({ ...request, amountMinor: 999 })).rejects.toBeInstanceOf(SslcommerzError);
    await expect(client(ssl.send).createSession({ ...request, currency: "AED" })).rejects.toBeInstanceOf(SslcommerzError);
    await expect(client(ssl.send).createSession({ ...request, reference: "x".repeat(31) })).rejects.toBeInstanceOf(SslcommerzError);
    expect(ssl.sent).toHaveLength(0);
  });

  it("reports SSLCommerz's own reason when it declines to open a session", async () => {
    const ssl = fakeSslcommerz({ "/gwprocess/v4/api.php": () => ({ body: { status: "FAILED", failedreason: "Invalid Information" } }) });
    await expect(client(ssl.send).createSession(request)).rejects.toMatchObject({ message: "Invalid Information", kind: "rejected" });
  });

  it("never repeats the transport's error, which could quote the URL with the store password", async () => {
    const ssl = fakeSslcommerz({ [VALIDATION]: () => new Error(`connect ECONNREFUSED https://x/?store_passwd=${credentials.storePassword}`) });
    const error = await client(ssl.send).validate("VAL1", request.reference).catch((e: Error) => e);
    expect(error).toBeInstanceOf(SslcommerzError);
    expect((error as Error).message).not.toContain(credentials.storePassword);
  });
});

describe("validation", () => {
  it("counts a VALID or VALIDATED answer for our payment, in taka, as paid", () => {
    expect(validationOutcome(valid(), request.reference)).toMatchObject({ state: "paid", amountMinor: 145_050, txnId: "BTX9" });
    expect(validationOutcome(valid({ status: "VALIDATED" }), request.reference).state).toBe("paid");
  });

  it("refuses another order's payment, a foreign currency, a bad val_id and a failed payment", () => {
    expect(validationOutcome(valid({ tran_id: "SOMEONE-ELSE-1" }), request.reference).state).toBe("failed");
    expect(validationOutcome(valid({ currency_type: "USD", currency_amount: "12.00" }), request.reference).state).toBe("failed");
    expect(validationOutcome({ status: "INVALID_TRANSACTION" }, request.reference).state).toBe("failed");
    expect(validationOutcome(valid({ status: "FAILED" }), request.reference).state).toBe("failed");
    expect(validationOutcome(valid({ bank_tran_id: "" }), request.reference).state).toBe("failed");
  });

  it("carries the high-risk flag through", () => {
    expect(isHighRisk(validationOutcome(valid({ risk_level: "1", risk_title: "Pending verification" }), request.reference))).toBe(true);
    expect(isHighRisk(validationOutcome(valid(), request.reference))).toBe(false);
  });

  it("asks the Validation API with the val_id and the store's credentials", async () => {
    const ssl = fakeSslcommerz({ [VALIDATION]: () => ({ body: valid() }) });
    await client(ssl.send).validate("VAL1", request.reference);
    expect(Object.fromEntries(ssl.sent[0]!.params)).toMatchObject({ val_id: "VAL1", store_id: "teststore", store_passwd: "s3cret", format: "json" });
  });
});

describe("status (transaction query)", () => {
  it("validates a VALID payment it finds by our tran_id", async () => {
    const ssl = fakeSslcommerz({
      [QUERY]: () => ({ body: { APIConnect: "DONE", no_of_trans_found: 1, element: [{ status: "VALID", val_id: "VAL1", tran_id: request.reference }] } }),
      [VALIDATION]: () => ({ body: valid() }),
    });
    expect(await client(ssl.send).status(request.reference)).toMatchObject({ state: "paid", txnId: "BTX9" });
  });

  it("waits while nothing is there yet, and fails a cancelled or expired attempt", async () => {
    const none = fakeSslcommerz({ [QUERY]: () => ({ body: { APIConnect: "DONE", no_of_trans_found: 0, element: [] } }) });
    expect(await client(none.send).status(request.reference)).toEqual({ state: "pending", approved: false });
    const cancelled = fakeSslcommerz({ [QUERY]: () => ({ body: { APIConnect: "DONE", element: [{ status: "CANCELLED" }] } }) });
    expect((await client(cancelled.send).status(request.reference)).state).toBe("failed");
  });

  it("tells wrong store credentials apart from an outage", async () => {
    const wrong = fakeSslcommerz({ [QUERY]: () => ({ body: { APIConnect: "INVALID_REQUEST" } }) });
    await expect(client(wrong.send).testConnection()).rejects.toMatchObject({ kind: "auth" });
    const down = fakeSslcommerz({ [QUERY]: () => ({ status: 502, body: {} }) });
    await expect(client(down.send).testConnection()).rejects.toMatchObject({ kind: "retry" });
  });
});

describe("refunds", () => {
  it("refunds by bank transaction id; a refund still processing comes back with its reference", async () => {
    const ssl = fakeSslcommerz({ [QUERY]: () => ({ body: { APIConnect: "DONE", status: "processing", refund_ref_id: "R1" } }) });
    expect(await client(ssl.send).refund({ providerRef: request.reference, providerTxnId: "BTX9" }, 12_000, "Order cancelled")).toEqual({ state: "pending", ref: "R1" });
    expect(Object.fromEntries(ssl.sent[0]!.params)).toMatchObject({ bank_tran_id: "BTX9", refund_amount: "120.00", refund_remarks: "Order cancelled" });
    const done = fakeSslcommerz({ [QUERY]: () => ({ body: { APIConnect: "DONE", status: "success", refund_ref_id: "R2" } }) });
    expect(await client(done.send).refund({ providerRef: request.reference, providerTxnId: "BTX9" }, 12_000, "x")).toEqual({ state: "refunded" });
  });

  it("reports a refused refund with SSLCommerz's reason, and reads a refund's status", async () => {
    const refused = fakeSslcommerz({ [QUERY]: () => ({ body: { APIConnect: "DONE", status: "failed", errorReason: "Refund amount exceeds" } }) });
    await expect(client(refused.send).refund({ providerRef: "r", providerTxnId: "BTX9" }, 1, "x")).rejects.toMatchObject({ message: "Refund amount exceeds" });
    const status = fakeSslcommerz({ [QUERY]: (p) => ({ body: { APIConnect: "DONE", status: p.get("refund_ref_id") === "R1" ? "refunded" : "processing" } }) });
    expect(await client(status.send).refundStatus("R1")).toBe("refunded");
    expect(await client(status.send).refundStatus("R2")).toBe("pending");
  });
});

describe("ipnSignatureMatches", () => {
  it("follows the documented md5 scheme", () => {
    const fields: Record<string, string> = { tran_id: "T1", val_id: "V1", amount: "100.00", verify_key: "amount,tran_id,val_id" };
    const pairs = [["amount", "100.00"], ["store_passwd", createHash("md5").update("s3cret").digest("hex")], ["tran_id", "T1"], ["val_id", "V1"]];
    fields.verify_sign = createHash("md5").update(pairs.map(([k, v]) => `${k}=${v}`).join("&")).digest("hex");
    expect(ipnSignatureMatches(fields, "s3cret")).toBe(true);
    expect(ipnSignatureMatches({ ...fields, amount: "1.00" }, "s3cret")).toBe(false);
    expect(ipnSignatureMatches(fields, "wrong")).toBe(false);
  });
});

describe("DevSslcommerzProvider", () => {
  it("posts back like SSLCommerz and only validates the val_id it issued", async () => {
    const sim = new DevSslcommerzProvider("http://localhost:3001/api/v1/storefront/payments/sslcommerz/dev");
    const { providerRef, redirectUrl } = await sim.createSession({ ...request, reference: "SIM-1" });
    expect(new URL(redirectUrl).pathname).toBe("/checkout/pay/dev-sslcommerz");
    expect(await sim.status(providerRef)).toEqual({ state: "pending", approved: false });

    const post = DevSslcommerzProvider.decide(providerRef, "pay_risky")!;
    expect(post.action.endsWith("/return/success")).toBe(true);
    expect(await sim.validate("not-it", providerRef)).toMatchObject({ state: "failed" });
    const paid = await sim.validate(post.fields.val_id!, providerRef);
    expect(paid).toMatchObject({ state: "paid", amountMinor: request.amountMinor });
    expect(isHighRisk(paid)).toBe(true);
    expect(DevSslcommerzProvider.decide(providerRef, "pay")).toBeNull();
  });
});
