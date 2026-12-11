import { AppError, ERROR_CODES, Money } from "@devsfleet/shared-utils";

/**
 * Cash rounding the till applied: what it added to the bill, signed (-0.08
 * when 41.58 was settled in cash as 41.50, there being no coin under 25
 * fils). Kept beside the total, never inside it, so the tax document doesn't
 * move with the coins.
 *
 * Bounded to half a step, and cash only. The "paid in full" half of the rule
 * is checked by the caller once the tenders are allocated: a cashier can't
 * use it to shave a bill that's going on account.
 */
export function cashRoundingFor(claimed: string | undefined, payments: ReadonlyArray<{ method: string }>): Money.Minor4 {
  const rounding = claimed ? Money.toMinor(claimed) : 0n;
  if (rounding === 0n) return 0n;
  if (!Money.isCashRounding(rounding)) {
    throw new AppError(
      ERROR_CODES.VALIDATION_FAILED,
      `Cash rounding of ${Money.toDecimalString(rounding, 3)} is more than the 25 fils coin allows. It can be at most 0.125 either way.`,
    );
  }
  if (!payments.some((p) => p.method === "cash")) {
    throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Only a bill paid in cash is rounded to the coin.");
  }
  return rounding;
}
