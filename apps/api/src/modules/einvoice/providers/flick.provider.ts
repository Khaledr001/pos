import type { AspCallback, AspError, AspProvider, AspResult, AspStatusPoll, AspSubmission } from "./asp-provider.js";
import { sendGuarded, UnsafeUrlError, type GuardedResponse, type HttpsSender } from "./ssrf.js";

/** Flick's UAE sandbox. Documents sent here never reach the tax authority. */
export const FLICK_SANDBOX_BASE_URL = "https://sb-ae-api.flick.network";

/** Flick has not published its UAE production address; whatever it gives a business must be one of its own hosts. */
export function isFlickHost(hostname: string): boolean {
  return hostname === "flick.network" || hostname.endsWith(".flick.network");
}

export function isFlickSandbox(baseUrl: string): boolean {
  return new URL(baseUrl).hostname === new URL(FLICK_SANDBOX_BASE_URL).hostname;
}

/** A document id that cannot exist: asking for it proves the key works without touching real data. */
const PROBE_DOCUMENT_ID = "00000000-0000-4000-8000-000000000000";

/**
 * Flick Network (accredited UAE ASP 138271).
 * https://docs.flick.network/global-einvoicing/uae-einvoicing
 *
 * POST /v3/{participant}/documents takes our PINT AE XML as is; Flick parses
 * it into its own model, validates it, delivers it over Peppol and reports it
 * to the FTA. The BTAE-07 uuid goes in as the Idempotency-Key, so a retry after
 * a timeout returns the original document (`is_duplicate`) instead of sending
 * it twice.
 *
 * Flick does not document webhooks, so it never calls our callback URL: the
 * sweep polls GET /v3/{participant}/documents/{id} for submitted documents.
 */
export class FlickProvider implements AspProvider {
  readonly name = "flick" as const;

  constructor(
    private readonly options: { baseUrl: string; participantId: string | null; apiKey: string | null },
    private readonly send: HttpsSender = sendGuarded,
  ) {}

  async submit(s: AspSubmission): Promise<AspResult> {
    const response = await this.request("POST", "documents", { body: s.xml, contentType: "application/xml", idempotencyKey: s.uuid });
    if ("failure" in response) return response.failure;

    const { status, body } = response.reply;
    if (status === 400 || status === 422) {
      const errors = flickErrors(body);
      return { ok: false, kind: "rejected", errors: errors.length ? errors : [{ code: `HTTP_${status}`, message: "Flick rejected the document." }] };
    }
    const doc = flickDocument(body);
    if (status >= 400 || !doc) return { ok: false, kind: "retry", message: status >= 400 ? `Flick answered HTTP ${status}.` : "Flick's reply was not understood." };

    const report = reportFor(doc);
    if (report?.status === "rejected") return { ok: false, kind: "rejected", errors: report.errors, providerRef: doc.id };
    return { ok: true, providerRef: doc.id, status: report?.status === "delivered" ? "delivered" : "submitted" };
  }

  async fetchStatus(providerRef: string): Promise<AspStatusPoll> {
    const response = await this.request("GET", `documents/${encodeURIComponent(providerRef)}`);
    if ("failure" in response) return { ok: false, message: response.failure.message };
    const { status, body } = response.reply;
    if (status === 404) return { ok: false, message: "Flick has no document under that reference." };
    const doc = flickDocument(body);
    if (status >= 400 || !doc) return { ok: false, message: status >= 400 ? `Flick answered HTTP ${status}.` : "Flick's reply was not understood." };
    return {
      ok: true,
      report: reportFor(doc),
      detail: { status: doc.status, exchangeStatus: doc.exchangeStatus, reportingStatus: doc.reportingStatus, ...(doc.reportingReference ? { reportingReference: doc.reportingReference } : {}) },
    };
  }

  async testConnection(): Promise<{ ok: boolean; message: string }> {
    const response = await this.request("GET", `documents/${PROBE_DOCUMENT_ID}`);
    if ("failure" in response) return { ok: false, message: response.failure.message };
    const { status } = response.reply;
    // Flick answers 404 both for a document and for a participant it does not know, so a 404 proves the key, not the participant id.
    if (status === 404 || status === 200) return { ok: true, message: "Flick accepted the API key. The participant id is confirmed when the first document is sent." };
    return { ok: false, message: `Flick answered HTTP ${status}.` };
  }

  private async request(
    method: "GET" | "POST",
    path: string,
    payload?: { body: string; contentType: string; idempotencyKey: string },
  ): Promise<{ reply: GuardedResponse } | { failure: Extract<AspResult, { ok: false; kind: "retry" | "permanent" }> }> {
    const { baseUrl, participantId, apiKey } = this.options;
    const permanent = (message: string) => ({ failure: { ok: false as const, kind: "permanent" as const, message } });
    if (!participantId) return permanent("No Flick participant id is stored.");
    if (!apiKey) return permanent("No Flick API key is stored.");

    let base: URL;
    try {
      base = new URL(baseUrl);
    } catch {
      return permanent("The Flick API address is not a valid URL.");
    }
    if (!isFlickHost(base.hostname)) return permanent("The Flick API address must be on flick.network.");

    let reply: GuardedResponse;
    try {
      reply = await this.send({
        url: `${base.origin}/v3/${encodeURIComponent(participantId)}/${path}`,
        method,
        headers: {
          accept: "application/json",
          // The UAE page documents X-Flick-Auth-Key; the general auth page documents a Bearer token. Both are the dashboard key.
          "x-flick-auth-key": apiKey,
          authorization: `Bearer ${apiKey}`,
          ...(payload ? { "content-type": payload.contentType, "idempotency-key": payload.idempotencyKey } : {}),
        },
        ...(payload ? { body: payload.body } : {}),
        allowedHosts: [base.hostname],
      });
    } catch (error) {
      if (error instanceof UnsafeUrlError) return permanent(`The Flick API address was refused: ${error.message}.`);
      return { failure: { ok: false, kind: "retry", message: "Could not reach Flick (network error or timeout)." } };
    }

    const { status } = reply;
    if (status === 401) return permanent("Flick refused the API key (HTTP 401).");
    if (status === 403) return permanent("Flick refused the request (HTTP 403): the participant is not active, or the key does not own it.");
    if (status === 408 || status === 429 || status >= 500) return { failure: { ok: false, kind: "retry", message: `Flick is unavailable (HTTP ${status}).` } };
    if (status >= 300 && status < 400) return permanent("The Flick API redirected, which is not followed.");
    if (status === 404 && method === "POST") return permanent("Flick does not know this participant id (HTTP 404).");
    return { reply };
  }
}

export interface FlickDocument {
  id: string;
  status: string | null;
  exchangeStatus: string | null;
  reportingStatus: string | null;
  reportingReference: string | null;
  errors: AspError[];
}

/** The `data` of Flick's `{status, message, data}` envelope; anything unexpected is null, never a throw. */
export function flickDocument(text: string): FlickDocument | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const data = value && typeof value === "object" ? (value as { data?: unknown }).data : undefined;
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  const id = typeof d.id === "string" && d.id.trim() ? d.id.trim().slice(0, 200) : null;
  if (!id) return null;
  const word = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().toLowerCase().slice(0, 40) : null);
  return {
    id,
    status: word(d.status),
    exchangeStatus: word(d.exchange_status),
    reportingStatus: word(d.reporting_status),
    reportingReference: typeof d.reporting_reference === "string" ? d.reporting_reference.slice(0, 200) : null,
    errors: toErrors(d.errors),
  };
}

/**
 * What a Flick document's state means for ours, or null while it is still on its way.
 * Flick lists its values as examples (processing/completed/failed, pending/delivered/failed),
 * so anything unrecognised is treated as "not yet", never as an outcome.
 */
export function reportFor(doc: FlickDocument): AspCallback | null {
  if (doc.status === "failed" || doc.exchangeStatus === "failed") {
    return { id: doc.id, status: "rejected", errors: doc.errors.length ? doc.errors : [{ code: "FLICK_FAILED", message: `Flick reports the document as failed (${doc.exchangeStatus === "failed" ? "Peppol delivery" : "processing"}).` }] };
  }
  if (doc.exchangeStatus === "delivered") return { id: doc.id, status: "delivered", errors: [] };
  return null;
}

/**
 * Errors from either shape Flick documents: the UAE endpoint's `errors: [{code, message, path}]`,
 * or the general `{code, message}` one, where `message` may itself be an object of field messages.
 */
export function flickErrors(text: string): AspError[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return [];
  }
  if (!value || typeof value !== "object") return [];
  const v = value as { errors?: unknown; code?: unknown; message?: unknown };
  const listed = toErrors(v.errors);
  if (listed.length) return listed;
  if (typeof v.message === "string") return [{ code: String(v.code ?? "FLICK_ERROR").slice(0, 60), message: v.message.slice(0, 500) }];
  if (v.message && typeof v.message === "object") {
    return Object.entries(v.message as Record<string, unknown>)
      .slice(0, 50)
      .map(([field, m]) => ({ code: String(v.code ?? "FLICK_ERROR").slice(0, 60), message: `${field}: ${Array.isArray(m) ? m.join(" ") : String(m)}`.slice(0, 500) }));
  }
  return [];
}

function toErrors(raw: unknown): AspError[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 50).map((e) => {
    const x = e && typeof e === "object" ? (e as { code?: unknown; message?: unknown; path?: unknown }) : {};
    const message = String(x.message ?? "Flick reported a problem.");
    // The path is Flick's JSON path into its own model; it still tells staff which field to look at.
    const where = typeof x.path === "string" && x.path ? ` (${x.path})` : "";
    return { code: String(x.code ?? "FLICK_ERROR").slice(0, 60), message: `${message}${where}`.slice(0, 500) };
  });
}
