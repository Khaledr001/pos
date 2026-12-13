/**
 * The back-office assistant: the shapes the API sends the admin panel.
 *
 * The assistant reads through tools and never writes. What it finds goes to
 * the chat as a short reply and to the side panel as a result the panel loads
 * itself, so a figure on screen always comes from the same report the rest of
 * the admin panel uses, not from the model's text.
 */

export const ASSISTANT_MESSAGE_STATUSES = ["pending", "done", "error", "stopped"] as const;
export type AssistantMessageStatus = (typeof ASSISTANT_MESSAGE_STATUSES)[number];

export const ASSISTANT_RUN_STATUSES = ["running", "done", "failed", "stopped"] as const;
export type AssistantRunStatus = (typeof ASSISTANT_RUN_STATUSES)[number];

/** What the panel knows how to draw. Each kind reloads its rows from `ref` when opened. */
export const ASSISTANT_RESULT_KINDS = [
  "products",
  "stock",
  "low_stock",
  "reorder",
  "sales",
  "sales_summary",
  "top_products",
  "profit",
  "customers",
  "sale",
  "customer",
  "product",
  "day_close",
] as const;
export type AssistantResultKind = (typeof ASSISTANT_RESULT_KINDS)[number];

/** Limits the admin panel needs to know about, so it can say so before the API refuses. */
export const ASSISTANT_LIMITS = {
  messageChars: 2000,
  selectedIds: 10,
} as const;

/** One tool the assistant used for a reply, shown under it: "Checked low stock · 14 items". */
export interface AssistantToolStep {
  tool: string;
  /** Plain words for the person reading, not the tool's name. */
  label: string;
  /** Short outcome, e.g. "14 items"; absent while it runs or when it failed. */
  detail?: string;
  ok: boolean;
}

/** A result the reply points at; opening it shows it in the panel. */
export interface AssistantResultRef {
  id: string;
  kind: AssistantResultKind;
  label: string;
  total: number | null;
}

export interface AssistantMessageView {
  id: string;
  role: "user" | "assistant";
  text: string;
  status: AssistantMessageStatus;
  runId: string | null;
  toolSteps: AssistantToolStep[];
  results: AssistantResultRef[];
  selectedIds: string[];
  rating: 1 | -1 | null;
  createdAt: string;
}

export interface AssistantChatSummary {
  id: string;
  title: string;
  updatedAt: string;
}

export interface AssistantChatView extends AssistantChatSummary {
  messages: AssistantMessageView[];
}

/**
 * The month's allowance, as the tenant sees it. Dollars never leave the API:
 * a percentage is what a shop owner can act on, and the price of a model call
 * is the platform's business, not theirs.
 */
export interface AssistantUsageView {
  /** Plan and setting both allow it. */
  available: boolean;
  /** Why not, in words for the person reading, when `available` is false. */
  reason: string | null;
  /** 0–100, whole numbers. 100 for an unlimited plan. */
  percentLeft: number;
  unlimited: boolean;
  /** ISO date the allowance renews (the 1st of next month, tenant time zone). */
  renewsOn: string;
}

export interface AssistantSendResult {
  runId: string;
  userMessage: AssistantMessageView;
  reply: AssistantMessageView;
  usage: AssistantUsageView;
}

/** A row of a result, as the panel draws it. Columns depend on `kind`. */
export interface AssistantResultView {
  id: string;
  kind: AssistantResultKind;
  label: string;
  /** Rows as of now, which may differ from when the assistant looked. */
  total: number;
  /** What the tool was asked, so the panel can say "Low stock · Sharjah". */
  query: Record<string, unknown>;
  /** The table's columns; every value in `rows` is already formatted for display. */
  columns: Array<{ key: string; label: string; align?: "end" }>;
  rows: Array<Record<string, string | number | null> & { id: string }>;
  /** A small series drawn above the table, when the result has one. */
  chart: Array<{ label: string; value: number }> | null;
  page: number;
  pageSize: number;
  /** Link to the screen in the admin panel that shows the same thing in full. */
  href: string | null;
}

/**
 * Streamed while a reply is written. `seq` numbers every event of a run from
 * 1, so a reconnect asks for `after=<last seq>` and misses nothing.
 */
export type AssistantRunEvent =
  | { seq: number; type: "text"; data: { delta: string } }
  | { seq: number; type: "tool"; data: { index: number; step: AssistantToolStep } }
  | { seq: number; type: "result"; data: AssistantResultRef }
  | { seq: number; type: "done"; data: { status: AssistantMessageStatus; text: string; usage: AssistantUsageView | null } }
  | { seq: number; type: "error"; data: { message: string } };

export type AssistantRunEventType = AssistantRunEvent["type"];
