import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SCAN_TAX_TREATMENTS, type ScanKind, type ScanPartyDetails, type ScanTaxTreatment } from "@devsfleet/shared-types";
import { AppError, ERROR_CODES } from "@devsfleet/shared-utils";
import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { z } from "zod";
import type { Env } from "../../config/env.js";
import { LlmService } from "../ai/llm.service.js";

/** One item row as read off the paper. Numbers are decimal strings or null; never computed. */
export interface ReadLine {
  text: string;
  code: string | null;
  quantity: string | null;
  unit: string | null;
  unitPrice: string | null;
  lineTotal: string | null;
  unclear: boolean;
}

export interface ReadInvoice {
  partyName: string | null;
  party: ScanPartyDetails;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  currency: string | null;
  writtenTotal: string | null;
  writtenTax: string | null;
  priceTax: ScanTaxTreatment | null;
  lines: ReadLine[];
}

export interface ReadResult {
  invoice: ReadInvoice;
  /** The model's answer as it came back, kept on the scan as evidence. */
  raw: unknown;
  model: string;
  costUsd: string;
}

export interface Page {
  data: Buffer;
  contentType: string;
}

/** A long invoice book page holds ~30 rows; anything past this is the model looping. */
const MAX_LINES = 150;
/** Room for ~150 rows of JSON. */
const MAX_OUTPUT_TOKENS = 6000;

/** Whose invoice it is decides which of the two names on it is the other party. */
const KIND_NOTE: Record<ScanKind, string> = {
  purchase: "This is a PURCHASE invoice: we are the customer on it, and the other party is the supplier that issued it (letterhead, logo, stamp).",
  sale: "This is a SALES invoice: we issued it, and the other party is the customer it is made out to.",
};

let promptCache: string | null = null;
const prompt = () => (promptCache ??= readFileSync(join(__dirname, "prompt", "read-invoice.md"), "utf8").trim());

/**
 * What the model sends back, accepted loosely: a number where a string was
 * asked for, a missing key, an extra key. Everything is then normalised by
 * hand, because a model's idea of "1,250.00" or "15/3/26" is not ours.
 */
const looseValue = z.union([z.string(), z.number(), z.null()]).optional();
const LooseInvoiceSchema = z.object({
  partyName: looseValue,
  partyTrn: looseValue,
  partyPhone: looseValue,
  partyEmail: looseValue,
  partyAddress: looseValue,
  invoiceNumber: looseValue,
  invoiceDate: looseValue,
  currency: looseValue,
  writtenTotal: looseValue,
  writtenTax: looseValue,
  priceTax: looseValue,
  lines: z
    .array(
      z.object({
        text: looseValue,
        code: looseValue,
        quantity: looseValue,
        unit: looseValue,
        unitPrice: looseValue,
        lineTotal: looseValue,
        unclear: z.boolean().optional(),
      }),
    )
    .default([]),
});

/**
 * Reads photographed invoices with a vision model. It only transcribes: what
 * the rows say, as written. Matching, totals and every decision stay in code
 * and with the person reviewing.
 */
@Injectable()
export class VisionReader {
  constructor(
    private readonly llm: LlmService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  isAvailable(): boolean {
    return this.llm.isConfigured();
  }

  async read(kind: ScanKind, pages: Page[]): Promise<ReadResult> {
    if (!this.isAvailable()) {
      throw new AppError(ERROR_CODES.SCAN_READER_UNAVAILABLE, "No model is set up to read photos on this server.");
    }

    const result = await this.llm.chat({
      model: this.config.get("LLM_VISION_MODEL", { infer: true }),
      timeoutMs: this.config.get("LLM_VISION_TIMEOUT_MS", { infer: true }),
      maxTokens: MAX_OUTPUT_TOKENS,
      temperature: 0,
      responseFormat: "json",
      messages: [
        { role: "system", content: prompt() },
        {
          role: "user",
          content: `${KIND_NOTE[kind]} ${pages.length > 1 ? `These ${pages.length} photos are its pages, in order.` : "Read it."}`,
          images: pages.map((p) => `data:${p.contentType};base64,${p.data.toString("base64")}`),
        },
      ],
    });

    return {
      invoice: parseInvoice(result.content),
      raw: safeJson(result.content),
      model: result.usage.model,
      costUsd: result.usage.estimatedCostUsd,
    };
  }
}

/** The model's reply to a clean invoice, or a SCAN_READER_UNAVAILABLE explaining why not. */
export function parseInvoice(content: string | null): ReadInvoice {
  const json = safeJson(content);
  const parsed = LooseInvoiceSchema.safeParse(json);
  if (!parsed.success) {
    throw new AppError(ERROR_CODES.SCAN_READER_UNAVAILABLE, "The invoice could not be read. Try a clearer photo, or type the lines in.");
  }
  const v = parsed.data;
  const lines: ReadLine[] = [];
  for (const row of v.lines.slice(0, MAX_LINES)) {
    const text = clean(row.text, 300);
    if (!text) continue;
    const quantity = decimal(row.quantity);
    const unitPrice = decimal(row.unitPrice);
    const lineTotal = decimal(row.lineTotal);
    // A number the model wrote that we could not parse is a reading problem worth showing.
    const garbled = [row.quantity, row.unitPrice, row.lineTotal].some((raw, i) => present(raw) && [quantity, unitPrice, lineTotal][i] === null);
    lines.push({
      text,
      code: clean(row.code, 100),
      quantity,
      unit: clean(row.unit, 40),
      unitPrice,
      lineTotal,
      unclear: row.unclear === true || garbled,
    });
  }
  return {
    partyName: clean(v.partyName, 200),
    party: {
      trn: clean(v.partyTrn, 24),
      phone: clean(v.partyPhone, 20),
      email: clean(v.partyEmail, 255),
      address: clean(v.partyAddress, 300),
    },
    invoiceNumber: clean(v.invoiceNumber, 100),
    invoiceDate: isoDate(v.invoiceDate),
    currency: clean(v.currency, 10),
    writtenTotal: decimal(v.writtenTotal),
    writtenTax: decimal(v.writtenTax),
    priceTax: SCAN_TAX_TREATMENTS.find((t) => t === v.priceTax) ?? null,
    lines,
  };
}

function safeJson(content: string | null): unknown {
  if (!content) return null;
  // A model in JSON mode still sometimes wraps the object in a code fence.
  const body = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

function present(v: unknown): boolean {
  return v !== null && v !== undefined && String(v).trim() !== "";
}

/** Text off the paper, made safe to store and show: no control characters, no angle brackets, bounded. */
export function clean(v: unknown, max: number): string | null {
  if (!present(v)) return null;
  const text = String(v)
    .replace(/[\u0000-\u001f\u007f<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
  return text || null;
}

/**
 * "1,250.00", "Tk 450", "12.5 " → "1250.00", "450", "12.5". Anything that is
 * not one plain non-negative number comes back null rather than guessed at.
 */
const CURRENCY = "(?:aed|dhs?|sar|qar|omr|kwd|bhd|usd|bdt|tk|taka|rs\\.?|inr|[$৳€£])";
const CURRENCY_PREFIX = new RegExp(`^${CURRENCY}\\s*`, "i");
const CURRENCY_SUFFIX = new RegExp(`\\s*${CURRENCY}$`, "i");

/**
 * A number as written, or null. Only marks that are known to be decoration
 * are removed: a currency, a trailing "/-", thousands commas. Anything else
 * that isn't a digit means the reading is doubtful ("1O" is not 1, "-5" is
 * not 5, "12,5" is not 125), and null makes the line show as unclear.
 */
export function decimal(v: unknown): string | null {
  if (!present(v)) return null;
  // A JSON number arrives as a float: 0.1 + 0.2 must read as 0.3, and 1e21 as nothing.
  let text =
    typeof v === "number" ? (Number.isFinite(v) && v >= 0 ? v.toFixed(4).replace(/\.?0+$/, "") : "") : String(v).trim();
  text = text.replace(/\s*\/[-=]$/, "").replace(CURRENCY_PREFIX, "").replace(CURRENCY_SUFFIX, "").replace(/\s+/g, "");
  if (text.includes(",")) {
    if (!/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(text)) return null;
    text = text.replace(/,/g, "");
  }
  // The columns are numeric(12,4): eight whole digits, four decimals.
  return /^\d{1,8}(\.\d{1,4})?$/.test(text) ? text : null;
}

/** A real calendar date in YYYY-MM-DD, or null. */
export function isoDate(v: unknown): string | null {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v.trim())) return null;
  const d = new Date(`${v.trim()}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v.trim() ? v.trim() : null;
}
