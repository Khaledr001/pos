import {
  SERVICE_CHARGE_CODE,
  expectedServiceChargePercent,
  serviceChargeTax,
  type OrderType,
} from "@devsfleet/shared-types";
import { Money, calculateDocument, type DocumentInput, type DocumentTotals } from "@devsfleet/shared-utils";
import { useMemo } from "react";
import { create } from "zustand";
import type {
  PosCustomer,
  PosModifierChoice,
  PosProduct,
  PosTerminalConfig,
  PosVariantUnit,
} from "../lib/pos-data.js";
import { pricingOf, restaurantOf, useTerminalConfig } from "./terminal-config.js";

/**
 * The cart.
 *
 * Totals are NOT stored. They are derived on every read by `calculateDocument`
 * — the same function the API and the admin panel call.
 *
 * Quantities are clamped against physical available stock at this branch
 * to prevent selling phantom negative inventory at the counter.
 */

export interface CartLine {
  /** Line identity, stable across quantity edits. Not the product id — the same
   *  product can appear twice at different prices. */
  key: string;
  product: PosProduct;
  quantity: string;
  /** Editable: a manager may override, down to the floor price. */
  unitPrice: string;
  discountPercent: string;
  /** Set when a supervisor authorised going below `minSellingPrice`. */
  floorOverridden: boolean;
  /** Drives the entry animation, so a scan is visibly confirmed. */
  addedAt: number;
  /**
   * The packaging this line is sold in — a box, a carton (Stage 3). `null` means the
   * base unit. Snapshotted onto the line (not re-resolved).
   */
  unit: PosVariantUnit | null;
  /**
   * Restaurant: options chosen on the dish. `unitPrice` stays the dish's own
   * price (what the floor and the server check); each option's delta is added
   * on top when the line is priced. Absent on a line held by an older build.
   */
  modifiers?: PosModifierChoice[];
  /** "No onion" — for the kitchen, not the price. */
  kitchenNote?: string;
  /**
   * Restaurant: the item on an open bill this line pays for. It is what was
   * ordered and already cooked, so its quantity, price and options are fixed
   * here; taking the line off just leaves the item on the bill for later.
   */
  tabItemLocalId?: string;
  /** Given away with a manager's approval: settled at 100% off. */
  comped?: boolean;
}

/** Restaurant: the open bill this cart is paying, part or all of. */
export interface CartTab {
  localId: string;
  /** "Table 4", or the bill's name. */
  title: string;
}

/** What a held cart stores. Versioned, so an older build can decline politely. */
export interface CartSnapshot {
  version: 1;
  lines: CartLine[];
  customer: PosCustomer | null;
  documentDiscountPercent: string;
  note: string;
  overrideGrants?: string[];
  orderType?: OrderType | null;
  covers?: number | null;
  serviceChargeWaived?: boolean;
}

/** The restaurant part of a bill. All of it is ignored while the module is off. */
export interface CartRestaurantState {
  /** null = the tenant's default order type. */
  orderType: OrderType | null;
  /** Guests at the table; the service charge can depend on it. */
  covers: number | null;
  /** Set once the cashier (or a manager's grant) removed the service charge. */
  serviceChargeWaived: boolean;
}

interface CartState extends CartRestaurantState {
  lines: CartLine[];
  customer: PosCustomer | null;
  /** Applied across the document and pushed down onto lines before tax. */
  documentDiscountPercent: string;
  note: string;
  overrideGrants: string[];
  /** Set while the cart is paying an open bill. */
  tab: CartTab | null;

  /** Replace the cart with items from an open bill, to take payment for them. */
  loadTab: (tab: CartTab, lines: CartLine[], restaurant: { orderType: OrderType | null; covers: number | null }) => void;
  addProduct: (
    product: PosProduct,
    quantity?: string,
    options?: { modifiers?: PosModifierChoice[]; kitchenNote?: string },
  ) => void;
  setLineModifiers: (key: string, modifiers: PosModifierChoice[], kitchenNote: string) => void;
  setOrderType: (orderType: OrderType) => void;
  setCovers: (covers: number | null) => void;
  setServiceChargeWaived: (waived: boolean) => void;
  setQuantity: (key: string, quantity: string) => void;
  adjustQuantity: (key: string, delta: number) => void;
  setUnitPrice: (key: string, unitPrice: string, overrideFloor?: boolean) => void;
  setLineUnit: (key: string, unit: PosVariantUnit | null) => void;
  addOverrideGrant: (grant: string) => void;
  setLineDiscount: (key: string, percent: string) => void;
  removeLine: (key: string) => void;
  setCustomer: (customer: PosCustomer | null) => void;
  setDocumentDiscount: (percent: string) => void;
  setNote: (note: string) => void;
  clear: () => void;

  snapshot: () => CartSnapshot;
  restore: (snapshot: CartSnapshot) => void;

  totals: () => DocumentTotals;
  lineCount: () => number;
  unitCount: () => string;
  floorViolations: () => CartLine[];
}

/** True unless the catalogue says this has no shelf stock (a service, a dish). */
function tracksStock(product: PosProduct): boolean {
  return product.isStockTracked !== false;
}

function hasOptions(line: CartLine): boolean {
  return Boolean(line.modifiers?.length || line.kitchenNote);
}

/** The dish's price plus its options' — what the customer pays per unit. */
export function chargedUnitPrice(line: Pick<CartLine, "unitPrice" | "modifiers">): string {
  if (!line.modifiers?.length) return line.unitPrice;
  const charged = line.modifiers.reduce(
    (sum, m) => Money.add(sum, Money.toMinor(m.priceDelta)),
    Money.toMinor(line.unitPrice),
  );
  return Money.toDecimalString(charged, 4);
}

/** The order type this bill is, or null when the restaurant module is off. */
export function effectiveOrderType(cart: CartRestaurantState, config: PosTerminalConfig): OrderType | null {
  const restaurant = restaurantOf(config);
  if (!restaurant) return null;
  const chosen = cart.orderType ?? restaurant.defaultOrderType;
  return restaurant.orderTypes.includes(chosen) ? chosen : (restaurant.orderTypes[0] ?? null);
}

/** What the settings say this bill should carry, before any waiver. */
export function expectedServiceCharge(cart: CartRestaurantState, config: PosTerminalConfig): number {
  const restaurant = restaurantOf(config);
  if (!restaurant) return 0;
  return expectedServiceChargePercent(restaurant, effectiveOrderType(cart, config), cart.covers);
}

/** The percentage this bill actually carries. */
export function appliedServiceCharge(cart: CartRestaurantState, config: PosTerminalConfig): number {
  return cart.serviceChargeWaived ? 0 : expectedServiceCharge(cart, config);
}

/**
 * The one place a cart becomes a `calculateDocument` input, so the screen, the
 * held-cart total and the committed sale all price it identically.
 *
 * Retail: the same input as before the restaurant module existed — no
 * options, no charges — priced in the tenant's real tax mode.
 */
export function cartDocumentInput(
  cart: Pick<CartState, "lines" | "documentDiscountPercent"> & CartRestaurantState,
  config: PosTerminalConfig,
): DocumentInput {
  const pricing = pricingOf(config);
  const restaurant = restaurantOf(config);
  const percent = appliedServiceCharge(cart, config);
  return {
    taxMode: pricing.taxMode,
    decimals: pricing.decimals,
    documentDiscountPercent: cart.documentDiscountPercent,
    lines: cart.lines.map((line) => ({
      quantity: line.quantity,
      unitPrice: chargedUnitPrice(line),
      discountPercent: line.discountPercent,
      taxPercent: line.product.taxPercent,
    })),
    ...(restaurant && percent > 0
      ? {
          charges: [
            {
              code: SERVICE_CHARGE_CODE,
              percent: String(percent),
              ...serviceChargeTax(restaurant, { enabled: pricing.taxEnabled, defaultRate: pricing.defaultTaxRate }),
            },
          ],
        }
      : {}),
  };
}

function configNow(): PosTerminalConfig {
  const { pricing, restaurant } = useTerminalConfig.getState();
  return { pricing, restaurant };
}

export function scaledFloor(line: CartLine): Money.Minor4 | null {
  const floor = line.product.minSellingPrice;
  if (!floor) return null;
  return Money.multiplyByQuantity(Money.toMinor(floor), line.unit?.conversionFactor ?? "1");
}

export function scaledListPrice(line: CartLine): Money.Minor4 {
  if (line.unit?.priceOverride) return Money.toMinor(line.unit.priceOverride);
  return Money.multiplyByQuantity(
    Money.toMinor(line.product.sellingPrice),
    line.unit?.conversionFactor ?? "1",
  );
}

function sameAmount(a: string, b: string): boolean {
  return Money.toMinor(a) === Money.toMinor(b);
}

/**
 * `product.stock` is always in the BASE unit. When a line is sold in a
 * packaging (`line.unit` — e.g. Roll, conversionFactor "100"), a quantity
 * typed in THAT unit has to be scaled down from stock before it means
 * anything as a ceiling — otherwise a cashier keying up to the raw stock
 * NUMBER is keying up to that many rolls, not that many metres, and can
 * oversell by a factor of the conversion (250m in stock read as "250" sellable
 * rolls instead of 2.5).
 */
export function maxQuantityInLineUnit(line: CartLine): number {
  const stock = Number(line.product.stock);
  if (!Number.isFinite(stock) || stock <= 0) return 0;
  const factor = line.unit ? Number(line.unit.conversionFactor) : 1;
  if (!Number.isFinite(factor) || factor <= 0) return stock;
  return stock / factor;
}

export function pickTierPrice(product: PosProduct, quantity: string): string {
  const tiers = product.priceTiers;
  if (!tiers || tiers.length === 0) return product.sellingPrice;

  const qty = Number(quantity);
  const applicable = tiers.filter((tier) => Number(tier.minQuantity) <= qty);
  if (applicable.length === 0) return product.sellingPrice;

  return applicable.reduce((best, tier) =>
    Number(tier.minQuantity) > Number(best.minQuantity) ? tier : best,
  ).sellingPrice;
}

export function scaledTierPrice(line: CartLine, quantity: string): string {
  if (line.unit?.priceOverride) return line.unit.priceOverride;
  const base = pickTierPrice(line.product, quantity);
  if (!line.unit) return base;
  return Money.toDecimalString(
    Money.multiplyByQuantity(Money.toMinor(base), line.unit.conversionFactor),
    4,
  );
}

export const useCart = create<CartState>((set, get) => ({
  lines: [],
  customer: null,
  documentDiscountPercent: "0",
  note: "",
  overrideGrants: [],
  orderType: null,
  covers: null,
  serviceChargeWaived: false,
  tab: null,

  loadTab(tab, lines, restaurant) {
    set({
      lines,
      tab,
      customer: null,
      documentDiscountPercent: "0",
      note: "",
      overrideGrants: [],
      orderType: restaurant.orderType,
      covers: restaurant.covers,
      serviceChargeWaived: false,
    });
  },

  addProduct(product, quantity = "1", options = {}) {
    const tracked = tracksStock(product);
    const stock = Number(product.stock);
    if (tracked && (!Number.isFinite(stock) || stock <= 0)) {
      return; // Out of stock: do not add
    }

    const requestedQty = Number(quantity);
    if (!Number.isFinite(requestedQty) || requestedQty <= 0) return;

    const modifiers = options.modifiers ?? [];
    const kitchenNote = options.kitchenNote?.trim() ?? "";
    const withOptions = modifiers.length > 0 || kitchenNote !== "";

    // A dish with options is its own line: "burger, no onion" and a plain
    // burger go to the kitchen as two different things.
    const existing = withOptions
      ? undefined
      : get().lines.find(
          (line) =>
            line.product.id === product.id &&
            !hasOptions(line) &&
            sameAmount(line.unitPrice, pickTierPrice(product, line.quantity)) &&
            line.discountPercent === "0",
        );

    if (existing) {
      const currentQty = Number(existing.quantity);
      // existing.quantity is denominated in existing.unit, not necessarily
      // the base unit `stock` is — see maxQuantityInLineUnit.
      const nextQty = Math.min(maxQuantityInLineUnit(existing), currentQty + requestedQty);
      if (nextQty <= currentQty) return; // Cannot exceed available stock
      get().setQuantity(existing.key, String(Number(nextQty.toFixed(4))));
      return;
    }

    const safeQty = tracked ? Math.min(stock, requestedQty) : requestedQty;
    const qtyStr = String(Number(safeQty.toFixed(4)));

    set((state) => ({
      lines: [
        ...state.lines,
        {
          key: crypto.randomUUID(),
          product,
          quantity: qtyStr,
          unitPrice: pickTierPrice(product, qtyStr),
          discountPercent: "0",
          floorOverridden: false,
          addedAt: Date.now(),
          unit: null,
          ...(modifiers.length ? { modifiers } : {}),
          ...(kitchenNote ? { kitchenNote } : {}),
        },
      ],
    }));
  },

  setLineModifiers(key, modifiers, kitchenNote) {
    const note = kitchenNote.trim();
    set((state) => ({
      lines: state.lines.map((line) =>
        line.key === key && !line.tabItemLocalId ? { ...line, modifiers, kitchenNote: note } : line,
      ),
    }));
  },

  setOrderType(orderType) {
    // A waiver was approved for the bill as it stood; a different order type
    // is a different bill.
    set({ orderType, serviceChargeWaived: false });
  },

  setCovers(covers) {
    set({ covers: covers && covers > 0 ? Math.floor(covers) : null });
  },

  setServiceChargeWaived(waived) {
    set({ serviceChargeWaived: waived });
  },

  setQuantity(key, quantity) {
    const parsed = Number(quantity);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      get().removeLine(key);
      return;
    }

    set((state) => ({
      lines: state.lines.map((line) => {
        if (line.key !== key || line.tabItemLocalId) return line;
        const stock = Number(line.product.stock);
        // Clamp quantity strictly to available remaining stock (converted into
        // line.unit — see maxQuantityInLineUnit) if stock figure is finite
        const safeQty =
          tracksStock(line.product) && Number.isFinite(stock) && stock > 0
            ? Math.min(parsed, maxQuantityInLineUnit(line))
            : parsed;
        const qtyStr = String(Number(safeQty.toFixed(4)));

        const onLadder = sameAmount(line.unitPrice, scaledTierPrice(line, line.quantity));
        const unitPrice = onLadder ? scaledTierPrice(line, qtyStr) : line.unitPrice;
        return { ...line, quantity: qtyStr, unitPrice };
      }),
    }));
  },

  adjustQuantity(key, delta) {
    const line = get().lines.find((l) => l.key === key);
    if (!line || line.tabItemLocalId) return;
    const current = Number(line.quantity);
    const stock = Number(line.product.stock);
    let next = current + delta;
    if (delta > 0 && tracksStock(line.product) && Number.isFinite(stock) && stock > 0) {
      next = Math.min(next, maxQuantityInLineUnit(line));
    }
    if (next <= 0) {
      get().removeLine(key);
      return;
    }
    get().setQuantity(key, String(Number(next.toFixed(4))));
  },

  setUnitPrice(key, unitPrice, overrideFloor = false) {
    set((state) => ({
      lines: state.lines.map((line) =>
        line.key === key && !line.tabItemLocalId
          ? { ...line, unitPrice, floorOverridden: overrideFloor }
          : line,
      ),
    }));
  },

  setLineUnit(key, unit) {
    set((state) => ({
      lines: state.lines.map((line) => {
        if (line.key !== key || line.tabItemLocalId) return line;
        const listedPrice = scaledTierPrice({ ...line, unit }, line.quantity);
        return { ...line, unit, unitPrice: listedPrice, floorOverridden: false };
      }),
    }));
  },

  addOverrideGrant(grant) {
    if (!grant) return;
    set((state) =>
      state.overrideGrants.includes(grant)
        ? state
        : { overrideGrants: [...state.overrideGrants, grant] },
    );
  },

  setLineDiscount(key, percent) {
    set((state) => ({
      lines: state.lines.map((line) =>
        line.key === key && !line.comped ? { ...line, discountPercent: percent } : line,
      ),
    }));
  },

  removeLine(key) {
    set((state) => ({ lines: state.lines.filter((line) => line.key !== key) }));
  },

  setCustomer(customer) {
    set({ customer });
  },

  setDocumentDiscount(percent) {
    set({ documentDiscountPercent: percent });
  },

  setNote(note) {
    set({ note });
  },

  clear() {
    set({
      lines: [],
      customer: null,
      documentDiscountPercent: "0",
      note: "",
      overrideGrants: [],
      orderType: null,
      covers: null,
      serviceChargeWaived: false,
      tab: null,
    });
  },

  snapshot() {
    const { lines, customer, documentDiscountPercent, note, overrideGrants, orderType, covers, serviceChargeWaived } = get();
    return {
      version: 1,
      lines,
      customer,
      documentDiscountPercent,
      note,
      overrideGrants,
      orderType,
      covers,
      serviceChargeWaived,
    };
  },

  restore(snapshot) {
    set({
      // A held cart is a plain sale: whatever bill its lines came from is
      // still open, and paying it goes through the bill.
      lines: snapshot.lines.map(({ tabItemLocalId: _tabItem, comped: _comped, ...line }) => ({
        ...line,
        key: crypto.randomUUID(),
        addedAt: Date.now(),
        unit: line.unit ?? null,
      })),
      tab: null,
      customer: snapshot.customer ?? null,
      documentDiscountPercent: snapshot.documentDiscountPercent ?? "0",
      note: snapshot.note ?? "",
      overrideGrants: snapshot.overrideGrants ?? [],
      orderType: snapshot.orderType ?? null,
      covers: snapshot.covers ?? null,
      serviceChargeWaived: snapshot.serviceChargeWaived ?? false,
    });
  },

  totals() {
    return calculateDocument(cartDocumentInput(get(), configNow()));
  },

  lineCount() {
    return get().lines.length;
  },

  unitCount() {
    const total = get().lines.reduce((sum, line) => sum + Number(line.quantity), 0);
    return String(Number(total.toFixed(4)));
  },

  floorViolations() {
    return get().lines.filter((line) => {
      if (line.floorOverridden) return false;
      const floor = scaledFloor(line);
      if (floor === null) return false;

      const unit = Money.toMinor(line.unitPrice);
      const discount = Money.percentOf(unit, line.discountPercent || "0");
      const effective = unit - discount;

      return effective < floor;
    });
  },
}));

export function useCartTotals(): DocumentTotals {
  const lines = useCart((state) => state.lines);
  const documentDiscountPercent = useCart((state) => state.documentDiscountPercent);
  const orderType = useCart((state) => state.orderType);
  const covers = useCart((state) => state.covers);
  const serviceChargeWaived = useCart((state) => state.serviceChargeWaived);
  const pricing = useTerminalConfig((state) => state.pricing);
  const restaurant = useTerminalConfig((state) => state.restaurant);

  return useMemo(
    () =>
      calculateDocument(
        cartDocumentInput(
          { lines, documentDiscountPercent, orderType, covers, serviceChargeWaived },
          { pricing, restaurant },
        ),
      ),
    [lines, documentDiscountPercent, orderType, covers, serviceChargeWaived, pricing, restaurant],
  );
}

export function useFloorViolations(): CartLine[] {
  const lines = useCart((state) => state.lines);

  return useMemo(
    () =>
      lines.filter((line) => {
        if (line.floorOverridden) return false;
        const floor = scaledFloor(line);
        if (floor === null) return false;

        const unit = Money.toMinor(line.unitPrice);
        const discount = Money.percentOf(unit, line.discountPercent || "0");
        return unit - discount < floor;
      }),
    [lines],
  );
}
