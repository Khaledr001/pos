import { DEFAULT_TENANT_SETTINGS, type TenantSettings } from "@devsfleet/shared-types";
import { AppError, Money } from "@devsfleet/shared-utils";
import { describe, expect, it } from "vitest";
import {
  allocateTenders,
  expectedServiceChargePercent,
  resolveModifiers,
  restaurantActive,
  serviceChargeTax,
  settleServiceChargePercent,
  type OfferedGroup,
} from "./pricing.js";
import { usesRestaurant } from "./restaurant-sale.js";

const m = Money.toMinor;

function settings(over: Partial<TenantSettings["restaurant"]> = {}, sc: Partial<TenantSettings["restaurant"]["serviceCharge"]> = {}): TenantSettings {
  const base = DEFAULT_TENANT_SETTINGS;
  return {
    ...base,
    restaurant: {
      ...base.restaurant,
      enabled: true,
      ...over,
      serviceCharge: { ...base.restaurant.serviceCharge, percent: 10, ...sc },
    },
  };
}

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (e) {
    return e instanceof AppError ? e.code : "not-an-app-error";
  }
  return undefined;
}

describe("restaurantActive", () => {
  it("needs the setting AND the plan", () => {
    expect(restaurantActive(settings(), "pro")).toBe(true);
    expect(restaurantActive(settings(), "starter")).toBe(false);
    expect(restaurantActive(settings({ enabled: false }), "pro")).toBe(false);
    // An unknown plan id fails closed to free, which has no restaurant.
    expect(restaurantActive(settings(), "mystery")).toBe(false);
  });

  it("is off for every tenant by default", () => {
    expect(DEFAULT_TENANT_SETTINGS.restaurant.enabled).toBe(false);
  });
});

describe("expectedServiceChargePercent", () => {
  it("applies on a qualifying order type", () => {
    expect(expectedServiceChargePercent(settings(), "dine_in", 2)).toBe(10);
    expect(expectedServiceChargePercent(settings(), "takeaway", 2)).toBe(0);
  });

  it("only from the minimum party size, when one is set", () => {
    const s = settings({}, { minCovers: 6 });
    expect(expectedServiceChargePercent(s, "dine_in", 5)).toBe(0);
    expect(expectedServiceChargePercent(s, "dine_in", 6)).toBe(10);
    expect(expectedServiceChargePercent(s, "dine_in", undefined)).toBe(0);
  });

  it("is 0 with the module off, no order type, or a 0% setting", () => {
    expect(expectedServiceChargePercent(settings({ enabled: false }), "dine_in", 2)).toBe(0);
    expect(expectedServiceChargePercent(settings(), null, 2)).toBe(0);
    expect(expectedServiceChargePercent(settings({}, { percent: 0 }), "dine_in", 2)).toBe(0);
  });
});

describe("settleServiceChargePercent", () => {
  it("takes the expected figure when the till sent none", () => {
    expect(settleServiceChargePercent({ applied: undefined, expected: 10, mayWaive: false })).toBe(10);
  });

  it("refuses a lower charge without approval, accepts it with", () => {
    expect(codeOf(() => settleServiceChargePercent({ applied: 0, expected: 10, mayWaive: false }))).toBe("INSUFFICIENT_PERMISSIONS");
    expect(settleServiceChargePercent({ applied: 0, expected: 10, mayWaive: true })).toBe(0);
  });

  it("keeps a higher figure as printed: a till offline when the rate dropped", () => {
    expect(settleServiceChargePercent({ applied: 12.5, expected: 10, mayWaive: false })).toBe(12.5);
  });
});

describe("serviceChargeTax", () => {
  it("is taxed at the standard rate when taxable", () => {
    expect(serviceChargeTax(settings())).toEqual({ taxPercent: "5", taxCategory: "S" });
  });

  it("is out of scope when not taxable, or the business doesn't charge VAT", () => {
    expect(serviceChargeTax(settings({}, { taxable: false }))).toEqual({ taxPercent: "0", taxCategory: "O" });
    const noVat = { ...settings(), tax: { ...DEFAULT_TENANT_SETTINGS.tax, enabled: false } };
    expect(serviceChargeTax(noVat)).toEqual({ taxPercent: "0", taxCategory: "O" });
  });
});

describe("resolveModifiers", () => {
  const offered: OfferedGroup[] = [
    {
      groupId: "g-side",
      groupName: "Side",
      minSelect: 1,
      maxSelect: 1,
      modifiers: [
        { id: "fries", name: "Fries", priceDelta: "0.0000" },
        { id: "salad", name: "Salad", priceDelta: "2.0000" },
      ],
    },
    {
      groupId: "g-extra",
      groupName: "Extras",
      minSelect: 0,
      maxSelect: 2,
      modifiers: [
        { id: "cheese", name: "Extra cheese", priceDelta: "3.0000" },
        { id: "bacon", name: "Bacon", priceDelta: "4.5000" },
        { id: "egg", name: "Egg", priceDelta: "2.5000" },
      ],
    },
  ];
  const resolve = (chosen: { modifierId: string; priceDelta?: string }[], mayUndercut = false) =>
    resolveModifiers({ productName: "Burger", offered, chosen, mayUndercut });

  it("adds the chosen prices and snapshots each choice", () => {
    const r = resolve([{ modifierId: "salad" }, { modifierId: "cheese" }]);
    expect(r.delta).toBe(m("5"));
    expect(r.snapshot.map((s) => [s.groupName, s.name, s.priceDelta])).toEqual([
      ["Side", "Salad", "2.0000"],
      ["Extras", "Extra cheese", "3.0000"],
    ]);
  });

  it("refuses a choice the dish doesn't offer, a repeat, or too many from a group", () => {
    expect(codeOf(() => resolve([{ modifierId: "unknown" }]))).toBe("MODIFIER_SELECTION_INVALID");
    expect(codeOf(() => resolve([{ modifierId: "cheese" }, { modifierId: "cheese" }]))).toBe("MODIFIER_SELECTION_INVALID");
    expect(codeOf(() => resolve([{ modifierId: "fries" }, { modifierId: "salad" }]))).toBe("MODIFIER_SELECTION_INVALID");
    expect(codeOf(() => resolve([{ modifierId: "cheese" }, { modifierId: "bacon" }, { modifierId: "egg" }]))).toBe("MODIFIER_SELECTION_INVALID");
  });

  it("charges what the till printed when it isn't below the current price", () => {
    expect(resolve([{ modifierId: "cheese", priceDelta: "3.5000" }]).delta).toBe(m("3.5"));
  });

  it("needs price:override to charge a modifier below its price", () => {
    expect(codeOf(() => resolve([{ modifierId: "cheese", priceDelta: "1.0000" }]))).toBe("INSUFFICIENT_PERMISSIONS");
    expect(resolve([{ modifierId: "cheese", priceDelta: "1.0000" }], true).delta).toBe(m("1"));
  });

  it("does not enforce a group's minimum: that is the till's rule, not money", () => {
    expect(resolve([]).delta).toBe(0n);
  });
});

describe("allocateTenders", () => {
  const cash = (a: string) => ({ method: "cash", amount: m(a) });
  const card = (a: string) => ({ method: "card", amount: m(a) });

  it("a retail sale (no tip) allocates exactly as before: bill first, cash change, card refused over", () => {
    const r = allocateTenders({ owed: m("57.80"), tip: 0n, tenders: [cash("100")] });
    expect(r.allocations).toEqual([{ applied: m("57.80"), tip: 0n }]);
    expect(r.change).toBe(m("42.20"));
    expect(codeOf(() => allocateTenders({ owed: m("57.80"), tip: 0n, tenders: [card("60")] }))).toBe("VALIDATION_FAILED");
    // Part paid: the rest goes on account, no error here.
    const part = allocateTenders({ owed: m("57.80"), tip: 0n, tenders: [cash("20")] });
    expect(part.allocations[0]).toEqual({ applied: m("20"), tip: 0n });
    expect(part.change).toBe(0n);
  });

  it("a card can carry the tip on top of the bill", () => {
    const r = allocateTenders({ owed: m("100"), tip: m("10"), tenders: [card("110")] });
    expect(r.allocations).toEqual([{ applied: m("100"), tip: m("10") }]);
    expect(r.change).toBe(0n);
  });

  it("split: the bill is covered first, the tip from what's left, cash change last", () => {
    const r = allocateTenders({ owed: m("100"), tip: m("10"), tenders: [card("80"), cash("50")] });
    expect(r.allocations).toEqual([
      { applied: m("80"), tip: 0n },
      { applied: m("20"), tip: m("10") },
    ]);
    expect(r.change).toBe(m("20"));
  });

  it("a card past bill and tip is still an overcharge", () => {
    expect(codeOf(() => allocateTenders({ owed: m("100"), tip: m("10"), tenders: [card("115")] }))).toBe("VALIDATION_FAILED");
  });

  it("refuses a tip that isn't paid, or on a bill not paid in full", () => {
    expect(codeOf(() => allocateTenders({ owed: m("100"), tip: m("10"), tenders: [card("100")] }))).toBe("VALIDATION_FAILED");
    expect(codeOf(() => allocateTenders({ owed: m("100"), tip: m("10"), tenders: [cash("50")] }))).toBe("VALIDATION_FAILED");
  });
});

describe("usesRestaurant", () => {
  it("is false for a retail sale, so the sale runs exactly as before", () => {
    expect(usesRestaurant({ lines: [{ variantId: "v" }, { variantId: "w", modifiers: [] }] })).toBe(false);
  });

  it("is true for anything only a restaurant sends", () => {
    expect(usesRestaurant({ orderType: "takeaway", lines: [] })).toBe(true);
    expect(usesRestaurant({ tipAmount: "0.0000", lines: [] })).toBe(true);
    expect(usesRestaurant({ lines: [{ variantId: "v", kitchenNote: "no onion" }] })).toBe(true);
    expect(usesRestaurant({ lines: [{ variantId: "v", modifiers: [{ modifierId: "x" }] }] })).toBe(true);
  });
});
