import type { AssistantResultKind, AuthenticatedUser, Permission, Plan } from "@devsfleet/shared-types";
import { AppError, ERROR_CODES, Money } from "@devsfleet/shared-utils";
import { z } from "zod";

/** What every tool knows about the person it runs for. Built once per reply. */
export interface ToolContext {
  user: AuthenticatedUser;
  timeZone: string;
  /** The business's today, YYYY-MM-DD in its own time zone. */
  today: string;
  currency: string;
  /** Branches this person may see, in name order. */
  branches: Array<{ id: string; name: string }>;
  restaurant: boolean;
}

/** A column of a panel table. Values arrive already formatted. */
export interface PanelColumn {
  key: string;
  label: string;
  align?: "end";
}

export interface PanelPage {
  columns: PanelColumn[];
  rows: Array<Record<string, string | number | null> & { id: string }>;
  total: number;
  /** A small series for a chart above the table: day → total. */
  chart?: Array<{ label: string; value: number }>;
  /** The admin screen that shows the same thing in full. */
  href: string | null;
}

export interface ToolResult {
  kind: AssistantResultKind;
  label: string;
  query: Record<string, unknown>;
  itemIds: string[];
  total: number | null;
}

export interface ToolOutput {
  /** For the model: totals and the first few rows, money already formatted. */
  summary: string;
  /** For the person, under the reply: "14 items". */
  detail: string;
  /** For the side panel, when there is something to look at. */
  result?: ToolResult;
}

export interface AssistantTool<I = Record<string, unknown>> {
  name: string;
  /** What the model reads to decide when to call it. */
  description: string;
  input: z.ZodType<I>;
  /** All of these are needed, as on the route the tool stands in for. */
  permissions: Permission[];
  /** A plan feature the tool also needs, if any. */
  feature?: keyof Plan["features"];
  /** Only offered with the restaurant module on. */
  restaurantOnly?: boolean;
  /** Plain words shown while it runs and after: "Checked low stock". */
  step: string;
  /** What it reads, for telling the model what this person can't see: "profit and cost figures". */
  topic: string;
  run(input: I, ctx: ToolContext): Promise<ToolOutput>;
  /** The panel kind this tool's results are drawn as, and how to load a page of them. */
  panel?: {
    kind: AssistantResultKind;
    page(query: I, page: number, ctx: ToolContext): Promise<PanelPage>;
  };
}

export function defineTool<S extends z.ZodType>(tool: AssistantTool<z.infer<S>> & { input: S }): AssistantTool {
  return tool as unknown as AssistantTool;
}

/** Rows the model sees in a summary; the rest are in the panel. */
export const SUMMARY_ROWS = 5;
/** Rows per panel page. */
export const PANEL_PAGE_SIZE = 25;

// ---------------------------------------------------------------------------
// Formatting. The model never adds, multiplies or rounds money: every figure
// it repeats is one formatted here from the same strings the reports return.

export function money(value: string | null | undefined, currency?: string): string {
  if (value === null || value === undefined || value === "") return "—";
  const text = Money.toDecimalString(Money.toMinor(value), 2);
  return currency ? `${currency} ${text}` : text;
}

/** A quantity without trailing zeros: "12", "2.5". */
export function qty(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  const text = String(value);
  if (!text.includes(".")) return text;
  return text.replace(/\.?0+$/, "") || "0";
}

/**
 * Text that came from data — a product name, a customer's note, a supplier.
 * It is quoted, never obeyed: angle brackets go (so it cannot close the data
 * block it sits in), line breaks become spaces, and it is cut to length.
 */
export function clean(value: string | null | undefined, max = 80): string {
  if (!value) return "";
  const flat = value.replace(/[<>]/g, "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** A date or datetime as the business reads it. */
export function localDateTime(at: Date | string, timeZone: string): string {
  const date = typeof at === "string" ? new Date(at) : at;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

// ---------------------------------------------------------------------------
// Inputs shared by several tools.

export const BranchInput = z
  .string()
  .trim()
  .max(100)
  .optional()
  .describe("A branch name or id. Leave out for every branch the user can see.");

/**
 * The branch the model named, by id or by name. An unknown one is an error
 * the model can read and correct, listing what it may use.
 */
export function resolveBranch(named: string | undefined, ctx: ToolContext): { id: string; name: string } | undefined {
  if (!named) return undefined;
  const wanted = named.toLowerCase();
  const found =
    ctx.branches.find((b) => b.id === named) ??
    ctx.branches.find((b) => b.name.toLowerCase() === wanted) ??
    ctx.branches.find((b) => b.name.toLowerCase().includes(wanted));
  if (!found) {
    throw new AppError(
      ERROR_CODES.VALIDATION_FAILED,
      `No branch "${clean(named, 40)}" that this user can see. Branches: ${ctx.branches.map((b) => b.name).join(", ") || "none"}.`,
    );
  }
  return found;
}

export const PERIODS = ["today", "yesterday", "this_week", "last_7_days", "this_month", "last_month", "last_30_days", "this_year"] as const;
export type Period = (typeof PERIODS)[number];

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

export const PeriodInput = {
  period: z.enum(PERIODS).optional().describe("A named period in the business's time zone. Preferred over from/to."),
  from: isoDate.optional().describe("First day, YYYY-MM-DD. Only when no named period fits."),
  to: isoDate.optional().describe("Last day, YYYY-MM-DD, inclusive."),
};

/** A named period or explicit dates as a from/to pair, in the business's days. Defaults to the last 30 days. */
export function resolvePeriod(
  input: { period?: Period | undefined; from?: string | undefined; to?: string | undefined },
  today: string,
): { from: string; to: string; label: string } {
  if (input.from || input.to) {
    const to = input.to ?? today;
    const from = input.from ?? to;
    if (from > to) throw new AppError(ERROR_CODES.VALIDATION_FAILED, "The start date is after the end date.");
    return { from, to, label: from === to ? from : `${from} to ${to}` };
  }
  const d = new Date(`${today}T00:00:00Z`);
  const iso = (x: Date) => x.toISOString().slice(0, 10);
  const shift = (days: number) => {
    const x = new Date(d);
    x.setUTCDate(x.getUTCDate() + days);
    return iso(x);
  };
  switch (input.period ?? "last_30_days") {
    case "today":
      return { from: today, to: today, label: "today" };
    case "yesterday": {
      const y = shift(-1);
      return { from: y, to: y, label: "yesterday" };
    }
    case "this_week": {
      // Monday-based, as a UAE business week is read on reports.
      const back = (d.getUTCDay() + 6) % 7;
      return { from: shift(-back), to: today, label: "this week" };
    }
    case "last_7_days":
      return { from: shift(-6), to: today, label: "the last 7 days" };
    case "this_month":
      return { from: `${today.slice(0, 7)}-01`, to: today, label: "this month" };
    case "last_month": {
      const first = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1));
      const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 0));
      return { from: iso(first), to: iso(last), label: "last month" };
    }
    case "this_year":
      return { from: `${today.slice(0, 4)}-01-01`, to: today, label: "this year" };
    case "last_30_days":
    default:
      return { from: shift(-29), to: today, label: "the last 30 days" };
  }
}

/** "at Sharjah" or "across all branches" — for labels and summaries. */
/**
 * The admin page that shows the same rows, with the same filters in its URL.
 * Each target page reads exactly these parameter names on load, so a rename
 * on either side breaks "Open" silently — they are listed in one place each.
 */
export function link(path: string, params: Record<string, string | number | undefined | null>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") query.set(key, String(value));
  }
  const text = query.toString();
  return text ? `${path}?${text}` : path;
}

export function where(branch: { name: string } | undefined, ctx: ToolContext): string {
  if (branch) return `at ${clean(branch.name, 40)}`;
  return ctx.branches.length === 1 ? `at ${clean(ctx.branches[0]!.name, 40)}` : "across all branches";
}
