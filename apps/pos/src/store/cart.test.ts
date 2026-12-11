import { DEFAULT_TENANT_SETTINGS, type RestaurantSettings } from "@devsfleet/shared-types";
import { Money } from "@devsfleet/shared-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PosModifierChoice, PosProduct, PosVariantUnit } from "../lib/pos-data.js";
import { appliedServiceCharge, pickTierPrice, scaledTierPrice, useCart } from "./cart.js";
import { useTerminalConfig } from "./terminal-config.js";

function product(overrides: Partial<PosProduct> = {}): PosProduct {
  return {
    id: "v1",
    productId: "p1",
    sku: "SKU-1",
    barcode: "123",
    name: "Test Product",
    variantName: null,
    unitAbbr: "pcs",
    sellingPrice: "10.00",
    minSellingPrice: null,
    taxPercent: "5",
    stock: "100",
    categoryName: null,
    ...overrides,
  };
}

const TIERED_PRODUCT = product({
  priceTiers: [
    { minQuantity: "1", sellingPrice: "10.00" },
    { minQuantity: "10", sellingPrice: "8.50" },
  ],
});

describe("pickTierPrice", () => {
  it("returns the base sellingPrice when the product has no tiers", () => {
    expect(pickTierPrice(product(), "50")).toBe("10.00");
  });

  it("stays on the base tier below the threshold", () => {
    expect(pickTierPrice(TIERED_PRODUCT, "9")).toBe("10.00");
  });

  it("switches to the higher tier once the threshold is reached", () => {
    expect(pickTierPrice(TIERED_PRODUCT, "10")).toBe("8.50");
    expect(pickTierPrice(TIERED_PRODUCT, "500")).toBe("8.50");
  });
});

describe("scaledTierPrice", () => {
  const BOX: PosVariantUnit = {
    id: "u1",
    unitId: "unit-box",
    unitName: "Box",
    unitAbbr: "box",
    conversionFactor: "20",
    barcode: null,
    priceOverride: null,
  };

  it("scales the tiered base price by the packaging's conversion factor", () => {
    // 20 pieces at the bulk tier price applies once the LINE'S OWN quantity
    // (here, 1 box = 20 pieces) reaches it — but scaledTierPrice is handed
    // the quantity to check, not the base-unit equivalent (Stage 5.2's
    // documented scope: tiers key off the quantity as entered on the line).
    const line = { product: TIERED_PRODUCT, unit: BOX } as never;
    expect(scaledTierPrice(line, "1")).toBe(Number(10 * 20).toFixed(4));
  });

  it("a packaging with a flat priceOverride is never tiered", () => {
    const flatBox: PosVariantUnit = { ...BOX, priceOverride: "150.00" };
    const line = { product: TIERED_PRODUCT, unit: flatBox } as never;
    expect(scaledTierPrice(line, "50")).toBe("150.00");
  });
});

describe("useCart quantity-tier pricing", () => {
  beforeEach(() => {
    useCart.getState().clear();
  });

  it("adds a product at the tier its initial quantity reaches", () => {
    useCart.getState().addProduct(TIERED_PRODUCT, "12");
    const [line] = useCart.getState().lines;
    expect(line?.unitPrice).toBe("8.50");
  });

  it("re-prices onto the next tier as the quantity is edited up", () => {
    useCart.getState().addProduct(TIERED_PRODUCT, "1");
    const key = useCart.getState().lines[0]!.key;

    useCart.getState().setQuantity(key, "10");
    expect(useCart.getState().lines[0]?.unitPrice).toBe("8.50");

    useCart.getState().setQuantity(key, "2");
    expect(useCart.getState().lines[0]?.unitPrice).toBe("10.00");
  });

  it("does not clobber a manually-overridden price when quantity changes", () => {
    useCart.getState().addProduct(TIERED_PRODUCT, "1");
    const key = useCart.getState().lines[0]!.key;

    useCart.getState().setUnitPrice(key, "7.00");
    useCart.getState().setQuantity(key, "10");

    expect(useCart.getState().lines[0]?.unitPrice).toBe("7.00");
  });

  it("merges a re-scanned item still on its own tier, and re-prices the sum", () => {
    useCart.getState().addProduct(TIERED_PRODUCT, "9");
    expect(useCart.getState().lines[0]?.unitPrice).toBe("10.00");

    useCart.getState().addProduct(TIERED_PRODUCT, "1");

    expect(useCart.getState().lines).toHaveLength(1);
    expect(useCart.getState().lines[0]?.quantity).toBe("10");
    expect(useCart.getState().lines[0]?.unitPrice).toBe("8.50");
  });
});

// -----------------------------------------------------------------------------
// Restaurant
// -----------------------------------------------------------------------------

const RESTAURANT: RestaurantSettings = {
  ...DEFAULT_TENANT_SETTINGS.restaurant,
  enabled: true,
  serviceCharge: { percent: 10, orderTypes: ["dine_in"], taxable: true, minCovers: 0 },
};
const PRICING = { taxMode: "exclusive" as const, decimals: 2, defaultTaxRate: 5, taxEnabled: true };
const BURGER = product({ id: "burger", sellingPrice: "30.00", stock: "0", isStockTracked: false });
const CHEESE: PosModifierChoice = { modifierId: "m1", groupId: "g1", groupName: "Extras", name: "Cheese", priceDelta: "4.00" };
const amount = (v: bigint) => Money.toDecimalString(v, 2);

describe("cart — restaurant", () => {
  beforeEach(() => {
    useCart.getState().clear();
    useTerminalConfig.setState({ pricing: PRICING, restaurant: RESTAURANT });
  });
  afterEach(() => {
    useTerminalConfig.setState({ pricing: null, restaurant: null });
  });

  it("prices a retail cart exactly as before while the module is off", () => {
    useTerminalConfig.setState({ pricing: null, restaurant: null });
    useCart.getState().addProduct(product(), "2");
    const totals = useCart.getState().totals();
    expect(amount(totals.total)).toBe("21.00");
    expect(totals.charges).toEqual([]);
  });

  it("prices in the tenant's own tax mode once the server has said so", () => {
    useTerminalConfig.setState({ pricing: { ...PRICING, taxMode: "inclusive" }, restaurant: null });
    useCart.getState().addProduct(product({ sellingPrice: "10.50" }), "1");
    const totals = useCart.getState().totals();
    // VAT comes out of the menu price rather than on top of it.
    expect(amount(totals.total)).toBe("10.50");
    expect(amount(totals.taxAmount)).toBe("0.50");
  });

  it("sells a dish with no stock figure, because it has no shelf", () => {
    useCart.getState().addProduct(BURGER, "3");
    expect(useCart.getState().lines[0]?.quantity).toBe("3");
  });

  it("adds an option's price to the dish and keeps it a line of its own", () => {
    useCart.getState().addProduct(BURGER, "1", { modifiers: [CHEESE] });
    useCart.getState().addProduct(BURGER, "1");
    const { lines } = useCart.getState();
    expect(lines).toHaveLength(2);
    // The line keeps the dish's own price; the option is added when priced.
    expect(lines[0]?.unitPrice).toBe("30.00");
    useCart.getState().setOrderType("takeaway");
    expect(amount(useCart.getState().totals().subtotal)).toBe("64.00");
  });

  it("adds the service charge on a dine-in bill, with its VAT", () => {
    useCart.getState().addProduct(BURGER, "2");
    const totals = useCart.getState().totals();
    expect(amount(totals.subtotal)).toBe("60.00");
    expect(amount(totals.chargeAmount)).toBe("6.00");
    expect(amount(totals.taxAmount)).toBe("3.30");
    expect(amount(totals.total)).toBe("69.30");
  });

  it("charges none on a takeaway, or below the minimum party size", () => {
    useCart.getState().addProduct(BURGER, "1");
    useCart.getState().setOrderType("takeaway");
    expect(useCart.getState().totals().charges).toEqual([]);

    useTerminalConfig.setState({ restaurant: { ...RESTAURANT, serviceCharge: { ...RESTAURANT.serviceCharge, minCovers: 6 } } });
    useCart.getState().setOrderType("dine_in");
    useCart.getState().setCovers(4);
    expect(useCart.getState().totals().charges).toEqual([]);
    useCart.getState().setCovers(6);
    expect(useCart.getState().totals().charges).toHaveLength(1);
  });

  it("drops the charge once waived, and a new order type undoes the waiver", () => {
    useCart.getState().addProduct(BURGER, "1");
    useCart.getState().setServiceChargeWaived(true);
    expect(appliedServiceCharge(useCart.getState(), useTerminalConfig.getState())).toBe(0);
    useCart.getState().setOrderType("dine_in");
    expect(appliedServiceCharge(useCart.getState(), useTerminalConfig.getState())).toBe(10);
  });

  it("keeps the restaurant state through hold and restore", () => {
    useCart.getState().addProduct(BURGER, "1", { modifiers: [CHEESE], kitchenNote: "no onion" });
    useCart.getState().setOrderType("takeaway");
    useCart.getState().setCovers(2);
    const held = useCart.getState().snapshot();
    useCart.getState().clear();
    useCart.getState().restore(held);
    const state = useCart.getState();
    expect(state.orderType).toBe("takeaway");
    expect(state.covers).toBe(2);
    expect(state.lines[0]?.modifiers).toEqual([CHEESE]);
    expect(state.lines[0]?.kitchenNote).toBe("no onion");
  });
});

describe("paying an open bill", () => {
  const item = {
    localId: "item-1",
    tabLocalId: "tab-1",
    variantId: "v-burger",
    productName: "Burger",
    variantName: null,
    sku: "BRG",
    quantity: "2",
    unitPrice: "30.00",
    taxPercent: "5",
    modifiers: [],
    kitchenNote: null,
    seat: 1,
    course: null,
    addedBy: null,
    addedAt: "2026-12-11T12:00:00.000Z",
    sentAt: "2026-12-11T12:01:00.000Z",
    voidedAt: null,
    voidReason: null,
    compedAt: null,
    compReason: null,
    settled: false,
  };

  beforeEach(() => useCart.getState().clear());

  it("holds the bill's items as ordered: quantity and price can't change, a comp stays at 100% off", async () => {
    const { cartLinesFor } = await import("../lib/tabs.js");
    const config = { pricing: null, restaurant: null };
    const lines = cartLinesFor([item, { ...item, localId: "item-2", compedAt: "2026-12-11T12:05:00.000Z", compReason: "Long wait" }], config);
    useCart.getState().loadTab({ localId: "tab-1", title: "Table 4" }, lines, { orderType: "dine_in", covers: 2 });

    const cart = useCart.getState();
    cart.setQuantity("item-1", "5");
    cart.adjustQuantity("item-1", 1);
    cart.setUnitPrice("item-1", "1.00");
    cart.setLineDiscount("item-2", "0");

    const after = useCart.getState();
    expect(after.lines[0]).toMatchObject({ quantity: "2", unitPrice: "30.00", tabItemLocalId: "item-1" });
    expect(after.lines[1]).toMatchObject({ discountPercent: "100", comped: true });
    expect(after.tab).toEqual({ localId: "tab-1", title: "Table 4" });
    expect(Money.toDecimalString(after.totals().subtotal, 2)).toBe("60.00");

    // Taking a line off leaves the item on the bill: it's just not paid now.
    after.removeLine("item-1");
    expect(useCart.getState().lines.map((l) => l.tabItemLocalId)).toEqual(["item-2"]);
  });

  it("forgets the bill when cleared, and a held copy of its lines is a plain sale", async () => {
    const { cartLinesFor } = await import("../lib/tabs.js");
    useCart.getState().loadTab({ localId: "tab-1", title: "Table 4" }, cartLinesFor([item], { pricing: null, restaurant: null }), { orderType: "dine_in", covers: 2 });
    const snapshot = useCart.getState().snapshot();
    useCart.getState().clear();
    expect(useCart.getState().tab).toBeNull();

    useCart.getState().restore(snapshot);
    expect(useCart.getState().tab).toBeNull();
    expect(useCart.getState().lines[0]?.tabItemLocalId).toBeUndefined();
  });
});
