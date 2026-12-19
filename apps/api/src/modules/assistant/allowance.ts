import { schema, sql, type Transaction } from "@devsfleet/db";
import { UNLIMITED, resolvePlan, type AssistantUsageView, type TenantSettings } from "@devsfleet/shared-types";

/** Hard caps on one reply. Each exists to stop a runaway loop costing money or time. */
export const ASSISTANT_RUN_LIMITS = {
  /** Model calls per reply: tools, then an answer. The last round may not call tools. */
  rounds: 6,
  /** Output tokens per model call. */
  outputTokens: 1200,
  /** Earlier messages sent with each new one. */
  historyMessages: 20,
  /** Spend on one reply, USD. Stops the loop well before it matters to the month. */
  replyUsd: 0.05,
  /** Messages a person may send per minute. */
  perMinute: 10,
  /** Replies one person may have being written at once, across their chats. */
  runningPerUser: 2,
  /** Tool calls the model may make in one round; the rest are refused. */
  toolCallsPerRound: 6,
  /** Tool calls in one whole reply. */
  toolCallsPerReply: 15,
} as const;

/**
 * The first instant of the business's current month, and of the next, as
 * UTC dates: the allowance follows the shop's calendar, not the server's.
 */
export function monthWindow(now: Date, timeZone: string): { start: Date; next: Date; renewsOn: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit" })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const year = Number(parts.year);
  const month = Number(parts.month);
  const start = zonedMidnight(year, month, timeZone);
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return {
    start,
    next: zonedMidnight(nextYear, nextMonth, timeZone),
    renewsOn: `${nextYear}-${String(nextMonth).padStart(2, "0")}-01`,
  };
}

/** Midnight on the 1st of `month` in `timeZone`, as a UTC instant. */
function zonedMidnight(year: number, month: number, timeZone: string): Date {
  const guess = Date.UTC(year, month - 1, 1);
  // The zone's offset at that moment: format the UTC guess in the zone and
  // read back how far the wall clock is from it.
  const wall = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  })
    .formatToParts(new Date(guess))
    .reduce<Record<string, number>>((acc, p) => (p.type === "literal" ? acc : { ...acc, [p.type]: Number(p.value) }), {});
  const asUtc = Date.UTC(wall.year!, wall.month! - 1, wall.day!, wall.hour!, wall.minute!, wall.second!);
  return new Date(guess - (asUtc - guess));
}

/** What the tenant has spent on the assistant since the start of its month, USD. */
export async function spentThisMonth(tx: Transaction, start: Date): Promise<number> {
  const [row] = await tx
    .select({ total: sql<string>`coalesce(sum(${schema.assistantRuns.costUsd}), 0)::text` })
    .from(schema.assistantRuns)
    .where(sql`${schema.assistantRuns.startedAt} >= ${start.toISOString()}`);
  // A spend estimate compared against a budget, never a ledger amount (D19).
  return Number(row?.total ?? 0);
}

/**
 * The allowance as the tenant sees it. `spent` is in dollars and stays here:
 * the view carries a percentage.
 */
export function usageView(input: {
  planId: string | null | undefined;
  settings: TenantSettings;
  spentUsd: number;
  now: Date;
}): AssistantUsageView & { exhausted: boolean } {
  const plan = resolvePlan(input.planId);
  const { renewsOn } = monthWindow(input.now, input.settings.locale.timezone);
  const budget = plan.assistantMonthlyUsd;
  const unlimited = budget === UNLIMITED;

  let reason: string | null = null;
  if (!plan.features.assistant || budget === 0) reason = `Your ${plan.name} plan doesn't include the assistant.`;
  else if (!input.settings.assistant.enabled) reason = "The assistant is switched off in Settings.";

  const percentLeft = unlimited ? 100 : budget > 0 ? Math.max(0, Math.floor((1 - input.spentUsd / budget) * 100)) : 0;
  const exhausted = !unlimited && input.spentUsd >= budget;

  return {
    available: reason === null,
    reason,
    percentLeft,
    unlimited,
    renewsOn,
    exhausted,
  };
}
