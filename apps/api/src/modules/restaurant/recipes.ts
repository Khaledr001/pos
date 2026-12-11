import { and, eq, inArray, isNull, or, schema, type Transaction } from "@devsfleet/db";
import type { RecipeComponentSnapshot } from "@devsfleet/shared-types";
import { Money } from "@devsfleet/shared-utils";
import type { StockService } from "../inventory/stock.service.js";

/**
 * Recipes in a sale: what a dish and its options take out of the kitchen's
 * stock, and what that cost.
 *
 * Plain functions the sale service and the bill service call, like the rest of
 * the module's part in selling. A tenant without the restaurant module never
 * reaches them, and a dish without a recipe passes through untouched.
 */

export interface RecipeRow {
  variantId: string | null;
  modifierId: string | null;
  componentVariantId: string;
  quantity: string;
  wastePercent: string;
}

export interface Recipes {
  byVariant: Map<string, RecipeRow[]>;
  byModifier: Map<string, RecipeRow[]>;
}

/**
 * The recipes of these dishes and options. An ingredient whose stock is no
 * longer counted is left out: there is nothing to take it from, and counting it
 * anyway would put a product nobody tracks into the ledger.
 */
export async function loadRecipes(tx: Transaction, input: { variantIds: string[]; modifierIds: string[] }): Promise<Recipes> {
  const recipes: Recipes = { byVariant: new Map(), byModifier: new Map() };
  const variantIds = [...new Set(input.variantIds)];
  const modifierIds = [...new Set(input.modifierIds)];
  if (variantIds.length === 0 && modifierIds.length === 0) return recipes;

  const owners = [
    ...(variantIds.length > 0 ? [inArray(schema.recipeComponents.variantId, variantIds)] : []),
    ...(modifierIds.length > 0 ? [inArray(schema.recipeComponents.modifierId, modifierIds)] : []),
  ];
  const rows = await tx
    .select({
      variantId: schema.recipeComponents.variantId,
      modifierId: schema.recipeComponents.modifierId,
      componentVariantId: schema.recipeComponents.componentVariantId,
      quantity: schema.recipeComponents.quantity,
      wastePercent: schema.recipeComponents.wastePercent,
    })
    .from(schema.recipeComponents)
    .innerJoin(schema.productVariants, eq(schema.recipeComponents.componentVariantId, schema.productVariants.id))
    .innerJoin(schema.products, eq(schema.productVariants.productId, schema.products.id))
    .where(and(or(...owners), eq(schema.products.isStockTracked, true), isNull(schema.products.deletedAt)))
    .orderBy(schema.recipeComponents.sortOrder);

  for (const row of rows) {
    const [map, key] = row.variantId ? [recipes.byVariant, row.variantId] : [recipes.byModifier, row.modifierId!];
    map.set(key, [...(map.get(key) ?? []), row]);
  }
  return recipes;
}

/** One recipe row's quantity with its waste allowance on top. */
export function withWaste(row: Pick<RecipeRow, "quantity" | "wastePercent">): Money.Minor4 {
  const quantity = Money.toMinor(row.quantity);
  return Money.add(quantity, Money.percentOf(quantity, row.wastePercent));
}

/**
 * What one unit of a line takes from stock: the dish's recipe plus each chosen
 * option's, per ingredient, in its base unit. Null when none of them has a
 * recipe, which is every retail line and every dish nobody has costed yet.
 */
export function componentsPerUnit(
  recipes: Recipes,
  variantId: string,
  modifierIds: readonly string[],
): { perUnit: Map<string, Money.Minor4>; dishHasRecipe: boolean } | null {
  const dish = recipes.byVariant.get(variantId) ?? [];
  const rows = [...dish, ...modifierIds.flatMap((id) => recipes.byModifier.get(id) ?? [])];
  if (rows.length === 0) return null;
  const perUnit = new Map<string, Money.Minor4>();
  for (const row of rows) {
    perUnit.set(row.componentVariantId, Money.add(perUnit.get(row.componentVariantId) ?? 0n, withWaste(row)));
  }
  return { perUnit, dishHasRecipe: dish.length > 0 };
}

/**
 * What a base unit of each ingredient costs at this branch: its weighted
 * average there, else the purchase price on the price list (`fallback`), else
 * unknown.
 */
export async function ingredientCosts(
  tx: Transaction,
  branchId: string,
  variantIds: string[],
  fallback: (variantIds: string[]) => Promise<Map<string, string | null>>,
): Promise<Map<string, Money.Minor4 | null>> {
  const costs = new Map<string, Money.Minor4 | null>();
  if (variantIds.length === 0) return costs;
  const averages = await tx
    .select({ variantId: schema.inventory.variantId, averageCost: schema.inventory.averageCost })
    .from(schema.inventory)
    .where(and(eq(schema.inventory.branchId, branchId), inArray(schema.inventory.variantId, variantIds)));
  for (const row of averages) {
    if (row.averageCost !== null && Money.isPositive(Money.toMinor(row.averageCost))) costs.set(row.variantId, Money.toMinor(row.averageCost));
  }
  const missing = variantIds.filter((id) => !costs.has(id));
  if (missing.length > 0) {
    const listed = await fallback(missing);
    for (const id of missing) {
      const price = listed.get(id);
      costs.set(id, price ? Money.toMinor(price) : null);
    }
  }
  return costs;
}

export interface LineKitchenPlan {
  /** Frozen on the sale line. */
  components: RecipeComponentSnapshot[];
  /** True when the dish itself has a recipe, so the recipe IS its cost. */
  dishHasRecipe: boolean;
  /** One unit's ingredients at today's cost. Null when any ingredient's cost is unknown. */
  cost: Money.Minor4 | null;
}

/**
 * The ingredients each line of a sale uses, with their cost, index for index.
 * Null at an index with nothing to deduct.
 */
export async function planKitchenStock(
  tx: Transaction,
  input: {
    branchId: string;
    /**
     * `countedItself`: the dish's own stock is counted, so the dish is what
     * leaves the shelf and its recipe, if one is left over from before stock
     * counting was turned on, must not be deducted as well. Its options'
     * recipes still are.
     */
    lines: Array<{ variantId: string; modifierIds: readonly string[]; countedItself: boolean }>;
    fallbackCost: (variantIds: string[]) => Promise<Map<string, string | null>>;
  },
): Promise<Array<LineKitchenPlan | null>> {
  const recipes = await loadRecipes(tx, {
    variantIds: input.lines.filter((l) => !l.countedItself).map((l) => l.variantId),
    modifierIds: input.lines.flatMap((l) => l.modifierIds),
  });
  const perLine = input.lines.map((l) => componentsPerUnit(recipes, l.variantId, l.modifierIds));
  const ingredients = [...new Set(perLine.flatMap((p) => (p ? [...p.perUnit.keys()] : [])))];
  const costs = await ingredientCosts(tx, input.branchId, ingredients, input.fallbackCost);

  return perLine.map((plan) => {
    if (!plan) return null;
    let cost: Money.Minor4 | null = 0n;
    const components: RecipeComponentSnapshot[] = [];
    for (const [variantId, quantity] of plan.perUnit) {
      const unitCost = costs.get(variantId) ?? null;
      components.push({
        variantId,
        quantity: Money.toDecimalString(quantity, 4),
        unitCost: unitCost === null ? null : Money.toDecimalString(unitCost, 4),
      });
      cost = cost === null || unitCost === null ? null : Money.add(cost, Money.multiplyByQuantity(unitCost, Money.toDecimalString(quantity, 4)));
    }
    return { components, dishHasRecipe: plan.dishHasRecipe, cost };
  });
}

/**
 * The cost a sale line snapshots. A dish with a recipe costs its ingredients;
 * one without keeps its own purchase price, plus what its options' recipes
 * used. Unknown if any part is, rather than a figure that is quietly too low.
 */
export function lineCostWithRecipe(dishCost: string | null, plan: LineKitchenPlan): string | null {
  if (plan.cost === null) return null;
  if (plan.dishHasRecipe) return Money.toDecimalString(plan.cost, 4);
  return dishCost === null ? null : Money.toDecimalString(Money.add(Money.toMinor(dishCost), plan.cost), 4);
}

/**
 * Move a line's ingredients: out when it sells, back in on a void or a
 * restocking return. `soldQuantity` is in the dish's base units; each
 * ingredient moves that many times its per-unit quantity.
 */
export async function moveComponents(
  stock: StockService,
  input: {
    tx: Transaction;
    direction: "out" | "in";
    branchId: string;
    components: readonly RecipeComponentSnapshot[];
    soldQuantity: string;
    referenceType: string;
    referenceId: string;
    /**
     * Writes each ingredient's snapshotted cost on its ledger row. On the way
     * back in it feeds the average; on the way out it only records what the
     * stock was worth, which is how waste is valued later.
     */
    withCost?: boolean;
    notes?: string;
    deviceId?: string;
  },
): Promise<void> {
  for (const component of input.components) {
    const quantity = Money.multiplyByQuantity(Money.toMinor(component.quantity), input.soldQuantity);
    if (!Money.isPositive(quantity)) continue;
    const movement = {
      tx: input.tx,
      variantId: component.variantId,
      branchId: input.branchId,
      quantity: Money.toDecimalString(quantity, 4),
      referenceType: input.referenceType,
      referenceId: input.referenceId,
      ...(input.withCost && component.unitCost ? { unitCost: component.unitCost } : {}),
      ...(input.notes ? { notes: input.notes } : {}),
      ...(input.deviceId ? { deviceId: input.deviceId } : {}),
    };
    if (input.direction === "out") await stock.deductStock(movement);
    else await stock.addStock(movement);
  }
}

/** How waste is written in the ledger: an adjustment, findable by this reference type. */
export const KITCHEN_WASTE = "kitchen_waste";

/**
 * Write off something the kitchen made and nobody ate, or that spoiled: a
 * dish's ingredients when it has a recipe (its options' too), else the item
 * itself when its stock is counted. Returns what left stock; empty when there
 * was nothing to count, which the caller decides how to treat.
 */
export async function recordWaste(
  stock: StockService,
  input: {
    tx: Transaction;
    branchId: string;
    variantId: string;
    modifierIds: readonly string[];
    quantity: string;
    referenceId: string;
    notes: string;
    deviceId?: string;
    /** The price list's cost, for an ingredient the branch has no average for yet. */
    fallbackCost?: (variantIds: string[]) => Promise<Map<string, string | null>>;
  },
): Promise<Array<{ variantId: string; quantity: string }>> {
  const { tx } = input;
  const [item] = await tx
    .select({ isStockTracked: schema.products.isStockTracked })
    .from(schema.productVariants)
    .innerJoin(schema.products, eq(schema.productVariants.productId, schema.products.id))
    .where(eq(schema.productVariants.id, input.variantId));
  // Counted itself: it is the thing wasted, and its recipe (if any) is not used.
  const countedItself = item?.isStockTracked === true;
  const recipes = await loadRecipes(tx, { variantIds: countedItself ? [] : [input.variantId], modifierIds: [...input.modifierIds] });
  const plan = componentsPerUnit(recipes, input.variantId, input.modifierIds);
  const moved: Array<{ variantId: string; quantity: string }> = [];

  const components: RecipeComponentSnapshot[] = plan
    ? [...plan.perUnit].map(([variantId, quantity]) => ({ variantId, quantity: Money.toDecimalString(quantity, 4), unitCost: null }))
    : [];
  if (countedItself) components.unshift({ variantId: input.variantId, quantity: "1", unitCost: null });

  // What it was worth when it was thrown away, kept on the ledger row: valuing
  // last month's waste at today's cost would move it every time a price did.
  const costs = await ingredientCosts(tx, input.branchId, components.map((c) => c.variantId), input.fallbackCost ?? (async () => new Map()));
  for (const c of components) {
    const unitCost = costs.get(c.variantId);
    if (unitCost) c.unitCost = Money.toDecimalString(unitCost, 4);
  }

  await moveComponents(stock, {
    tx,
    direction: "out",
    branchId: input.branchId,
    components,
    soldQuantity: input.quantity,
    referenceType: KITCHEN_WASTE,
    referenceId: input.referenceId,
    withCost: true,
    notes: input.notes,
    ...(input.deviceId ? { deviceId: input.deviceId } : {}),
  });
  for (const c of components) {
    moved.push({ variantId: c.variantId, quantity: Money.toDecimalString(Money.multiplyByQuantity(Money.toMinor(c.quantity), input.quantity), 4) });
  }
  return moved;
}
