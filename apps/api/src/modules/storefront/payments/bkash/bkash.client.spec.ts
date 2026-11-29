import { describe, expect, it } from "vitest";
import type { GuardedRequest, GuardedResponse, HttpsSender } from "../../../../common/http/guarded-https.js";
import { minorToDecimal } from "../payment-provider.js";
import { amountToMinor, BkashClient, BkashError, grantToken, outcomeOf, type BkashTokenSource } from "./bkash.client.js";
import { DevBkashProvider } from "./dev-bkash.provider.js";

const credentials = { appKey: "app-key", appSecret: "app-secret", username: "merchant", password: "pw" };

/** A scripted bKash: answers by path, and records what it was sent. */
function fakeBkash(answers: Record<string, (body: Record<string, unknown>) => { status?: number; body: unknown } | Error>) {
  const sent: { path: string; request: GuardedRequest; body: Record<string, unknown> }[] = [];
  const send: HttpsSender = async (request) => {
    const path = request.url.replace(/^https:\/\/[^/]+\/v2\/tokenized-checkout\//, "");
    const body = JSON.parse(request.body ?? "{}") as Record<string, unknown>;
    sent.push({ path, request, body });
    const answer = answers[path]?.(body) ?? { status: 404, body: { statusCode: "404", statusMessage: "not found" } };
    if (answer instanceof Error) throw answer;
    const text = JSON.stringify(answer.body);
    return { status: answer.status ?? 200, body: text, bytes: Buffer.from(text), contentType: "application/json" } satisfies GuardedResponse;
  };
  return { send, sent };
}

function tokens(): BkashTokenSource & { invalidated: number } {
  return {
    invalidated: 0,
    idToken: async () => "id-token-1",
    async invalidate() {
      this.invalidated++;
    },
  };
}

const request = {
  orderId: "o1",
  orderNumber: "ORD-1",
  tenantId: "t1",
  reference: "ORD-1-1",
  amountMinor: 125_050,
  currency: "BDT",
  email: "a@b.c",
  phone: "+880 1700-000000",
  trackingToken: "tok",
  successUrl: "https://shop.example/checkout/success?order=tok",
  cancelUrl: "https://shop.example/checkout?cancelled=tok",
  returnUrl: "https://shop.example/checkout/pay/return/tok",
};

describe("bKash amounts", () => {
  it("formats whole paisa as a 2-decimal string and reads it back exactly", () => {
    expect(minorToDecimal(125_050)).toBe("1250.50");
    expect(minorToDecimal(5)).toBe("0.05");
    expect(amountToMinor("1250.50")).toBe(125_050);
    expect(amountToMinor("1250.5")).toBe(125_050);
    expect(amountToMinor("12")).toBe(1200);
    expect(amountToMinor("12.345")).toBeNull();
    expect(amountToMinor(undefined)).toBeNull();
  });
});

describe("BkashClient", () => {
  it("creates a payment with the token, the app key and our reference, against the pinned host", async () => {
    const bkash = fakeBkash({ "payment/create": () => ({ body: { statusCode: "0000", paymentId: "P1", bkashURL: "https://sandbox.payment.bkash.com/?paymentId=P1" } }) });
    const client = new BkashClient({ mode: "sandbox", send: bkash.send }, credentials, tokens());
    const session = await client.createSession(request);

    expect(session).toEqual({ providerRef: "P1", redirectUrl: "https://sandbox.payment.bkash.com/?paymentId=P1" });
    const [call] = bkash.sent;
    expect(call!.request.headers).toMatchObject({ authorization: "id-token-1", "x-app-key": "app-key" });
    expect(call!.request.allowedHosts).toEqual(["tokenized.sandbox.bka.sh"]);
    expect(call!.body).toMatchObject({ amount: "1250.50", currency: "BDT", intent: "sale", merchantInvoiceNumber: "ORD-1-1", callbackURL: request.returnUrl, payerReference: "+8801700000000" });
  });

  it("executes an approved payment and reports the money, with the wallet masked", async () => {
    const bkash = fakeBkash({
      "query/payment": () => ({ body: { statusCode: "0000", transactionStatus: "Initiated", verificationStatus: "Complete" } }),
      "payment/execute": () => ({ body: { statusCode: "0000", transactionStatus: "Completed", trxId: "TRX9", amount: "1250.50", payerAccount: "01770618575" } }),
    });
    const outcome = await new BkashClient({ mode: "sandbox", send: bkash.send }, credentials, tokens()).complete("P1");
    expect(outcome).toMatchObject({ state: "paid", amountMinor: 125_050, txnId: "TRX9" });
    expect(outcome.state === "paid" && outcome.raw.payer).toBe("017****575");
  });

  it("asks bKash instead of guessing when execute times out or says 'already completed'", async () => {
    for (const execute of [() => new Error("timeout"), () => ({ body: { statusCode: "2062", statusMessage: "The payment has already been completed" } })]) {
      const bkash = fakeBkash({
        "payment/execute": execute,
        "query/payment": () => ({ body: { statusCode: "0000", transactionStatus: "Completed", trxId: "TRX1", amount: "10.00" } }),
      });
      const outcome = await new BkashClient({ mode: "sandbox", send: bkash.send }, credentials, tokens()).complete("P1");
      expect(outcome).toMatchObject({ state: "paid", txnId: "TRX1", amountMinor: 1000 });
      expect(bkash.sent.map((c) => c.path)).toEqual(["payment/execute", "query/payment"]);
    }
  });

  it("turns a shopper-side refusal into a failed payment with plain words", async () => {
    const bkash = fakeBkash({ "payment/execute": () => ({ body: { statusCode: "2023", statusMessage: "Insufficient Balance" } }) });
    const outcome = await new BkashClient({ mode: "sandbox", send: bkash.send }, credentials, tokens()).complete("P1");
    expect(outcome).toEqual({ state: "failed", reason: "Your bKash balance is not enough for this payment." });
  });

  it("drops a refused token so the next call fetches a new one", async () => {
    const bkash = fakeBkash({ "payment/create": () => ({ status: 401, body: { message: "The incoming token has expired" } }) });
    const source = tokens();
    await expect(new BkashClient({ mode: "sandbox", send: bkash.send }, credentials, source).createSession(request)).rejects.toMatchObject({ kind: "auth" });
    expect(source.invalidated).toBe(1);
  });

  it("refunds by transaction id and amount", async () => {
    const bkash = fakeBkash({ "refund/payment/transaction": () => ({ body: { statusCode: "0000", refundTransactionStatus: "Completed", refundTrxId: "R1" } }) });
    await new BkashClient({ mode: "sandbox", send: bkash.send }, credentials, tokens()).refund({ providerRef: "P1", providerTxnId: "TRX9" }, 12_000, "Order cancelled");
    expect(bkash.sent[0]!.body).toMatchObject({ paymentId: "P1", trxId: "TRX9", refundAmount: "120.00", reason: "Order cancelled" });
  });

  it("refuses to refund a payment without a transaction id", async () => {
    const client = new BkashClient({ mode: "sandbox", send: fakeBkash({}).send }, credentials, tokens());
    await expect(client.refund({ providerRef: "P1", providerTxnId: null }, 100, "x")).rejects.toBeInstanceOf(BkashError);
  });

  it("grants a token with the merchant's username and password as headers", async () => {
    const bkash = fakeBkash({ "auth/grant-token": () => ({ body: { statusCode: "0000", id_token: "ID", refresh_token: "RF", expires_in: 3600 } }) });
    expect(await grantToken({ mode: "live", send: bkash.send }, credentials)).toEqual({ idToken: "ID", refreshToken: "RF", expiresIn: 3600 });
    expect(bkash.sent[0]!.request.headers).toMatchObject({ username: "merchant", password: "pw" });
    expect(bkash.sent[0]!.body).toEqual({ app_key: "app-key", app_secret: "app-secret" });
    expect(bkash.sent[0]!.request.allowedHosts).toEqual(["tokenized.pay.bka.sh"]);
  });
});

describe("outcomeOf", () => {
  it("counts only 'Completed' with an amount and a transaction id as paid", () => {
    expect(outcomeOf({ transactionStatus: "Completed", amount: "5.00" }).state).toBe("failed");
    expect(outcomeOf({ transactionStatus: "Initiated", verificationStatus: "Incomplete" })).toEqual({ state: "pending", approved: false });
    expect(outcomeOf({ transactionStatus: "Expired" }).state).toBe("failed");
  });
});

describe("DevBkashProvider", () => {
  it("only takes the money after approval and our completion", async () => {
    const sim = new DevBkashProvider();
    const { providerRef } = await sim.createSession({ ...request, amountMinor: 12_000 });
    expect(await sim.complete(providerRef)).toEqual({ state: "pending", approved: false });

    const back = DevBkashProvider.decide(providerRef, "approve")!;
    expect(new URL(back).searchParams.get("status")).toBe("success");
    expect(await sim.status(providerRef)).toEqual({ state: "pending", approved: true });
    expect(await sim.complete(providerRef)).toMatchObject({ state: "paid", amountMinor: 12_000 });
    expect(DevBkashProvider.decide(providerRef, "cancel")).toBeNull();
  });

  it("rehearses a cancel and a low balance", async () => {
    const sim = new DevBkashProvider();
    const a = await sim.createSession(request);
    const b = await sim.createSession(request);
    DevBkashProvider.decide(a.providerRef, "cancel");
    DevBkashProvider.decide(b.providerRef, "insufficient");
    expect((await sim.complete(a.providerRef)).state).toBe("failed");
    expect(await sim.complete(b.providerRef)).toEqual({ state: "failed", reason: "Your bKash balance is not enough for this payment." });
  });
});
