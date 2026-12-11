import {
  SERVICE_CHARGE_CODE,
  expectedServiceChargePercent as sharedExpectedPercent,
  resolvePlan,
  serviceChargeTax as sharedServiceChargeTax,
  type ModifierSnapshot,
  type OrderType,
  type TaxCategory,
  type TenantSettings,
} from "@devsfleet/shared-types";
import { AppError, ERROR_CODES, Money, type ChargeInput } from "@devsfleet/shared-utils";

/**
 * The restaurant module's money rules, as pure functions: the service charge a
 * bill owes, what a dish's modifiers add to it, and how tenders cover a tip.
 * The sale service calls these; nothing here touches the database.
 */

/** On for management and for the terminals: switched on, and the plan includes it. */
export function restaurantActive(settings: TenantSettings, planId: string | null | undefined): boolean {
  return settings.restaurant.enabled && resolvePlan(planId).features.restaurant;
}

/** The service charge a bill should carry now; the till applies the same rule. */
export function expectedServiceChargePercent(
  settings: TenantSettings,
  orderType: OrderType | null | undefined,
  covers: number | null | undefined,
): number {
  return sharedExpectedPercent(settings.restaurant, orderType, covers);
}

/** The VAT a service charge is taxed under: the standard rate when taxable, else out of scope. */
export function serviceChargeTax(settings: TenantSettings): { taxPercent: string; taxCategory: TaxCategory } {
  return sharedServiceChargeTax(settings.restaurant, settings.tax);
}

export function serviceChargeInput(percent: number, settings: TenantSettings): ChargeInput {
  const tax = serviceChargeTax(settings);
  return { code: SERVICE_CHARGE_CODE, percent: String(percent), taxPercent: tax.taxPercent, taxCategory: tax.taxCategory };
}

/**
 * Which service-charge percentage a pushed bill may carry.
 *
 * The terminal applied a figure and printed it; the server checks it the way
 * it checks a unit price. Lower than the settings say costs the business money,
 * so it needs `restaurant:waive_service_charge` (the cashier's own, or a
 * manager's grant at the till). Anything else stands as printed: a till that
 * was offline when the rate changed charged what its receipt says, and the
 * customer has already paid it.
 */
export function settleServiceChargePercent(input: {
  applied: number | undefined;
  expected: number;
  mayWaive: boolean;
}): number {
  const applied = input.applied ?? input.expected;
  if (applied < input.expected && !input.mayWaive) {
    throw new AppError(
      ERROR_CODES.INSUFFICIENT_PERMISSIONS,
      `This bill should carry a ${input.expected}% service charge. Reducing or removing it needs a manager's approval.`,
      { expected: input.expected, applied },
    );
  }
  return applied;
}

// -----------------------------------------------------------------------------
// Modifiers
// -----------------------------------------------------------------------------

export interface OfferedGroup {
  groupId: string;
  groupName: string;
  /** Not checked by the server (see ModifierPicker); carried for the screens that pick. */
  minSelect: number;
  maxSelect: number;
  modifiers: { id: string; name: string; priceDelta: string }[];
}

/**
 * Check a line's chosen modifiers against what the dish offers now, and price
 * them.
 *
 * Refused: a modifier the dish doesn't offer (or one switched off), the same
 * one twice, or more from a group than it allows. A priced modifier charged
 * below its current price needs `price:override`, exactly like the dish's own
 * price; at or above stands as printed.
 *
 * A group's MINIMUM (a side must be chosen) is the till's rule, not checked
 * here. It keeps the kitchen ticket complete; it isn't money, and refusing a
 * bill that was served and paid because a group became required afterwards
 * would help nobody.
 */
export function resolveModifiers(input: {
  productName: string;
  offered: OfferedGroup[];
  chosen: { modifierId: string; priceDelta?: string | undefined }[];
  mayUndercut: boolean;
}): { delta: Money.Minor4; snapshot: ModifierSnapshot[] } {
  const byId = new Map<string, { group: OfferedGroup; modifier: OfferedGroup["modifiers"][number] }>();
  for (const group of input.offered) for (const modifier of group.modifiers) byId.set(modifier.id, { group, modifier });

  const seen = new Set<string>();
  const perGroup = new Map<string, number>();
  const snapshot: ModifierSnapshot[] = [];
  let delta = 0n;

  for (const choice of input.chosen) {
    const found = byId.get(choice.modifierId);
    if (!found) {
      throw new AppError(ERROR_CODES.MODIFIER_SELECTION_INVALID, `${input.productName} doesn't offer one of the chosen options.`, {
        modifierId: choice.modifierId,
      });
    }
    if (seen.has(choice.modifierId)) {
      throw new AppError(ERROR_CODES.MODIFIER_SELECTION_INVALID, `${found.modifier.name} is chosen twice on ${input.productName}.`);
    }
    seen.add(choice.modifierId);

    const count = (perGroup.get(found.group.groupId) ?? 0) + 1;
    perGroup.set(found.group.groupId, count);
    if (count > found.group.maxSelect) {
      throw new AppError(
        ERROR_CODES.MODIFIER_SELECTION_INVALID,
        `${input.productName}: choose at most ${found.group.maxSelect} from ${found.group.groupName}.`,
      );
    }

    const current = Money.toMinor(found.modifier.priceDelta);
    const charged = choice.priceDelta !== undefined ? Money.toMinor(choice.priceDelta) : current;
    if (charged < 0n) {
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, `${found.modifier.name} can't have a negative price.`);
    }
    if (charged < current && !input.mayUndercut) {
      throw new AppError(
        ERROR_CODES.INSUFFICIENT_PERMISSIONS,
        `${found.modifier.name} is priced at ${Money.toDecimalString(current, 2)}. Charging less needs a manager's approval.`,
        { modifierId: found.modifier.id, requested: Money.toDecimalString(charged, 4) },
      );
    }

    delta += charged;
    snapshot.push({
      modifierId: found.modifier.id,
      groupId: found.group.groupId,
      groupName: found.group.groupName,
      name: found.modifier.name,
      priceDelta: Money.toDecimalString(charged, 4),
    });
  }

  return { delta, snapshot };
}

// -----------------------------------------------------------------------------
// Tips
// -----------------------------------------------------------------------------

export interface TenderAllocation {
  /** What this tender pays towards the bill. */
  applied: Money.Minor4;
  /** What it pays towards the tip, on top. */
  tip: Money.Minor4;
}

/**
 * Spread the tenders over the bill first, then the tip, in the order they
 * were given.
 *
 * Only cash can be over-tendered (the excess is change from the drawer); a
 * card that pays more than the bill and the tip is an overcharge, not change.
 * A tip must be paid in full: it can't go on a customer's account.
 */
export function allocateTenders(input: {
  owed: Money.Minor4;
  tip: Money.Minor4;
  tenders: { method: string; amount: Money.Minor4 }[];
}): { allocations: TenderAllocation[]; change: Money.Minor4 } {
  let owed = input.owed;
  let tipLeft = input.tip;
  let change = 0n;

  const allocations = input.tenders.map((tender) => {
    const applied = Money.min(tender.amount, Money.max(owed, 0n));
    owed -= applied;
    let rest = tender.amount - applied;
    const tip = Money.min(rest, tipLeft);
    tipLeft -= tip;
    rest -= tip;
    if (rest > 0n) {
      if (tender.method !== "cash") {
        throw new AppError(
          ERROR_CODES.VALIDATION_FAILED,
          `A ${tender.method} payment cannot exceed the amount due. Change can only be given in cash.`,
        );
      }
      change += rest;
    }
    return { applied, tip };
  });

  if (tipLeft > 0n) {
    throw new AppError(
      ERROR_CODES.VALIDATION_FAILED,
      input.tip > 0n && owed > 0n
        ? "A tip can only be added to a bill that is paid in full."
        : `The payments don't cover the ${Money.toDecimalString(input.tip, 2)} tip.`,
    );
  }
  return { allocations, change };
}
