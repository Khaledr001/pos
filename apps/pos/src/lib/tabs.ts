import type { OrderType } from "@devsfleet/shared-types";
import { Money, calculateDocument, type DocumentTotals } from "@devsfleet/shared-utils";
import { cartDocumentInput, type CartLine } from "../store/cart.js";
import { pricingOf } from "../store/terminal-config.js";
import { hasBridge, type PosModifierChoice, type PosProduct, type PosTerminalConfig } from "./pos-data.js";

/**
 * Restaurant open bills, as the renderer sees them. They live in the till's
 * own database (electron/db/tabs.ts) and sync with every other till at the
 * branch, so they exist only in the Electron build: a browser stand-in has
 * no tables to share.
 */

export type PosTabStatus = "open" | "billed" | "closed" | "voided";

export interface PosTabItem {
  localId: string;
  tabLocalId: string;
  variantId: string;
  productName: string;
  variantName: string | null;
  sku: string | null;
  quantity: string;
  /** The dish's own price; its options carry theirs. */
  unitPrice: string;
  taxPercent: string | null;
  modifiers: PosModifierChoice[];
  kitchenNote: string | null;
  seat: number | null;
  course: number | null;
  addedBy: string | null;
  addedAt: string;
  sentAt: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  compedAt: string | null;
  compReason: string | null;
  settled: boolean;
}

export interface PosTab {
  localId: string;
  tableId: string | null;
  tableLabel: string | null;
  orderType: OrderType;
  covers: number | null;
  label: string | null;
  customerId: string | null;
  waiterId: string | null;
  waiterName: string | null;
  status: PosTabStatus;
  openedAt: string;
  billedAt: string | null;
  closedAt: string | null;
  mergedIntoLocalId: string | null;
  items: PosTabItem[];
}

export interface PosDiningTable {
  id: string;
  areaId: string | null;
  label: string;
  seats: number;
  shape: "square" | "round" | "rect" | string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PosFloor {
  areas: Array<{ id: string; name: string; sortOrder: number }>;
  tables: PosDiningTable[];
  tabs: PosTab[];
}

export type PosTabChange =
  | { kind: "transfer"; tableId: string | null }
  | { kind: "covers"; covers: number }
  | { kind: "label"; label: string | null }
  | { kind: "billed" }
  | { kind: "merge"; intoTabLocalId: string }
  | { kind: "void"; reason: string };

export type PosTabItemChange =
  | { kind: "void"; reason: string; wasMade?: boolean; grant?: string }
  | { kind: "comp"; reason: string; grant?: string }
  | { kind: "move"; toTabLocalId: string };

export interface PosTabItemInput {
  variantId: string;
  productName: string;
  variantName?: string | null;
  sku?: string | null;
  quantity: string;
  unitPrice: string;
  taxPercent?: string | null;
  modifiers?: PosModifierChoice[];
  kitchenNote?: string | null;
  seat?: number | null;
  course?: number | null;
}

export interface PosPreBill {
  title: string;
  covers: number | null;
  waiterName: string | null;
  openedAt: string;
  lines: Array<{ name: string; quantity: string; total: string; modifiers: string[]; comped: boolean; seat: number | null }>;
  subtotal: string;
  discountAmount: string;
  serviceCharge: { label: string; amount: string } | null;
  taxAmount: string;
  total: string;
  partLabel?: string | null;
}

export const tablesAvailable = hasBridge;

/** Every call writes on this till first and syncs after; none waits on the network. */
export const tabsApi = {
  floor: () => window.devsfleet.tabs.floor() as Promise<PosFloor>,
  get: (localId: string) => window.devsfleet.tabs.get(localId) as Promise<PosTab | null>,
  open: (input: { tableId: string | null; orderType: OrderType; covers: number | null; label: string | null; customerId: string | null; userId: string | null }) =>
    window.devsfleet.tabs.open(input) as Promise<PosTab>,
  addItems: (tabLocalId: string, items: PosTabItemInput[], userId: string | null) =>
    window.devsfleet.tabs.addItems(tabLocalId, items, userId) as Promise<PosTab>,
  send: (tabLocalId: string) => window.devsfleet.tabs.send(tabLocalId),
  change: (tabLocalId: string, change: PosTabChange) => window.devsfleet.tabs.change(tabLocalId, change) as Promise<PosTab>,
  changeItem: (itemLocalId: string, change: PosTabItemChange) => window.devsfleet.tabs.changeItem(itemLocalId, change),
  printBill: (bill: PosPreBill) => window.devsfleet.tabs.printBill(bill),
};

/** What a guest owes for, and what the floor counts: not voided, not yet paid. */
export function owedItems(tab: PosTab): PosTabItem[] {
  return tab.items.filter((item) => !item.voidedAt && !item.settled);
}

export function tabTitle(tab: Pick<PosTab, "tableLabel" | "label" | "orderType">): string {
  if (tab.tableLabel) return /^\d/.test(tab.tableLabel) ? `Table ${tab.tableLabel}` : tab.tableLabel;
  if (tab.label) return tab.label;
  return tab.orderType === "delivery" ? "Delivery" : tab.orderType === "takeaway" ? "Takeaway" : "Bill";
}

/** The dish plus its options: what one of it costs. */
export function chargedItemPrice(item: Pick<PosTabItem, "unitPrice" | "modifiers">): string {
  const total = item.modifiers.reduce((sum, m) => Money.add(sum, Money.toMinor(m.priceDelta)), Money.toMinor(item.unitPrice));
  return Money.toDecimalString(total, 4);
}

/**
 * What these items of a bill come to, service charge included, by the same
 * `calculateDocument` and cart rules the payment will use, so the floor, the
 * bill and the sale screen show one figure.
 */
export function tabTotals(tab: Pick<PosTab, "orderType" | "covers">, items: PosTabItem[], config: PosTerminalConfig): DocumentTotals {
  return calculateDocument(
    cartDocumentInput(
      { lines: cartLinesFor(items, config), documentDiscountPercent: "0", orderType: tab.orderType, covers: tab.covers, serviceChargeWaived: false },
      config,
    ),
  );
}

/**
 * Bill items as cart lines, to take payment for them. Built from the bill
 * itself, not looked up in the catalogue: the price is what was ordered, and
 * the server checks it against the menu when the sale arrives.
 */
export function cartLinesFor(items: PosTabItem[], config: PosTerminalConfig): CartLine[] {
  const pricing = pricingOf(config);
  return items.map((item, index) => {
    const product: PosProduct = {
      id: item.variantId,
      productId: "",
      sku: item.sku ?? "",
      barcode: null,
      name: item.productName,
      variantName: item.variantName,
      unitAbbr: "",
      sellingPrice: item.unitPrice,
      minSellingPrice: null,
      taxPercent: item.taxPercent ?? String(pricing.defaultTaxRate),
      stock: "0",
      categoryName: null,
      isStockTracked: false,
    };
    return {
      key: item.localId,
      product,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      discountPercent: item.compedAt ? "100" : "0",
      floorOverridden: false,
      addedAt: Date.now() + index,
      unit: null,
      ...(item.modifiers.length ? { modifiers: item.modifiers } : {}),
      ...(item.kitchenNote ? { kitchenNote: item.kitchenNote } : {}),
      tabItemLocalId: item.localId,
      ...(item.compedAt ? { comped: true } : {}),
    };
  });
}

/** Minutes since the bill was opened, for the floor. */
export function minutesOpen(openedAt: string, now = Date.now()): number {
  const opened = new Date(openedAt).getTime();
  return Number.isNaN(opened) ? 0 : Math.max(0, Math.floor((now - opened) / 60_000));
}
