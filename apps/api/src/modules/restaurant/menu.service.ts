import { and, asc, eq, inArray, isNull, schema, sql, type Transaction } from "@devsfleet/db";
import { resolveTenantSettings } from "@devsfleet/shared-types";
import { AppError, ERROR_CODES, Money } from "@devsfleet/shared-utils";
import { Injectable } from "@nestjs/common";
import { RequestContext } from "../../common/context/request-context.js";
import { TenantDatabase } from "../../database/tenant-database.service.js";
import type { CreateModifierGroupDto, SetProductModifierGroupsDto, UpdateModifierGroupDto } from "./dto.js";
import { restaurantActive } from "./pricing.js";
import { loadOfferedGroups } from "./restaurant-sale.js";

export interface ModifierGroupView {
  id: string;
  name: string;
  minSelect: number;
  maxSelect: number;
  isActive: boolean;
  sortOrder: number;
  /** Dishes that offer this group. */
  productCount: number;
  modifiers: { id: string; name: string; priceDelta: string; isActive: boolean; sortOrder: number }[];
}

/** A group as the selling screens see it: only what can be chosen now. */
export interface ProductOptionGroup {
  id: string;
  name: string;
  minSelect: number;
  maxSelect: number;
  modifiers: { id: string; name: string; priceDelta: string }[];
}

/**
 * The restaurant menu: modifier groups and which dishes offer them.
 *
 * Every method refuses unless the tenant has the module on, so a retail tenant
 * can't build restaurant data it would never see, through the API either.
 */
@Injectable()
export class MenuService {
  constructor(private readonly db: TenantDatabase) {}

  async listGroups(): Promise<ModifierGroupView[]> {
    return this.db.run(async (tx) => {
      await assertActive(tx);
      return groupViews(tx);
    });
  }

  async createGroup(dto: CreateModifierGroupDto): Promise<ModifierGroupView> {
    const tenantId = RequestContext.requireTenantId();
    return this.db.run(async (tx) => {
      await assertActive(tx);
      checkGroupShape(dto.minSelect, dto.maxSelect, dto.modifiers.filter((m) => m.isActive).length);

      const [group] = await tx
        .insert(schema.modifierGroups)
        .values({ tenantId, name: dto.name, minSelect: dto.minSelect, maxSelect: dto.maxSelect, isActive: dto.isActive, sortOrder: dto.sortOrder })
        .returning({ id: schema.modifierGroups.id });
      await tx.insert(schema.modifiers).values(
        dto.modifiers.map((m, i) => ({ tenantId, groupId: group!.id, name: m.name, priceDelta: m.priceDelta, isActive: m.isActive, sortOrder: i })),
      );
      return (await groupViews(tx, group!.id))[0]!;
    });
  }

  /**
   * Edit a group. When `modifiers` is sent it is the whole list: listed ones
   * are kept or added in that order, and any left out are retired, never
   * deleted, so a receipt from last month still names them.
   */
  async updateGroup(id: string, dto: UpdateModifierGroupDto): Promise<ModifierGroupView> {
    const tenantId = RequestContext.requireTenantId();
    return this.db.run(async (tx) => {
      await assertActive(tx);
      const group = await tx.query.modifierGroups.findFirst({ where: (t, { and: a, eq: e, isNull: n }) => a(e(t.id, id), n(t.deletedAt)) });
      if (!group) throw new AppError(ERROR_CODES.NOT_FOUND, "Modifier group not found");

      const existing = await tx
        .select()
        .from(schema.modifiers)
        .where(and(eq(schema.modifiers.groupId, id), isNull(schema.modifiers.deletedAt)));
      const activeCount = dto.modifiers ? dto.modifiers.filter((m) => m.isActive).length : existing.filter((m) => m.isActive).length;
      checkGroupShape(dto.minSelect ?? group.minSelect, dto.maxSelect ?? group.maxSelect, activeCount);

      await tx
        .update(schema.modifierGroups)
        .set({
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.minSelect !== undefined ? { minSelect: dto.minSelect } : {}),
          ...(dto.maxSelect !== undefined ? { maxSelect: dto.maxSelect } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
          ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
        })
        .where(eq(schema.modifierGroups.id, id));

      if (dto.modifiers) {
        const known = new Set(existing.map((m) => m.id));
        for (const [i, m] of dto.modifiers.entries()) {
          if (m.id && !known.has(m.id)) {
            throw new AppError(ERROR_CODES.VALIDATION_FAILED, `${m.name} isn't one of this group's choices.`);
          }
          if (m.id) {
            await tx
              .update(schema.modifiers)
              .set({ name: m.name, priceDelta: m.priceDelta, isActive: m.isActive, sortOrder: i })
              .where(eq(schema.modifiers.id, m.id));
          } else {
            await tx.insert(schema.modifiers).values({ tenantId, groupId: id, name: m.name, priceDelta: m.priceDelta, isActive: m.isActive, sortOrder: i });
          }
        }
        const kept = new Set(dto.modifiers.map((m) => m.id).filter(Boolean));
        const retired = existing.filter((m) => !kept.has(m.id)).map((m) => m.id);
        if (retired.length > 0) {
          await tx.update(schema.modifiers).set({ deletedAt: new Date() }).where(inArray(schema.modifiers.id, retired));
        }
      }
      return (await groupViews(tx, id))[0]!;
    });
  }

  /** Retire a group and take it off every dish. Sales that used it keep their snapshot. */
  async removeGroup(id: string): Promise<void> {
    await this.db.run(async (tx) => {
      await assertActive(tx);
      const now = new Date();
      const [group] = await tx
        .update(schema.modifierGroups)
        .set({ deletedAt: now })
        .where(and(eq(schema.modifierGroups.id, id), isNull(schema.modifierGroups.deletedAt)))
        .returning({ id: schema.modifierGroups.id });
      if (!group) throw new AppError(ERROR_CODES.NOT_FOUND, "Modifier group not found");
      await tx
        .update(schema.productModifierGroups)
        .set({ deletedAt: now })
        .where(and(eq(schema.productModifierGroups.groupId, id), isNull(schema.productModifierGroups.deletedAt)));
    });
  }

  async productGroups(productId: string): Promise<{ groupIds: string[] }> {
    return this.db.run(async (tx) => {
      await assertActive(tx);
      const rows = await tx
        .select({ groupId: schema.productModifierGroups.groupId })
        .from(schema.productModifierGroups)
        .where(and(eq(schema.productModifierGroups.productId, productId), isNull(schema.productModifierGroups.deletedAt)))
        .orderBy(asc(schema.productModifierGroups.sortOrder));
      return { groupIds: rows.map((r) => r.groupId) };
    });
  }

  /**
   * What a dish offers at the counter: its active groups with their active
   * choices, in order. The admin Sales Terminal asks this per dish; a till
   * gets the same data through sync.
   */
  async productOptions(productId: string): Promise<ProductOptionGroup[]> {
    return this.db.run(async (tx) => {
      await assertActive(tx);
      const offered = (await loadOfferedGroups(tx, [productId])).get(productId) ?? [];
      return offered.map((g) => ({
        id: g.groupId,
        name: g.groupName,
        minSelect: g.minSelect,
        maxSelect: g.maxSelect,
        modifiers: g.modifiers.map((m) => ({ id: m.id, name: m.name, priceDelta: Money.toDecimalString(Money.toMinor(m.priceDelta), 2) })),
      }));
    });
  }

  /**
   * Set which groups a dish offers, in order. A group taken off is detached
   * by soft delete (how the tills learn of it); one put back revives its row.
   */
  async setProductGroups(productId: string, dto: SetProductModifierGroupsDto): Promise<{ groupIds: string[] }> {
    const tenantId = RequestContext.requireTenantId();
    return this.db.run(async (tx) => {
      await assertActive(tx);
      const product = await tx.query.products.findFirst({ where: (t, { and: a, eq: e, isNull: n }) => a(e(t.id, productId), n(t.deletedAt)), columns: { id: true } });
      if (!product) throw new AppError(ERROR_CODES.PRODUCT_NOT_FOUND, "Product not found");

      const groupIds = [...new Set(dto.groupIds)];
      if (groupIds.length > 0) {
        const found = await tx
          .select({ id: schema.modifierGroups.id })
          .from(schema.modifierGroups)
          .where(and(inArray(schema.modifierGroups.id, groupIds), isNull(schema.modifierGroups.deletedAt)));
        if (found.length !== groupIds.length) throw new AppError(ERROR_CODES.NOT_FOUND, "One of those modifier groups doesn't exist");
      }

      const now = new Date();
      await tx
        .update(schema.productModifierGroups)
        .set({ deletedAt: now })
        .where(
          and(
            eq(schema.productModifierGroups.productId, productId),
            isNull(schema.productModifierGroups.deletedAt),
            groupIds.length > 0 ? sql`${schema.productModifierGroups.groupId} <> ALL(${sql.raw(`ARRAY['${groupIds.join("','")}']::uuid[]`)})` : undefined,
          ),
        );
      for (const [i, groupId] of groupIds.entries()) {
        await tx
          .insert(schema.productModifierGroups)
          .values({ tenantId, productId, groupId, sortOrder: i })
          .onConflictDoUpdate({
            target: [schema.productModifierGroups.productId, schema.productModifierGroups.groupId],
            set: { sortOrder: i, deletedAt: null },
          });
      }
      return { groupIds };
    });
  }
}

/** Every restaurant screen refuses until the module is on, so a retail tenant can't build restaurant data. */
export async function assertActive(tx: Transaction): Promise<void> {
  const tenant = await tx.query.tenants.findFirst({ columns: { settings: true } });
  if (!restaurantActive(resolveTenantSettings(tenant?.settings), RequestContext.requireUser().planId)) {
    throw new AppError(ERROR_CODES.RESTAURANT_NOT_ENABLED, "This business is set up as a shop. Choose a restaurant business type in Settings first.");
  }
}

/** A group the till can actually satisfy: enough choices for its minimum, and a maximum that allows it. */
function checkGroupShape(minSelect: number, maxSelect: number, activeChoices: number): void {
  if (maxSelect < Math.max(1, minSelect)) {
    throw new AppError(ERROR_CODES.VALIDATION_FAILED, "The most that can be chosen has to be at least the least that must be.");
  }
  if (minSelect > activeChoices) {
    throw new AppError(
      ERROR_CODES.VALIDATION_FAILED,
      `This group requires ${minSelect} choice${minSelect === 1 ? "" : "s"} but offers only ${activeChoices}. The till couldn't add the dish.`,
    );
  }
}

async function groupViews(tx: Transaction, onlyId?: string): Promise<ModifierGroupView[]> {
  const groups = await tx
    .select({
      id: schema.modifierGroups.id,
      name: schema.modifierGroups.name,
      minSelect: schema.modifierGroups.minSelect,
      maxSelect: schema.modifierGroups.maxSelect,
      isActive: schema.modifierGroups.isActive,
      sortOrder: schema.modifierGroups.sortOrder,
      productCount: sql<number>`(
        SELECT count(*)::int FROM ${schema.productModifierGroups}
        WHERE ${schema.productModifierGroups.groupId} = ${schema.modifierGroups.id} AND ${schema.productModifierGroups.deletedAt} IS NULL
      )`,
    })
    .from(schema.modifierGroups)
    .where(and(isNull(schema.modifierGroups.deletedAt), onlyId ? eq(schema.modifierGroups.id, onlyId) : undefined))
    .orderBy(asc(schema.modifierGroups.sortOrder), asc(schema.modifierGroups.name));
  if (groups.length === 0) return [];

  const modifiers = await tx
    .select()
    .from(schema.modifiers)
    .where(and(inArray(schema.modifiers.groupId, groups.map((g) => g.id)), isNull(schema.modifiers.deletedAt)))
    .orderBy(asc(schema.modifiers.sortOrder));

  return groups.map((g) => ({
    ...g,
    modifiers: modifiers
      .filter((m) => m.groupId === g.id)
      .map((m) => ({ id: m.id, name: m.name, priceDelta: Money.toDecimalString(Money.toMinor(m.priceDelta), 2), isActive: m.isActive, sortOrder: m.sortOrder })),
  }));
}
