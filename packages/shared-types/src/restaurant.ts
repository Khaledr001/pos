import type { TaxCategory } from "./einvoice.js";
import type { OrderType } from "./enums.js";
import type { RestaurantSettings } from "./settings.js";

/**
 * A modifier as it was when the dish was sold. Stored on the sale line (and,
 * later, on an open bill's item) so a renamed or repriced modifier never
 * rewrites last month's receipt.
 */
export interface ModifierSnapshot {
  modifierId: string;
  groupId: string;
  groupName: string;
  name: string;
  /** Decimal string, added to the dish's unit price. */
  priceDelta: string;
}

/**
 * One ingredient a sold dish used, frozen on the sale line (rule 5): what to
 * put back on a void or a return, and what the dish cost, whatever the recipe
 * says by then.
 */
export interface RecipeComponentSnapshot {
  /** The ingredient's variant. */
  variantId: string;
  /** Base units of the ingredient per ONE unit sold, waste allowance and options included. Decimal string. */
  quantity: string;
  /** The ingredient's average cost at the branch when it was sold, per base unit. Null when unknown. */
  unitCost: string | null;
}

/**
 * True when the business runs as a restaurant only, so the retail-only screens
 * (quotations, serial numbers, brands, trade accounts, parcel couriers) are
 * hidden from its menus. Presentation only: every one of them still works,
 * and its data is kept.
 */
export function restaurantOnly(restaurant: Pick<RestaurantSettings, "enabled" | "retailTools"> | null | undefined): boolean {
  return !!restaurant?.enabled && !restaurant.retailTools;
}

/** A kitchen station's code: what products and categories route by. "grill", "cold-bar". */
export const KITCHEN_STATION_CODE = /^[a-z0-9][a-z0-9_-]{0,29}$/;

/**
 * Where a station's printer is: `tcp://192.168.1.50:9100` on the shop's
 * network (the usual case, port 9100 is the raw ESC/POS port), or a device
 * path for one plugged into the till. Nothing else: the till opens whatever
 * this names, so a path can't climb out of /dev.
 */
export const KITCHEN_PRINTER_ADDRESS = /^(?!.*\.\.)(tcp:\/\/[A-Za-z0-9][A-Za-z0-9.-]{0,252}:\d{1,5}|\/dev\/[A-Za-z0-9_][A-Za-z0-9/_.-]{0,100})$/;

/** What a kitchen ticket is: the order, a correction to it, or a copy. */
export const KITCHEN_TICKET_KINDS = ["order", "void", "reprint"] as const;
export type KitchenTicketKind = (typeof KITCHEN_TICKET_KINDS)[number];

/** The code a service charge travels under in calculateDocument's `charges`. */
export const SERVICE_CHARGE_CODE = "service_charge";

/**
 * The service charge a bill should carry under these settings: the configured
 * percentage on a qualifying order type with enough guests, else 0.
 *
 * The till applies it and the server checks it, so both call this one rule.
 */
export function expectedServiceChargePercent(
  restaurant: RestaurantSettings,
  orderType: OrderType | null | undefined,
  covers: number | null | undefined,
): number {
  const sc = restaurant.serviceCharge;
  if (!restaurant.enabled || sc.percent <= 0 || !orderType) return 0;
  if (!sc.orderTypes.includes(orderType)) return 0;
  if (sc.minCovers > 0 && (covers ?? 0) < sc.minCovers) return 0;
  return sc.percent;
}

/** The VAT a service charge is taxed under: the standard rate when taxable, else out of scope. */
export function serviceChargeTax(
  restaurant: RestaurantSettings,
  tax: { enabled: boolean; defaultRate: number },
): { taxPercent: string; taxCategory: TaxCategory } {
  return restaurant.serviceCharge.taxable && tax.enabled && tax.defaultRate > 0
    ? { taxPercent: String(tax.defaultRate), taxCategory: "S" }
    : { taxPercent: "0", taxCategory: "O" };
}

// ---------------------------------------------------------------------------
// Tables and open bills
// ---------------------------------------------------------------------------

export const TABLE_SHAPES = ["square", "round", "rect"] as const;
export type TableShape = (typeof TABLE_SHAPES)[number];

/**
 * An open bill's state. `billed` means a pre-bill was printed and nothing was
 * added after; `closed` that sales paid for everything on it (or it was merged
 * into another bill); `voided` that it was abandoned with nothing to pay.
 */
export const DINING_TAB_STATUSES = ["open", "billed", "closed", "voided"] as const;
export type DiningTabStatus = (typeof DINING_TAB_STATUSES)[number];

/** A bill a till can still add to and pay. */
export function isTabOpen(status: DiningTabStatus): boolean {
  return status === "open" || status === "billed";
}

/**
 * A change to a whole bill, pushed as its own outbox item so two tills'
 * changes both land, in the order each was made.
 */
export type DiningTabChange =
  /** Move the bill to another table, or off any table (null). */
  | { kind: "transfer"; tableId: string | null }
  | { kind: "covers"; covers: number }
  | { kind: "label"; label: string | null }
  /** A pre-bill was printed. Adding anything afterwards reopens it. */
  | { kind: "billed" }
  /** Everything on this bill moves to another; this one closes. */
  | { kind: "merge"; intoTabLocalId: string }
  /** Abandoned. Only a bill with nothing left to pay. */
  | { kind: "void"; reason: string };

/** A change to one item on a bill. */
export type DiningTabItemChange =
  | { kind: "sent" }
  /**
   * Taken off the bill. Free before the kitchen has it; after, it needs
   * `restaurant:void` (the till's own, or a manager's signed grant).
   * `wasMade`: the kitchen had already cooked it.
   */
  | { kind: "void"; reason: string; wasMade?: boolean; grant?: string }
  /** Given away: stays on the bill at no charge. Needs `restaurant:comp`. */
  | { kind: "comp"; reason: string; grant?: string }
  | { kind: "move"; toTabLocalId: string };
