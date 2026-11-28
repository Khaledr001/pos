import type { CourierCode, CourierPickup } from "@devsfleet/shared-types";
import { boolean, index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";
import { primaryId, softDelete, timestamps } from "./_shared.js";
import { branches, tenantScope } from "./tenants.js";

/**
 * COURIERS
 *
 * A tenant's connections to delivery companies (Steadfast, Pathao, Aramex…),
 * and the location lists some of them need. The shipments themselves are
 * `web_shipments` (storefront.ts): a courier booking is one kind of shipment,
 * a hand-typed tracking number is another.
 *
 * A tenant may connect several couriers, and the same courier more than once:
 * one account per pickup point, each tied to the branch it collects from.
 */
export const courierAccounts = pgTable(
  "courier_accounts",
  {
    id: primaryId(),
    ...tenantScope(),
    courier: varchar({ length: 20 }).$type<CourierCode>().notNull(),
    /** What staff call it: "Steadfast — Mirpur branch". */
    label: varchar({ length: 100 }).notNull(),
    /** Which of the courier's environments to call. Base URLs are fixed per courier, never typed by a tenant. */
    mode: varchar({ length: 8 }).$type<"sandbox" | "live">().notNull().default("sandbox"),
    /** AES-256-GCM (SecretBox) of the credentials as JSON. Never returned by any endpoint. */
    credentialsEnc: text(),
    /** SecretBox of the secret the courier sends back on webhooks (where it has one). */
    webhookSecretEnc: text(),
    /** The unguessable part of the webhook URL this account's courier calls. */
    callbackToken: uuid().notNull().defaultRandom(),
    /** The branch this account collects from; booking defaults to the account matching the order's branch. */
    branchId: uuid().references(() => branches.id, { onDelete: "set null" }),
    isDefault: boolean().notNull().default(false),
    /** Pickup contact and address, as the courier needs it. Couriers keep their own copy (a Pathao "store"). */
    pickup: jsonb().$type<CourierPickup>(),
    /** The courier's own id for the pickup point (Pathao store_id, RedX pickup store). */
    externalStoreId: varchar({ length: 100 }),
    /** Courier-specific booking defaults: Aramex product group/type and services, Pathao item/delivery type. */
    defaults: jsonb().$type<Record<string, string | number | boolean>>().notNull().default({}),
    /** SecretBox of a short-lived access token (Pathao OAuth, RedX JWT) and when it expires. */
    tokenCacheEnc: text(),
    tokenExpiresAt: timestamp({ withTimezone: true, mode: "date" }),
    isActive: boolean().notNull().default(true),
    lastTestAt: timestamp({ withTimezone: true, mode: "date" }),
    lastTestOk: boolean(),
    lastTestMessage: varchar({ length: 300 }),
    ...timestamps(),
    ...softDelete(),
  },
  (t) => [
    uniqueIndex("uq_courier_accounts_callback").on(t.callbackToken),
    index("idx_courier_accounts_tenant").on(t.tenantId, t.courier),
  ],
);

/**
 * A courier's own place lists (Pathao cities → zones → areas, RedX areas,
 * Paperfly districts → thanas), cached so the booking dialog can offer them
 * without asking the courier on every keystroke. Per tenant: simple under RLS,
 * and a few thousand rows per courier is nothing.
 */
export const courierLocations = pgTable(
  "courier_locations",
  {
    id: primaryId(),
    ...tenantScope(),
    courier: varchar({ length: 20 }).$type<CourierCode>().notNull(),
    level: varchar({ length: 10 }).$type<"city" | "zone" | "area" | "district" | "thana">().notNull(),
    externalId: varchar({ length: 50 }).notNull(),
    parentExternalId: varchar({ length: 50 }),
    name: varchar({ length: 200 }).notNull(),
    /** The courier's Bangla (or Arabic) name, when it gives one. */
    nameLocal: varchar({ length: 200 }),
    postcode: varchar({ length: 20 }),
    refreshedAt: timestamp({ withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_courier_locations").on(t.tenantId, t.courier, t.level, t.externalId),
    index("idx_courier_locations_parent").on(t.tenantId, t.courier, t.level, t.parentExternalId),
  ],
);

/**
 * What staff chose for an address before: "DHAKA / mirpur 10" → Pathao
 * city 1, zone 45, area 1203. The next booking to the same place starts from it.
 */
export const courierLocationAliases = pgTable(
  "courier_location_aliases",
  {
    id: primaryId(),
    ...tenantScope(),
    courier: varchar({ length: 20 }).$type<CourierCode>().notNull(),
    /** The shop's own region zone code (division, emirate). */
    zone: varchar({ length: 20 }).notNull(),
    /** The shopper's area text, normalised (lower case, single spaces). */
    areaText: varchar({ length: 200 }).notNull(),
    location: jsonb().$type<Record<string, string>>().notNull(),
    ...timestamps(),
  },
  (t) => [uniqueIndex("uq_courier_location_aliases").on(t.tenantId, t.courier, t.zone, t.areaText)],
);

export type CourierAccount = typeof courierAccounts.$inferSelect;
export type CourierLocation = typeof courierLocations.$inferSelect;
