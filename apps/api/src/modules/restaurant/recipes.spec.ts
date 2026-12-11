import { describe, expect, it, vi } from "vitest";
import type { StockService } from "../inventory/stock.service.js";
import { componentsPerUnit, KITCHEN_WASTE, lineCostWithRecipe, recordWaste, withWaste, type RecipeRow, type Recipes } from "./recipes.js";

const row = (owner: { variantId?: string; modifierId?: string }, componentVariantId: string, quantity: string, wastePercent = "0"): RecipeRow => ({
  variantId: owner.variantId ?? null,
  modifierId: owner.modifierId ?? null,
  componentVariantId,
  quantity,
  wastePercent,
});

function recipes(rows: RecipeRow[]): Recipes {
  const r: Recipes = { byVariant: new Map(), byModifier: new Map() };
  for (const x of rows) {
    const [map, key] = x.variantId ? [r.byVariant, x.variantId] : [r.byModifier, x.modifierId!];
    map.set(key, [...(map.get(key) ?? []), x]);
  }
  return r;
}

const BURGER = "burger", CHEESE_OPTION = "extra-cheese", MINCE = "mince", BUN = "bun", CHEESE = "cheese";
const book = recipes([
  row({ variantId: BURGER }, MINCE, "0.150", "10"),
  row({ variantId: BURGER }, BUN, "1"),
  row({ variantId: BURGER }, CHEESE, "0.020"),
  row({ modifierId: CHEESE_OPTION }, CHEESE, "0.020"),
]);

describe("what one dish takes from stock", () => {
  it("adds the waste allowance on top of the recipe quantity", () => {
    expect(withWaste({ quantity: "0.150", wastePercent: "10" })).toBe(1650n); // 0.1650 kg
    expect(withWaste({ quantity: "1", wastePercent: "0" })).toBe(10000n);
  });

  it("adds an option's recipe to the dish's, ingredient by ingredient", () => {
    const plain = componentsPerUnit(book, BURGER, []);
    expect(plain?.dishHasRecipe).toBe(true);
    expect(plain?.perUnit.get(CHEESE)).toBe(200n);
    const cheesy = componentsPerUnit(book, BURGER, [CHEESE_OPTION]);
    expect(cheesy?.perUnit.get(CHEESE)).toBe(400n);
    expect(cheesy?.perUnit.get(MINCE)).toBe(1650n);
    expect(cheesy?.perUnit.get(BUN)).toBe(10000n);
  });

  it("is nothing for a dish nobody wrote a recipe for, unless an option has one", () => {
    expect(componentsPerUnit(book, "water", [])).toBeNull();
    const fries = componentsPerUnit(book, "fries", [CHEESE_OPTION]);
    expect(fries?.dishHasRecipe).toBe(false);
    expect([...fries!.perUnit]).toEqual([[CHEESE, 200n]]);
  });
});

describe("what a sold line cost", () => {
  const plan = (cost: bigint | null, dishHasRecipe: boolean) => ({ components: [], dishHasRecipe, cost });

  it("is the recipe for a dish that has one, whatever its own purchase price says", () => {
    expect(lineCostWithRecipe("9.00", plan(41250n, true))).toBe("4.1250");
  });

  it("is the dish's own cost plus its options' ingredients otherwise", () => {
    expect(lineCostWithRecipe("2.00", plan(5000n, false))).toBe("2.5000");
    expect(lineCostWithRecipe(null, plan(5000n, false))).toBeNull();
  });

  it("is unknown when any ingredient's cost is, rather than quietly too low", () => {
    expect(lineCostWithRecipe("2.00", plan(null, true))).toBeNull();
  });
});

/** A thenable, chainable stand-in for a Drizzle query, answering each select in turn. */
function fakeTx(answers: unknown[][]): any {
  let n = 0;
  const chain = (result: unknown): any =>
    new Proxy(function () {}, {
      get(_t, prop) {
        if (prop === "then") return (resolve: (v: unknown) => void) => resolve(result);
        return () => chain(result);
      },
    });
  return { select: () => chain(answers[n++] ?? []) };
}

describe("writing off food", () => {
  const stock = () => ({ deductStock: vi.fn(async () => "tx"), addStock: vi.fn(async () => "tx") });

  it("takes a wasted dish's ingredients, its options' too, as kitchen waste", async () => {
    const s = stock();
    const tx = fakeTx([[{ isStockTracked: false }], [row({ variantId: BURGER }, MINCE, "0.150", "10"), row({ variantId: BURGER }, BUN, "1"), row({ modifierId: CHEESE_OPTION }, CHEESE, "0.020")]]);
    const moved = await recordWaste(s as unknown as StockService, {
      tx, branchId: "b1", variantId: BURGER, modifierIds: [CHEESE_OPTION], quantity: "2", referenceId: "w1", notes: "Dropped",
    });
    expect(moved).toEqual([
      { variantId: MINCE, quantity: "0.3300" },
      { variantId: BUN, quantity: "2.0000" },
      { variantId: CHEESE, quantity: "0.0400" },
    ]);
    expect(s.deductStock).toHaveBeenCalledTimes(3);
    expect(s.deductStock.mock.calls.every(([m]: any[]) => m.referenceType === KITCHEN_WASTE && m.referenceId === "w1" && m.notes === "Dropped")).toBe(true);
  });

  it("records what each ingredient was worth, from the branch average or else the price list", async () => {
    const s = stock();
    const tx = fakeTx([
      [{ isStockTracked: false }],
      [row({ variantId: BURGER }, MINCE, "0.150"), row({ variantId: BURGER }, BUN, "1")],
      [{ variantId: MINCE, averageCost: "42.0000" }],
    ]);
    const fallbackCost = vi.fn(async (ids: string[]) => new Map(ids.map((id) => [id, id === BUN ? "1.2500" : null])));
    await recordWaste(s as unknown as StockService, {
      tx, branchId: "b1", variantId: BURGER, modifierIds: [], quantity: "1", referenceId: "w5", notes: "Burnt", fallbackCost,
    });
    expect(fallbackCost).toHaveBeenCalledWith([BUN]);
    const costs = Object.fromEntries(s.deductStock.mock.calls.map(([m]: any[]) => [m.variantId, m.unitCost]));
    expect(costs).toEqual({ [MINCE]: "42.0000", [BUN]: "1.2500" });
  });

  it("takes the item itself when it has no recipe but its stock is counted", async () => {
    const s = stock();
    const moved = await recordWaste(s as unknown as StockService, {
      tx: fakeTx([[{ isStockTracked: true }], []]), branchId: "b1", variantId: "milk", modifierIds: [], quantity: "1.5", referenceId: "w2", notes: "Sour",
    });
    expect(moved).toEqual([{ variantId: "milk", quantity: "1.5000" }]);
  });

  it("takes nothing for an uncounted dish with no recipe", async () => {
    const s = stock();
    const moved = await recordWaste(s as unknown as StockService, {
      tx: fakeTx([[{ isStockTracked: false }], []]), branchId: "b1", variantId: "salad", modifierIds: [], quantity: "1", referenceId: "w3", notes: "x",
    });
    expect(moved).toEqual([]);
    expect(s.deductStock).not.toHaveBeenCalled();
  });

  it("takes a counted item itself and not a recipe left over from before it was counted", async () => {
    const s = stock();
    const moved = await recordWaste(s as unknown as StockService, {
      tx: fakeTx([[{ isStockTracked: true }], [row({ modifierId: CHEESE_OPTION }, CHEESE, "0.020")]]),
      branchId: "b1", variantId: BURGER, modifierIds: [CHEESE_OPTION], quantity: "1", referenceId: "w4", notes: "x",
    });
    expect(moved).toEqual([{ variantId: BURGER, quantity: "1.0000" }, { variantId: CHEESE, quantity: "0.0200" }]);
  });
});
