import { and, asc, eq, inArray, isNull, schema, sql, type Transaction } from "@devsfleet/db";
import { AppError, ERROR_CODES } from "@devsfleet/shared-utils";
import { Injectable } from "@nestjs/common";
import { assertBranchInScope, branchFilter } from "../../common/context/branch-scope.js";
import { RequestContext } from "../../common/context/request-context.js";
import { TenantDatabase } from "../../database/tenant-database.service.js";
import type {
  CreateKitchenStationDto,
  ListKitchenStationsDto,
  SetKitchenStationDto,
  UpdateKitchenStationDto,
} from "./dto.js";
import { assertActive } from "./menu.service.js";

export interface KitchenStationView {
  id: string;
  branchId: string;
  branchName: string;
  code: string;
  name: string;
  printerAddress: string | null;
  paperWidth: number;
  copies: number;
  sortOrder: number;
  isActive: boolean;
}

export interface KitchenRoutingView {
  /** Every station code in use at any branch: what a category or dish can be sent to. */
  codes: string[];
  categories: {
    id: string;
    name: string;
    path: string;
    depth: number;
    kitchenStation: string | null;
    /** Its own station, else the nearest parent's: where its dishes go. */
    effectiveStation: string | null;
  }[];
}

/**
 * Kitchen stations and which dishes go to each.
 *
 * Routing is by code: a dish carries its own station, or follows its category,
 * or its category's parent. The SERVER resolves that chain and hands each till
 * the answer with the dish (see sync's product pull), so a till never needs
 * the category tree, and a change here re-sends the dishes it affects.
 */
@Injectable()
export class KitchenService {
  constructor(private readonly db: TenantDatabase) {}

  async listStations(query: ListKitchenStationsDto): Promise<KitchenStationView[]> {
    return this.db.run(async (tx) => {
      await assertActive(tx);
      return tx
        .select({ ...stationColumns, branchName: schema.branches.name })
        .from(schema.kitchenStations)
        .innerJoin(schema.branches, eq(schema.branches.id, schema.kitchenStations.branchId))
        .where(and(isNull(schema.kitchenStations.deletedAt), branchFilter(schema.kitchenStations.branchId, query.branchId)))
        .orderBy(asc(schema.branches.name), asc(schema.kitchenStations.sortOrder), asc(schema.kitchenStations.name));
    });
  }

  async createStation(dto: CreateKitchenStationDto): Promise<KitchenStationView> {
    assertBranchInScope(dto.branchId);
    const tenantId = RequestContext.requireTenantId();
    return this.db.run(async (tx) => {
      await assertActive(tx);
      const branch = await tx.query.branches.findFirst({ where: (t, { eq: e }) => e(t.id, dto.branchId), columns: { id: true } });
      if (!branch) throw new AppError(ERROR_CODES.NOT_FOUND, "Branch not found");
      await assertCodeFree(tx, dto.branchId, dto.code);

      const [row] = await tx
        .insert(schema.kitchenStations)
        .values({ tenantId, ...dto })
        .returning({ id: schema.kitchenStations.id });
      return stationView(tx, row!.id);
    });
  }

  async updateStation(id: string, dto: UpdateKitchenStationDto): Promise<KitchenStationView> {
    return this.db.run(async (tx) => {
      await assertActive(tx);
      const existing = await findStation(tx, id);
      assertBranchInScope(existing.branchId);
      await tx.update(schema.kitchenStations).set(dto).where(eq(schema.kitchenStations.id, id));
      return stationView(tx, id);
    });
  }

  /**
   * Soft delete, which is how the tills learn it's gone. Dishes routed to its
   * code are left alone: another branch may use the same code, and at this one
   * the till says plainly that nothing is set up to print them.
   */
  async removeStation(id: string): Promise<void> {
    await this.db.run(async (tx) => {
      await assertActive(tx);
      const existing = await findStation(tx, id);
      assertBranchInScope(existing.branchId);
      await tx.update(schema.kitchenStations).set({ deletedAt: new Date() }).where(eq(schema.kitchenStations.id, id));
    });
  }

  async routing(): Promise<KitchenRoutingView> {
    return this.db.run(async (tx) => {
      await assertActive(tx);
      const codes = await stationCodes(tx);
      const categories = await tx
        .select({
          id: schema.categories.id,
          name: schema.categories.name,
          path: schema.categories.path,
          depth: schema.categories.depth,
          kitchenStation: schema.categories.kitchenStation,
        })
        .from(schema.categories)
        .where(isNull(schema.categories.deletedAt))
        .orderBy(asc(schema.categories.path));

      const byPath = new Map(categories.map((c) => [c.path, c]));
      return {
        codes,
        categories: categories.map((c) => ({ ...c, effectiveStation: effectiveStation(c.path, byPath) })),
      };
    });
  }

  /** Route a category (and the sub-categories that don't name their own) to a station. */
  async setCategoryStation(categoryId: string, dto: SetKitchenStationDto): Promise<KitchenRoutingView> {
    await this.db.run(async (tx) => {
      await assertActive(tx);
      if (dto.kitchenStation) await assertCodeKnown(tx, dto.kitchenStation);
      const [category] = await tx
        .update(schema.categories)
        .set({ kitchenStation: dto.kitchenStation })
        .where(and(eq(schema.categories.id, categoryId), isNull(schema.categories.deletedAt)))
        .returning({ path: schema.categories.path });
      if (!category) throw new AppError(ERROR_CODES.NOT_FOUND, "Category not found");

      // Every dish under it may now print somewhere else: re-send them.
      await touchVariants(
        tx,
        sql`(SELECT p.id FROM products p JOIN categories c ON c.id = p.category_id
            WHERE c.path = ${category.path} OR c.path LIKE ${`${category.path}/%`})`,
      );
    });
    return this.routing();
  }

  async productStation(productId: string): Promise<{ kitchenStation: string | null; codes: string[] }> {
    return this.db.run(async (tx) => {
      await assertActive(tx);
      const product = await tx.query.products.findFirst({
        where: (t, { and: a, eq: e, isNull: n }) => a(e(t.id, productId), n(t.deletedAt)),
        columns: { kitchenStation: true },
      });
      if (!product) throw new AppError(ERROR_CODES.PRODUCT_NOT_FOUND, "Product not found");
      return { kitchenStation: product.kitchenStation, codes: await stationCodes(tx) };
    });
  }

  /** A dish's own station, overriding its category's. Null: follow the category. */
  async setProductStation(productId: string, dto: SetKitchenStationDto): Promise<{ kitchenStation: string | null; codes: string[] }> {
    await this.db.run(async (tx) => {
      await assertActive(tx);
      if (dto.kitchenStation) await assertCodeKnown(tx, dto.kitchenStation);
      const [product] = await tx
        .update(schema.products)
        .set({ kitchenStation: dto.kitchenStation })
        .where(and(eq(schema.products.id, productId), isNull(schema.products.deletedAt)))
        .returning({ id: schema.products.id });
      if (!product) throw new AppError(ERROR_CODES.PRODUCT_NOT_FOUND, "Product not found");
      await tx.update(schema.productVariants).set({ updatedAt: new Date() }).where(eq(schema.productVariants.productId, productId));
    });
    return this.productStation(productId);
  }
}

const stationColumns = {
  id: schema.kitchenStations.id,
  branchId: schema.kitchenStations.branchId,
  code: schema.kitchenStations.code,
  name: schema.kitchenStations.name,
  printerAddress: schema.kitchenStations.printerAddress,
  paperWidth: schema.kitchenStations.paperWidth,
  copies: schema.kitchenStations.copies,
  sortOrder: schema.kitchenStations.sortOrder,
  isActive: schema.kitchenStations.isActive,
};

async function stationView(tx: Transaction, id: string): Promise<KitchenStationView> {
  const [row] = await tx
    .select({ ...stationColumns, branchName: schema.branches.name })
    .from(schema.kitchenStations)
    .innerJoin(schema.branches, eq(schema.branches.id, schema.kitchenStations.branchId))
    .where(eq(schema.kitchenStations.id, id));
  if (!row) throw new AppError(ERROR_CODES.NOT_FOUND, "Kitchen station not found");
  return row;
}

async function findStation(tx: Transaction, id: string) {
  const row = await tx.query.kitchenStations.findFirst({
    where: (t, { and: a, eq: e, isNull: n }) => a(e(t.id, id), n(t.deletedAt)),
    columns: { id: true, branchId: true },
  });
  if (!row) throw new AppError(ERROR_CODES.NOT_FOUND, "Kitchen station not found");
  return row;
}

async function assertCodeFree(tx: Transaction, branchId: string, code: string): Promise<void> {
  const taken = await tx.query.kitchenStations.findFirst({
    where: (t, { and: a, eq: e, isNull: n }) => a(e(t.branchId, branchId), e(t.code, code), n(t.deletedAt)),
    columns: { id: true },
  });
  if (taken) throw new AppError(ERROR_CODES.CONFLICT, `This branch already has a station with the code "${code}".`);
}

async function stationCodes(tx: Transaction): Promise<string[]> {
  const rows = await tx
    .selectDistinct({ code: schema.kitchenStations.code })
    .from(schema.kitchenStations)
    .where(isNull(schema.kitchenStations.deletedAt))
    .orderBy(asc(schema.kitchenStations.code));
  return rows.map((r) => r.code);
}

/** A typo'd code would send dishes to a station no branch has. */
async function assertCodeKnown(tx: Transaction, code: string): Promise<void> {
  if (!(await stationCodes(tx)).includes(code)) {
    throw new AppError(ERROR_CODES.VALIDATION_FAILED, `No branch has a kitchen station "${code}". Set the station up first.`);
  }
}

/** The category's own station, else its nearest ancestor's. Paths are "drinks/hot/coffee". */
export function effectiveStation(
  path: string,
  byPath: ReadonlyMap<string, { kitchenStation: string | null }>,
): string | null {
  const parts = path.split("/");
  for (let i = parts.length; i > 0; i--) {
    const station = byPath.get(parts.slice(0, i).join("/"))?.kitchenStation;
    if (station) return station;
  }
  return null;
}

/**
 * Bump the variants of the products a subquery names (in parentheses: drizzle's
 * `inArray` doesn't add them around SQL) so the next pull re-sends them with
 * their new station. The till syncs variants, not products, and the trigger
 * stamps `updated_at` on any update.
 */
async function touchVariants(tx: Transaction, productIds: ReturnType<typeof sql>): Promise<void> {
  await tx
    .update(schema.productVariants)
    .set({ updatedAt: new Date() })
    .where(inArray(schema.productVariants.productId, productIds));
}
