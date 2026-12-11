import type { DiningTabStatus, ModifierSnapshot, OrderType, TableShape } from "@devsfleet/shared-types";
import { relations, sql } from "drizzle-orm";
import { check, index, integer, jsonb, pgTable, timestamp, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";
import { activeFlag, money, percent, primaryId, quantity, softDelete, syncable, timestamps } from "./_shared.js";
import { users } from "./auth.js";
import { productVariants, products } from "./catalog.js";
import { customers } from "./partners.js";
import { sales } from "./sales.js";
import { branches, tenantScope } from "./tenants.js";

/**
 * The restaurant module's menu tables.
 *
 * A retail tenant never has a row here; nothing outside the module reads them
 * unless the tenant has switched it on (TenantSettings.restaurant.enabled).
 */

/**
 * A set of choices offered on a dish: "Choose a side" (exactly one) or
 * "Extras" (none to five). Shared between products, so "Extras" is defined
 * once and attached to every burger.
 */
export const modifierGroups = pgTable(
  "modifier_groups",
  {
    id: primaryId(),
    ...tenantScope(),
    name: varchar({ length: 100 }).notNull(),
    /** 0 = optional. 1 or more = the cashier can't add the dish until this many are chosen. */
    minSelect: integer().notNull().default(0),
    /** Most that can be chosen. Always >= minSelect and >= 1. */
    maxSelect: integer().notNull().default(1),
    sortOrder: integer().notNull().default(0),
    ...activeFlag(),
    ...softDelete(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("uq_modifier_groups_name")
      .on(t.tenantId, t.name)
      .where(sql`deleted_at IS NULL`),
  ],
);

/**
 * One choice in a group: "Fries", "Extra cheese +3.00", "No onion".
 *
 * Soft-deleted, never removed: a sale snapshots the modifier's name and price,
 * but its id is still how a report groups "how many extra cheese did we sell".
 */
export const modifiers = pgTable(
  "modifiers",
  {
    id: primaryId(),
    ...tenantScope(),
    groupId: uuid()
      .notNull()
      .references(() => modifierGroups.id, { onDelete: "restrict" }),
    name: varchar({ length: 100 }).notNull(),
    /** Added to the dish's price, tax treated as the dish. 0 for a free choice; never negative. */
    priceDelta: money().notNull().default("0"),
    sortOrder: integer().notNull().default(0),
    ...activeFlag(),
    ...softDelete(),
    ...timestamps(),
  },
  (t) => [index("idx_modifiers_group").on(t.groupId, t.sortOrder)],
);

/**
 * Which groups a dish offers, in the order the till asks them.
 *
 * Detaching soft-deletes the row rather than removing it: a deletion is how a
 * terminal learns the dish stopped offering the group (sync sends tombstones,
 * and a vanished row is indistinguishable from one never sent). Attaching it
 * again revives the same row.
 */
export const productModifierGroups = pgTable(
  "product_modifier_groups",
  {
    id: primaryId(),
    ...tenantScope(),
    productId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    groupId: uuid()
      .notNull()
      .references(() => modifierGroups.id, { onDelete: "restrict" }),
    sortOrder: integer().notNull().default(0),
    ...softDelete(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("uq_product_modifier_groups").on(t.productId, t.groupId),
    index("idx_product_modifier_groups_group").on(t.groupId),
  ],
);

/**
 * What making one of something uses up: a dish (one variant), or an option
 * chosen on it ("Extra cheese" uses 20 g of cheese). Each row is one
 * ingredient, counted in the ingredient's own base unit, so 0.150 of a
 * product stocked by the kilo, or 1 of one stocked by the piece.
 *
 * Configuration, not a document: a sale snapshots what it used
 * (`sale_items.components`), so a recipe is replaced outright when edited and
 * nothing in history moves.
 */
export const recipeComponents = pgTable(
  "recipe_components",
  {
    id: primaryId(),
    ...tenantScope(),
    /** The dish this is part of. Exactly one of variantId and modifierId is set. */
    variantId: uuid().references(() => productVariants.id, { onDelete: "cascade" }),
    /** The option this is part of. */
    modifierId: uuid().references(() => modifiers.id, { onDelete: "cascade" }),
    /** The ingredient: a stock-counted product with no recipe of its own. */
    componentVariantId: uuid()
      .notNull()
      .references(() => productVariants.id, { onDelete: "restrict" }),
    /** Per one dish or option, in the ingredient's base unit. */
    quantity: quantity().notNull(),
    /** Trimmings and spillage, added on top: 10 means 10% more leaves the shelf. */
    wastePercent: percent().notNull().default("0"),
    sortOrder: integer().notNull().default(0),
    ...timestamps(),
  },
  (t) => [
    check("ck_recipe_components_one_owner", sql`(variant_id IS NULL) <> (modifier_id IS NULL)`),
    check("ck_recipe_components_quantity_positive", sql`quantity > 0`),
    uniqueIndex("uq_recipe_components_variant").on(t.variantId, t.componentVariantId).where(sql`variant_id IS NOT NULL`),
    uniqueIndex("uq_recipe_components_modifier").on(t.modifierId, t.componentVariantId).where(sql`modifier_id IS NOT NULL`),
    index("idx_recipe_components_component").on(t.componentVariantId),
  ],
);

export const modifierGroupsRelations = relations(modifierGroups, ({ many }) => ({
  modifiers: many(modifiers),
  products: many(productModifierGroups),
}));

export const modifiersRelations = relations(modifiers, ({ one }) => ({
  group: one(modifierGroups, { fields: [modifiers.groupId], references: [modifierGroups.id] }),
}));

export const productModifierGroupsRelations = relations(productModifierGroups, ({ one }) => ({
  product: one(products, { fields: [productModifierGroups.productId], references: [products.id] }),
  group: one(modifierGroups, { fields: [productModifierGroups.groupId], references: [modifierGroups.id] }),
}));

/**
 * A place in a branch's kitchen that gets its own ticket: the grill, the bar,
 * the cold section. Dishes are routed to it by `code` (on the product, else
 * its category), so "grill" can mean a different printer at each branch.
 *
 * The till prints to `printerAddress` directly over the shop's network, with
 * no server in between, so a kitchen keeps getting orders with the internet
 * down. Soft-deleted so a terminal learns a station was removed.
 */
export const kitchenStations = pgTable(
  "kitchen_stations",
  {
    id: primaryId(),
    ...tenantScope(),
    branchId: uuid()
      .notNull()
      .references(() => branches.id, { onDelete: "restrict" }),
    /** Lowercase, e.g. "grill". What products and categories point at. */
    code: varchar({ length: 30 }).notNull(),
    name: varchar({ length: 60 }).notNull(),
    /**
     * `tcp://192.168.1.50:9100` for a network printer, or a device path for
     * one plugged into the till. NULL until someone sets it up: its tickets
     * then wait in the till's queue, visibly.
     */
    printerAddress: varchar({ length: 200 }),
    /** 58 or 80 (mm). */
    paperWidth: integer().notNull().default(80),
    copies: integer().notNull().default(1),
    sortOrder: integer().notNull().default(0),
    ...activeFlag(),
    ...softDelete(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("uq_kitchen_stations_branch_code")
      .on(t.branchId, t.code)
      .where(sql`deleted_at IS NULL`),
    index("idx_kitchen_stations_branch").on(t.branchId),
  ],
);

export const kitchenStationsRelations = relations(kitchenStations, ({ one }) => ({
  branch: one(branches, { fields: [kitchenStations.branchId], references: [branches.id] }),
}));

// ---------------------------------------------------------------------------
// Floor plan and open bills
// ---------------------------------------------------------------------------

/** A part of the floor: "Main hall", "Terrace". The till shows one at a time. */
export const diningAreas = pgTable(
  "dining_areas",
  {
    id: primaryId(),
    ...tenantScope(),
    branchId: uuid()
      .notNull()
      .references(() => branches.id, { onDelete: "restrict" }),
    name: varchar({ length: 60 }).notNull(),
    sortOrder: integer().notNull().default(0),
    ...activeFlag(),
    ...softDelete(),
    ...timestamps(),
  },
  (t) => [index("idx_dining_areas_branch").on(t.branchId)],
);

/**
 * A table on the floor plan. Position and size are in grid cells, so the
 * plan draws the same on a 13" till and a 24" one.
 */
export const diningTables = pgTable(
  "dining_tables",
  {
    id: primaryId(),
    ...tenantScope(),
    branchId: uuid()
      .notNull()
      .references(() => branches.id, { onDelete: "restrict" }),
    areaId: uuid().references(() => diningAreas.id, { onDelete: "set null" }),
    /** What staff call it: "4", "T12", "Bar 2". Printed on kitchen tickets. */
    label: varchar({ length: 20 }).notNull(),
    seats: integer().notNull().default(4),
    shape: varchar({ length: 10 }).$type<TableShape>().notNull().default("square"),
    x: integer().notNull().default(0),
    y: integer().notNull().default(0),
    w: integer().notNull().default(2),
    h: integer().notNull().default(2),
    ...activeFlag(),
    ...softDelete(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("uq_dining_tables_branch_label")
      .on(t.branchId, t.label)
      .where(sql`deleted_at IS NULL`),
    index("idx_dining_tables_branch").on(t.branchId),
  ],
);

/**
 * An open bill: a table, or a takeaway or delivery order paid at the end.
 *
 * Opened on whichever till took the first order, offline or not, under the
 * `localId` it minted; every till at the branch pulls it. It closes when the
 * sales settling it cover every item still on it.
 */
export const diningTabs = pgTable(
  "dining_tabs",
  {
    id: primaryId(),
    ...tenantScope(),
    branchId: uuid()
      .notNull()
      .references(() => branches.id, { onDelete: "restrict" }),
    tableId: uuid().references(() => diningTables.id, { onDelete: "set null" }),
    /** As the table was called when the bill moved to it (rule 5). */
    tableLabel: varchar({ length: 20 }),
    orderType: varchar({ length: 20 }).$type<OrderType>().notNull(),
    covers: integer(),
    /** For a bill with no table: "Ahmed, takeaway". */
    label: varchar({ length: 60 }),
    customerId: uuid().references(() => customers.id, { onDelete: "set null" }),
    waiterId: uuid().references(() => users.id, { onDelete: "set null" }),
    status: varchar({ length: 10 }).$type<DiningTabStatus>().notNull().default("open"),
    openedAt: timestamp({ withTimezone: true, mode: "date" }).notNull(),
    /** When the last pre-bill was printed; cleared when anything is added after it. */
    billedAt: timestamp({ withTimezone: true, mode: "date" }),
    closedAt: timestamp({ withTimezone: true, mode: "date" }),
    /** Set when this bill was merged into another: anything still sent here goes there. */
    mergedIntoTabId: uuid(),
    voidReason: varchar({ length: 200 }),
    ...syncable(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("uq_dining_tabs_local_id").on(t.localId).where(sql`local_id IS NOT NULL`),
    index("idx_dining_tabs_branch_status").on(t.branchId, t.status),
    index("idx_dining_tabs_updated").on(t.updatedAt),
  ],
);

/**
 * One line ordered on an open bill. Never edited: a different quantity is a
 * void and a new item. That is what lets two tills add to the same table
 * offline and merge without either overwriting the other: each item has its
 * own `localId`, and a void, a comp, a send or a move is an event on it.
 */
export const diningTabItems = pgTable(
  "dining_tab_items",
  {
    id: primaryId(),
    ...tenantScope(),
    tabId: uuid()
      .notNull()
      .references(() => diningTabs.id, { onDelete: "restrict" }),
    variantId: uuid()
      .notNull()
      .references(() => productVariants.id, { onDelete: "restrict" }),
    /** Snapshots, as ordered (rule 5). The sale that settles it is priced on its own. */
    productName: varchar({ length: 300 }).notNull(),
    variantName: varchar({ length: 200 }),
    sku: varchar({ length: 100 }),
    quantity: quantity().notNull(),
    /** The dish's own price as ordered. Its options carry theirs in `modifiers`. */
    unitPrice: money().notNull(),
    taxPercent: percent(),
    modifiers: jsonb().$type<ModifierSnapshot[]>(),
    kitchenNote: varchar({ length: 200 }),
    seat: integer(),
    course: integer(),
    addedBy: uuid().references(() => users.id, { onDelete: "set null" }),
    addedAt: timestamp({ withTimezone: true, mode: "date" }).notNull(),
    /** First sent to the kitchen. A void after this needs a manager. */
    sentAt: timestamp({ withTimezone: true, mode: "date" }),
    voidedAt: timestamp({ withTimezone: true, mode: "date" }),
    voidedBy: uuid().references(() => users.id, { onDelete: "set null" }),
    voidApprovedBy: uuid().references(() => users.id, { onDelete: "set null" }),
    voidReason: varchar({ length: 200 }),
    /** Voided after the kitchen made it: food cost, not just a cancelled line. */
    voidWasMade: integer(),
    compedAt: timestamp({ withTimezone: true, mode: "date" }),
    compedBy: uuid().references(() => users.id, { onDelete: "set null" }),
    compApprovedBy: uuid().references(() => users.id, { onDelete: "set null" }),
    compReason: varchar({ length: 200 }),
    /** The sale that paid for it. Set once; a second sale for it is flagged, never silently merged. */
    settledSaleId: uuid().references(() => sales.id, { onDelete: "set null" }),
    ...syncable(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("uq_dining_tab_items_local_id").on(t.localId).where(sql`local_id IS NOT NULL`),
    index("idx_dining_tab_items_tab").on(t.tabId),
    index("idx_dining_tab_items_updated").on(t.updatedAt),
  ],
);

/**
 * Every change made to a bill or an item, as it was pushed: the idempotency
 * record (a retried push is recognised by `localId` and changes nothing) and
 * the audit trail of who moved, voided or gave away what. Append-only.
 */
export const diningTabEvents = pgTable(
  "dining_tab_events",
  {
    id: primaryId(),
    ...tenantScope(),
    localId: uuid().notNull(),
    tabId: uuid()
      .notNull()
      .references(() => diningTabs.id, { onDelete: "restrict" }),
    itemId: uuid().references(() => diningTabItems.id, { onDelete: "restrict" }),
    kind: varchar({ length: 20 }).notNull(),
    payload: jsonb().$type<Record<string, unknown>>().notNull(),
    userId: uuid().references(() => users.id, { onDelete: "set null" }),
    /** Who approved it, from a manager's signed grant. */
    approvedBy: uuid().references(() => users.id, { onDelete: "set null" }),
    deviceId: uuid(),
    occurredAt: timestamp({ withTimezone: true, mode: "date" }).notNull(),
    createdAt: timestamp({ withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_dining_tab_events_local_id").on(t.localId),
    index("idx_dining_tab_events_tab").on(t.tabId, t.occurredAt),
  ],
);

export const diningAreasRelations = relations(diningAreas, ({ one, many }) => ({
  branch: one(branches, { fields: [diningAreas.branchId], references: [branches.id] }),
  tables: many(diningTables),
}));

export const diningTablesRelations = relations(diningTables, ({ one }) => ({
  branch: one(branches, { fields: [diningTables.branchId], references: [branches.id] }),
  area: one(diningAreas, { fields: [diningTables.areaId], references: [diningAreas.id] }),
}));

export const diningTabsRelations = relations(diningTabs, ({ one, many }) => ({
  table: one(diningTables, { fields: [diningTabs.tableId], references: [diningTables.id] }),
  items: many(diningTabItems),
}));

export const diningTabItemsRelations = relations(diningTabItems, ({ one }) => ({
  tab: one(diningTabs, { fields: [diningTabItems.tabId], references: [diningTabs.id] }),
}));
