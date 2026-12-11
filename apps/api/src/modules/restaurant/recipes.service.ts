import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, ilike, inArray, isNull, schema, sql, type SQL, type Transaction } from "@devsfleet/db";
import { AppError, ERROR_CODES, Money, searchKey } from "@devsfleet/shared-utils";
import { Injectable } from "@nestjs/common";
import { assertBranchInScope, branchFilter } from "../../common/context/branch-scope.js";
import { RequestContext } from "../../common/context/request-context.js";
import { TenantDatabase } from "../../database/tenant-database.service.js";
import { StockService } from "../inventory/stock.service.js";
import { PriceResolverService } from "../pricing/price-resolver.service.js";
import { assertActive } from "./menu.service.js";
import type { ListRecipeItemsDto, ListWasteDto, RecipeOwnerKind, RecordWasteDto, SetRecipeDto } from "./recipes-dto.js";
import { KITCHEN_WASTE, recordWaste, withWaste } from "./recipes.js";

export interface RecipeItemView {
  /** The dish's variant, or the option's modifier id. */
  id: string;
  kind: RecipeOwnerKind;
  name: string;
  /** The option's group, e.g. "Extras". Null for a dish. */
  groupName: string | null;
  sku: string | null;
  componentCount: number;
}

export interface IngredientView {
  variantId: string;
  name: string;
  sku: string;
  unit: string;
  /** What a base unit costs on the price list. Null when nobody has entered it. */
  purchasePrice: string | null;
}

export interface RecipeView {
  kind: RecipeOwnerKind;
  id: string;
  name: string;
  /** What it sells for: the dish's price, or the option's price on top. */
  sellingPrice: string | null;
  components: Array<{
    componentVariantId: string;
    name: string;
    sku: string;
    unit: string;
    quantity: string;
    wastePercent: string;
    /** Per base unit, from the price list. */
    unitCost: string | null;
    /** quantity, plus waste, times unitCost. */
    cost: string | null;
  }>;
  /** The whole recipe at list purchase prices. Null when any ingredient has no price. */
  cost: string | null;
}

export interface WasteView {
  id: string;
  referenceId: string | null;
  branchId: string;
  variantId: string;
  name: string;
  unit: string;
  /** Positive: how much left stock. */
  quantity: string;
  notes: string | null;
  recordedBy: string | null;
  createdAt: Date;
}

/**
 * Every word has to appear somewhere, in any order, so "rt3 burger" finds
 * "[RT3] Burger" the way the POS search does. One substring of the whole
 * phrase would not, because of the bracket between the words.
 */
function eachWord(search: string | undefined, column: Parameters<typeof ilike>[0]): SQL | undefined {
  const words = searchKey(search ?? "").split(" ").filter(Boolean);
  return words.length > 0 ? and(...words.map((w) => ilike(column, `%${w}%`))) : undefined;
}

/** A variant's name the way a menu shows it: "Burger", or "Cola - Large". */
const itemName = sql<string>`CASE WHEN ${schema.productVariants.variantName} = 'Default' THEN ${schema.products.name} ELSE ${schema.products.name} || ' - ' || ${schema.productVariants.variantName} END`;

/**
 * Recipes and kitchen waste, for the admin panel.
 *
 * A dish with a recipe is not counted in stock itself (its ingredients are),
 * and an ingredient is a counted product with no recipe of its own. The two
 * rules keep recipes one level deep, so a sale never has to unwind a chain.
 */
@Injectable()
export class RecipesService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly stock: StockService,
    private readonly prices: PriceResolverService,
  ) {}

  /** Menu items a recipe can be written for: dishes (not counted in stock) and options. */
  async items(query: ListRecipeItemsDto): Promise<RecipeItemView[]> {
    return this.db.run(async (tx) => {
      await assertActive(tx);
      const counts = tx
        .select({
          variantId: schema.recipeComponents.variantId,
          modifierId: schema.recipeComponents.modifierId,
          n: sql<number>`count(*)::int`.as("n"),
        })
        .from(schema.recipeComponents)
        .groupBy(schema.recipeComponents.variantId, schema.recipeComponents.modifierId)
        .as("counts");

      const dishes = await tx
        .select({ id: schema.productVariants.id, name: itemName, sku: schema.productVariants.sku, n: counts.n })
        .from(schema.productVariants)
        .innerJoin(schema.products, eq(schema.productVariants.productId, schema.products.id))
        .leftJoin(counts, eq(counts.variantId, schema.productVariants.id))
        .where(
          and(
            eq(schema.products.isStockTracked, false),
            isNull(schema.products.deletedAt),
            eq(schema.productVariants.isActive, true),
            eq(schema.products.isActive, true),
            eachWord(query.search, schema.productVariants.searchKey),
          ),
        )
        .orderBy(asc(schema.products.name))
        .limit(300);

      const options = await tx
        .select({ id: schema.modifiers.id, name: schema.modifiers.name, groupName: schema.modifierGroups.name, n: counts.n })
        .from(schema.modifiers)
        .innerJoin(schema.modifierGroups, eq(schema.modifiers.groupId, schema.modifierGroups.id))
        .leftJoin(counts, eq(counts.modifierId, schema.modifiers.id))
        .where(
          and(
            isNull(schema.modifiers.deletedAt),
            isNull(schema.modifierGroups.deletedAt),
            eachWord(query.search, sql`${schema.modifierGroups.name} || ' ' || ${schema.modifiers.name}`),
          ),
        )
        .orderBy(asc(schema.modifierGroups.name), asc(schema.modifiers.sortOrder))
        .limit(300);

      return [
        ...dishes.map((d) => ({ id: d.id, kind: "dish" as const, name: d.name, groupName: null, sku: d.sku, componentCount: d.n ?? 0 })),
        ...options.map((o) => ({ id: o.id, kind: "option" as const, name: o.name, groupName: o.groupName, sku: null, componentCount: o.n ?? 0 })),
      ];
    });
  }

  /** Products an ingredient can be: counted in stock, so there is something to take it from. */
  async ingredients(query: ListRecipeItemsDto): Promise<IngredientView[]> {
    return this.db.run(async (tx) => {
      await assertActive(tx);
      const rows = await tx
        .select({ variantId: schema.productVariants.id, name: itemName, sku: schema.productVariants.sku, unit: schema.units.abbreviation })
        .from(schema.productVariants)
        .innerJoin(schema.products, eq(schema.productVariants.productId, schema.products.id))
        .innerJoin(schema.units, eq(schema.products.unitId, schema.units.id))
        .where(
          and(
            eq(schema.products.isStockTracked, true),
            isNull(schema.products.deletedAt),
            eq(schema.productVariants.isActive, true),
            eq(schema.products.isActive, true),
            eachWord(query.search, schema.productVariants.searchKey),
          ),
        )
        .orderBy(asc(schema.products.name))
        .limit(30);
      const costs = await this.listCosts(tx, rows.map((r) => r.variantId));
      return rows.map((r) => ({ ...r, purchasePrice: costs.get(r.variantId) ?? null }));
    });
  }

  async get(kind: RecipeOwnerKind, id: string): Promise<RecipeView> {
    return this.db.run(async (tx) => {
      await assertActive(tx);
      return this.read(tx, kind, id);
    });
  }

  /** Replace a recipe outright. An empty list removes it. */
  async set(kind: RecipeOwnerKind, id: string, dto: SetRecipeDto): Promise<RecipeView> {
    const tenantId = RequestContext.requireTenantId();
    return this.db.run(async (tx) => {
      await assertActive(tx);
      const owner = await this.owner(tx, kind, id);
      if (kind === "dish" && owner.isStockTracked && dto.components.length > 0) {
        throw new AppError(
          ERROR_CODES.VALIDATION_FAILED,
          `${owner.name} is counted in stock itself. A dish with a recipe isn't: its ingredients are. Turn off stock counting for it first.`,
        );
      }

      const ids = dto.components.map((c) => c.componentVariantId);
      if (kind === "dish" && ids.includes(id)) {
        throw new AppError(ERROR_CODES.VALIDATION_FAILED, `${owner.name} can't be an ingredient of itself.`);
      }
      if (ids.length > 0) {
        const found = await tx
          .select({ id: schema.productVariants.id, name: itemName, isStockTracked: schema.products.isStockTracked })
          .from(schema.productVariants)
          .innerJoin(schema.products, eq(schema.productVariants.productId, schema.products.id))
          .where(and(inArray(schema.productVariants.id, ids), isNull(schema.products.deletedAt)));
        const byId = new Map(found.map((f) => [f.id, f]));
        for (const componentId of ids) {
          const ingredient = byId.get(componentId);
          if (!ingredient) throw new AppError(ERROR_CODES.PRODUCT_NOT_FOUND, "One of the ingredients no longer exists.");
          if (!ingredient.isStockTracked) {
            throw new AppError(
              ERROR_CODES.VALIDATION_FAILED,
              `${ingredient.name} isn't counted in stock, so there's nothing to take it from. Choose a stocked product.`,
            );
          }
        }
      }

      const ownerColumn = kind === "dish" ? schema.recipeComponents.variantId : schema.recipeComponents.modifierId;
      await tx.delete(schema.recipeComponents).where(eq(ownerColumn, id));
      if (dto.components.length > 0) {
        await tx.insert(schema.recipeComponents).values(
          dto.components.map((c, index) => ({
            tenantId,
            ...(kind === "dish" ? { variantId: id } : { modifierId: id }),
            componentVariantId: c.componentVariantId,
            quantity: c.quantity,
            wastePercent: c.wastePercent,
            sortOrder: index,
          })),
        );
      }
      return this.read(tx, kind, id);
    });
  }

  /** Throw something away: a dish's ingredients, or an ingredient itself. */
  async recordWaste(dto: RecordWasteDto): Promise<{ referenceId: string; moved: Array<{ variantId: string; name: string; quantity: string }> }> {
    assertBranchInScope(dto.branchId);
    const user = RequestContext.requireUser();
    return this.db.run(async (tx) => {
      await assertActive(tx);
      const branch = await tx.query.branches.findFirst({ where: (b, { eq: e }) => e(b.id, dto.branchId), columns: { id: true } });
      if (!branch) throw new AppError(ERROR_CODES.NOT_FOUND, "That branch doesn't exist.");
      const [item] = await tx
        .select({ name: itemName })
        .from(schema.productVariants)
        .innerJoin(schema.products, eq(schema.productVariants.productId, schema.products.id))
        .where(and(eq(schema.productVariants.id, dto.variantId), isNull(schema.products.deletedAt)));
      if (!item) throw new AppError(ERROR_CODES.PRODUCT_NOT_FOUND, "That item doesn't exist.");

      const referenceId = randomUUID();
      const moved = await recordWaste(this.stock, {
        tx,
        branchId: dto.branchId,
        variantId: dto.variantId,
        modifierIds: dto.modifierIds,
        quantity: dto.quantity,
        referenceId,
        notes: dto.reason,
        ...(user.deviceId ? { deviceId: user.deviceId } : {}),
        fallbackCost: (ids) => this.listCosts(tx, ids),
      });
      if (moved.length === 0) {
        throw new AppError(
          ERROR_CODES.VALIDATION_FAILED,
          `Nothing to write off: ${item.name} has no recipe, and its own stock isn't counted.`,
        );
      }
      const names = await this.names(tx, moved.map((m) => m.variantId));
      return { referenceId, moved: moved.map((m) => ({ ...m, name: names.get(m.variantId) ?? "" })) };
    });
  }

  /** What can be written off: dishes with a recipe, and stocked ingredients. */
  async wasteItems(query: ListRecipeItemsDto): Promise<Array<{ variantId: string; name: string; kind: "dish" | "ingredient"; sku: string | null; unit: string | null; componentCount: number }>> {
    const [menu, stocked] = await Promise.all([this.items(query), this.ingredients(query)]);
    return [
      ...menu
        .filter((i) => i.kind === "dish" && i.componentCount > 0)
        .map((i) => ({ variantId: i.id, name: i.name, kind: "dish" as const, sku: i.sku, unit: null, componentCount: i.componentCount })),
      ...stocked.map((i) => ({ variantId: i.variantId, name: i.name, kind: "ingredient" as const, sku: i.sku, unit: i.unit, componentCount: 0 })),
    ];
  }

  async waste(query: ListWasteDto): Promise<WasteView[]> {
    return this.db.run(async (tx) => {
      await assertActive(tx);
      const rows = await tx
        .select({
          id: schema.inventoryTransactions.id,
          referenceId: schema.inventoryTransactions.referenceId,
          branchId: schema.inventoryTransactions.branchId,
          variantId: schema.inventoryTransactions.variantId,
          name: itemName,
          unit: schema.units.abbreviation,
          quantity: schema.inventoryTransactions.quantity,
          notes: schema.inventoryTransactions.notes,
          recordedBy: schema.users.name,
          createdAt: schema.inventoryTransactions.createdAt,
        })
        .from(schema.inventoryTransactions)
        .innerJoin(schema.productVariants, eq(schema.inventoryTransactions.variantId, schema.productVariants.id))
        .innerJoin(schema.products, eq(schema.productVariants.productId, schema.products.id))
        .innerJoin(schema.units, eq(schema.products.unitId, schema.units.id))
        .leftJoin(schema.users, eq(schema.inventoryTransactions.createdBy, schema.users.id))
        .where(and(eq(schema.inventoryTransactions.referenceType, KITCHEN_WASTE), branchFilter(schema.inventoryTransactions.branchId, query.branchId)))
        .orderBy(desc(schema.inventoryTransactions.createdAt))
        .limit(query.limit);
      return rows.map((r) => ({ ...r, quantity: Money.toDecimalString(Money.abs(Money.toMinor(r.quantity)), 4) }));
    });
  }

  private async read(tx: Transaction, kind: RecipeOwnerKind, id: string): Promise<RecipeView> {
    const owner = await this.owner(tx, kind, id);
    const ownerColumn = kind === "dish" ? schema.recipeComponents.variantId : schema.recipeComponents.modifierId;
    const rows = await tx
      .select({
        componentVariantId: schema.recipeComponents.componentVariantId,
        name: itemName,
        sku: schema.productVariants.sku,
        unit: schema.units.abbreviation,
        quantity: schema.recipeComponents.quantity,
        wastePercent: schema.recipeComponents.wastePercent,
      })
      .from(schema.recipeComponents)
      .innerJoin(schema.productVariants, eq(schema.recipeComponents.componentVariantId, schema.productVariants.id))
      .innerJoin(schema.products, eq(schema.productVariants.productId, schema.products.id))
      .innerJoin(schema.units, eq(schema.products.unitId, schema.units.id))
      .where(eq(ownerColumn, id))
      .orderBy(asc(schema.recipeComponents.sortOrder));

    const costs = await this.listCosts(tx, rows.map((r) => r.componentVariantId));
    let total: Money.Minor4 | null = 0n;
    const components = rows.map((r) => {
      const unitCost = costs.get(r.componentVariantId) ?? null;
      const cost = unitCost === null ? null : Money.multiplyByQuantity(Money.toMinor(unitCost), Money.toDecimalString(withWaste(r), 4));
      total = total === null || cost === null ? null : Money.add(total, cost);
      return { ...r, unitCost, cost: cost === null ? null : Money.toDecimalString(cost, 4) };
    });
    return {
      kind,
      id,
      name: owner.name,
      sellingPrice: owner.sellingPrice,
      components,
      cost: total === null ? null : Money.toDecimalString(total, 4),
    };
  }

  private async owner(tx: Transaction, kind: RecipeOwnerKind, id: string): Promise<{ name: string; isStockTracked: boolean; sellingPrice: string | null }> {
    if (kind === "option") {
      const [option] = await tx
        .select({ name: schema.modifiers.name, groupName: schema.modifierGroups.name, priceDelta: schema.modifiers.priceDelta })
        .from(schema.modifiers)
        .innerJoin(schema.modifierGroups, eq(schema.modifiers.groupId, schema.modifierGroups.id))
        .where(and(eq(schema.modifiers.id, id), isNull(schema.modifiers.deletedAt)));
      if (!option) throw new AppError(ERROR_CODES.NOT_FOUND, "That option doesn't exist.");
      return { name: `${option.groupName}: ${option.name}`, isStockTracked: false, sellingPrice: option.priceDelta };
    }
    const [dish] = await tx
      .select({ name: itemName, isStockTracked: schema.products.isStockTracked })
      .from(schema.productVariants)
      .innerJoin(schema.products, eq(schema.productVariants.productId, schema.products.id))
      .where(and(eq(schema.productVariants.id, id), isNull(schema.products.deletedAt)));
    if (!dish) throw new AppError(ERROR_CODES.PRODUCT_NOT_FOUND, "That dish doesn't exist.");
    const [price] = await this.prices.resolveMany(tx, { variantIds: [id] });
    return { ...dish, sellingPrice: price?.unitPrice ?? null };
  }

  /** Purchase price per base unit, from the price list. */
  private async listCosts(tx: Transaction, variantIds: string[]): Promise<Map<string, string | null>> {
    if (variantIds.length === 0) return new Map();
    const listed = await this.prices.resolveMany(tx, { variantIds, includeCost: true });
    return new Map(listed.map((p) => [p.variantId, p.purchasePrice]));
  }

  private async names(tx: Transaction, variantIds: string[]): Promise<Map<string, string>> {
    if (variantIds.length === 0) return new Map();
    const rows = await tx
      .select({ id: schema.productVariants.id, name: itemName })
      .from(schema.productVariants)
      .innerJoin(schema.products, eq(schema.productVariants.productId, schema.products.id))
      .where(inArray(schema.productVariants.id, variantIds));
    return new Map(rows.map((r) => [r.id, r.name]));
  }
}
