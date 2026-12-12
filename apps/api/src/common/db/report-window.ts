import type { Transaction } from "@devsfleet/db";
import { resolveTenantSettings } from "@devsfleet/shared-types";
import { AppError, ERROR_CODES } from "@devsfleet/shared-utils";

/** The business's time zone, e.g. "Asia/Dubai": the one its days are counted in. */
export async function tenantTimeZone(tx: Transaction): Promise<string> {
  const tenant = await tx.query.tenants.findFirst({ columns: { settings: true } });
  return resolveTenantSettings(tenant?.settings).locale.timezone;
}

/**
 * The days a report covers: the ones asked for, or the last 30 ending today
 * at the business. Today in Dubai, not on the server, which runs in UTC and
 * would still be on yesterday for the first four hours of trading.
 *
 * Pair it with `localDateRange` on the timestamp being reported, so a day is
 * the business's day at both ends.
 */
export function reportWindow(
  query: { from?: string | undefined; to?: string | undefined },
  timeZone: string,
  options: { maxDays?: number; now?: Date } = {},
): { from: string; to: string; days: number } {
  const to = query.to ?? localDate(options.now ?? new Date(), timeZone);
  const from = query.from ?? shiftDays(to, -29);
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
  if (days < 1) throw new AppError(ERROR_CODES.VALIDATION_FAILED, "The start date is after the end date.");
  if (options.maxDays !== undefined && days > options.maxDays) {
    throw new AppError(ERROR_CODES.VALIDATION_FAILED, `A report covers at most ${options.maxDays} days.`);
  }
  return { from, to, days };
}

/** The calendar date at `at` in `timeZone`, as YYYY-MM-DD. */
export function localDate(at: Date, timeZone: string): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

function shiftDays(date: string, days: number): string {
  const shifted = new Date(`${date}T00:00:00Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}
