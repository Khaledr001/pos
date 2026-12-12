import { describe, expect, it, vi } from "vitest";
import { nextPollAt } from "../delivery-policy.js";
import type { AspSubmission } from "./asp-provider.js";
import { FLICK_SANDBOX_BASE_URL, FlickProvider, flickErrors, isFlickHost, isFlickSandbox } from "./flick.provider.js";
import { UnsafeUrlError, type GuardedRequest, type GuardedResponse } from "./ssrf.js";

const PARTICIPANT = "3f0c2b1e-8a4d-4c6f-9b2a-1d5e7f9a0b3c";
const submission: AspSubmission = {
  uuid: "f12f329f-6430-4399-b661-7c5cd9c3a9e6",
  docType: "invoice",
  documentNumber: "INV-1",
  issuedAt: "2026-11-03T08:15:30.000Z",
  xml: "<Invoice/>",
  xmlSha256: "abc",
  sandbox: true,
};

const reply = (status: number, body: unknown): GuardedResponse => {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return { status, body: text, bytes: Buffer.from(text), contentType: "application/json" };
};
const envelope = (data: Record<string, unknown>) => ({ status: "success", message: "Document submitted successfully", data });

function flick(answer: GuardedResponse | Error, options: Partial<{ baseUrl: string; participantId: string | null; apiKey: string | null }> = {}) {
  const send = vi.fn(async (_req: GuardedRequest) => {
    if (answer instanceof Error) throw answer;
    return answer;
  });
  const provider = new FlickProvider({ baseUrl: FLICK_SANDBOX_BASE_URL, participantId: PARTICIPANT, apiKey: "flk_test_key", ...options }, send);
  return { provider, send };
}

describe("FlickProvider.submit", () => {
  it("posts our PINT AE XML as is, scoped to the participant, with the uuid as the idempotency key", async () => {
    const { provider, send } = flick(reply(200, envelope({ id: "doc-1", status: "processing", exchange_status: "pending", reporting_status: "pending" })));
    await provider.submit(submission);
    const req = send.mock.calls[0]![0];
    expect(req.method).toBe("POST");
    expect(req.url).toBe(`https://sb-ae-api.flick.network/v3/${PARTICIPANT}/documents`);
    expect(req.body).toBe("<Invoice/>");
    expect(req.headers).toMatchObject({ "content-type": "application/xml", "idempotency-key": submission.uuid, "x-flick-auth-key": "flk_test_key" });
    expect(req.allowedHosts).toEqual(["sb-ae-api.flick.network"]);
  });

  it("is submitted while Flick is still processing, and keeps Flick's id as the reference", async () => {
    const { provider } = flick(reply(200, envelope({ id: "doc-1", status: "processing", exchange_status: "pending" })));
    expect(await provider.submit(submission)).toEqual({ ok: true, providerRef: "doc-1", status: "submitted" });
  });

  it("is delivered when Flick already delivered it over Peppol (e.g. a duplicate of an earlier send)", async () => {
    const { provider } = flick(reply(200, envelope({ id: "doc-1", status: "completed", exchange_status: "delivered", is_duplicate: true })));
    expect(await provider.submit(submission)).toEqual({ ok: true, providerRef: "doc-1", status: "delivered" });
  });

  it("turns a 400 into a rejection carrying Flick's rule ids and paths", async () => {
    const { provider } = flick(
      reply(400, { status: "failed", message: "Invalid request payload.", errors: [{ code: "ibr-159-ae", message: "Exchange rate is required", path: "currency_exchange_rate", document_identifier: "INV-1" }], warnings: [] }),
    );
    expect(await provider.submit(submission)).toEqual({ ok: false, kind: "rejected", errors: [{ code: "ibr-159-ae", message: "Exchange rate is required (currency_exchange_rate)" }] });
  });

  it("rejects a document Flick accepted but marks as failed", async () => {
    const result = await flick(reply(200, envelope({ id: "doc-9", status: "failed", exchange_status: "pending" }))).provider.submit(submission);
    expect(result).toMatchObject({ ok: false, kind: "rejected", providerRef: "doc-9" });
  });

  it.each([
    [401, "permanent"],
    [403, "permanent"],
    [404, "permanent"],
    [429, "retry"],
    [500, "retry"],
    [503, "retry"],
  ] as const)("maps HTTP %i to %s", async (status, kind) => {
    expect(await flick(reply(status, {})).provider.submit(submission)).toMatchObject({ ok: false, kind });
  });

  it("retries a network failure without echoing the transport's message", async () => {
    const result = await flick(new Error("connect ECONNREFUSED 10.0.0.7:443")).provider.submit(submission);
    expect(result).toEqual({ ok: false, kind: "retry", message: "Could not reach Flick (network error or timeout)." });
  });

  it("retries a 200 it cannot read rather than guessing", async () => {
    expect(await flick(reply(200, "<html>gateway</html>")).provider.submit(submission)).toMatchObject({ ok: false, kind: "retry" });
  });

  it("refuses to send without a participant id or key, or to a host that is not Flick's", async () => {
    expect(await flick(reply(200, {}), { participantId: null }).provider.submit(submission)).toMatchObject({ kind: "permanent" });
    expect(await flick(reply(200, {}), { apiKey: null }).provider.submit(submission)).toMatchObject({ kind: "permanent" });
    const { provider, send } = flick(reply(200, {}), { baseUrl: "https://flick.network.evil.example" });
    expect(await provider.submit(submission)).toMatchObject({ kind: "permanent" });
    expect(send).not.toHaveBeenCalled();
  });

  it("reports a refused address as permanent", async () => {
    expect(await flick(new UnsafeUrlError("blocked")).provider.submit(submission)).toMatchObject({ kind: "permanent" });
  });
});

describe("FlickProvider.fetchStatus", () => {
  it("asks for the document by Flick's id", async () => {
    const { provider, send } = flick(reply(200, envelope({ id: "doc-1", status: "processing", exchange_status: "pending" })));
    await provider.fetchStatus("doc-1");
    expect(send.mock.calls[0]![0]).toMatchObject({ method: "GET", url: `https://sb-ae-api.flick.network/v3/${PARTICIPANT}/documents/doc-1` });
  });

  it("reports nothing while delivery is pending", async () => {
    const poll = await flick(reply(200, envelope({ id: "doc-1", status: "processing", exchange_status: "pending", reporting_status: "pending" }))).provider.fetchStatus("doc-1");
    expect(poll).toMatchObject({ ok: true, report: null, detail: { exchangeStatus: "pending", reportingStatus: "pending" } });
  });

  it("reports delivery, and keeps the FTA reporting reference", async () => {
    const poll = await flick(reply(200, envelope({ id: "doc-1", status: "completed", exchange_status: "delivered", reporting_status: "reported", reporting_reference: "FTA-2026-0098231" }))).provider.fetchStatus("doc-1");
    expect(poll).toEqual({ ok: true, report: { id: "doc-1", status: "delivered", errors: [] }, detail: { status: "completed", exchangeStatus: "delivered", reportingStatus: "reported", reportingReference: "FTA-2026-0098231" } });
  });

  it("reports a failed Peppol delivery as a rejection", async () => {
    const poll = await flick(reply(200, envelope({ id: "doc-1", status: "completed", exchange_status: "failed" }))).provider.fetchStatus("doc-1");
    expect(poll).toMatchObject({ ok: true, report: { status: "rejected" } });
  });

  it("treats a status value it does not know as 'not yet', never as an outcome", async () => {
    const poll = await flick(reply(200, envelope({ id: "doc-1", status: "queued_for_review", exchange_status: "in_transit" }))).provider.fetchStatus("doc-1");
    expect(poll).toMatchObject({ ok: true, report: null });
  });

  it("is a failed poll, not a rejection, when Flick does not know the document", async () => {
    expect(await flick(reply(404, {})).provider.fetchStatus("doc-1")).toEqual({ ok: false, message: "Flick has no document under that reference." });
  });
});

describe("FlickProvider.testConnection", () => {
  it("probes a document that cannot exist, and counts Flick's 404 as a working key", async () => {
    const { provider, send } = flick(reply(404, {}));
    expect(await provider.testConnection()).toMatchObject({ ok: true });
    expect(send.mock.calls[0]![0].method).toBe("GET");
  });

  it("fails on a refused key or an inactive participant", async () => {
    expect(await flick(reply(401, {})).provider.testConnection()).toMatchObject({ ok: false, message: expect.stringMatching(/API key/) });
    expect(await flick(reply(403, {})).provider.testConnection()).toMatchObject({ ok: false, message: expect.stringMatching(/participant/) });
  });
});

describe("flickErrors", () => {
  it("reads the general error shape, where message may be an object of field messages", () => {
    expect(flickErrors(JSON.stringify({ code: "validation_error", message: { issue_date: ["Invalid date"] } }))).toEqual([{ code: "validation_error", message: "issue_date: Invalid date" }]);
    expect(flickErrors(JSON.stringify({ code: "request_error", message: "Bad request" }))).toEqual([{ code: "request_error", message: "Bad request" }]);
    expect(flickErrors("not json")).toEqual([]);
  });
});

describe("Flick hosts", () => {
  it("accepts only flick.network and its subdomains", () => {
    expect(isFlickHost("sb-ae-api.flick.network")).toBe(true);
    expect(isFlickHost("ae-api.flick.network")).toBe(true);
    expect(isFlickHost("flick.network.evil.example")).toBe(false);
    expect(isFlickHost("evilflick.network")).toBe(false);
  });

  it("knows the sandbox address", () => {
    expect(isFlickSandbox(FLICK_SANDBOX_BASE_URL)).toBe(true);
    expect(isFlickSandbox("https://ae-api.flick.network")).toBe(false);
  });
});

describe("nextPollAt", () => {
  const submitted = new Date("2026-12-12T10:00:00Z");
  const after = (ms: number) => nextPollAt(submitted, new Date(submitted.getTime() + ms)).getTime() - (submitted.getTime() + ms);

  it("asks every minute at first, then less and less often", () => {
    expect(after(2 * 60_000)).toBe(60_000);
    expect(after(20 * 60_000)).toBe(5 * 60_000);
    expect(after(5 * 60 * 60_000)).toBe(30 * 60_000);
    expect(after(3 * 24 * 60 * 60_000)).toBe(6 * 60 * 60_000);
  });
});
