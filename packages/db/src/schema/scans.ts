import type { ScanCandidate, ScanKind, ScanLineFlag, ScanLineState, ScanPartyDetails, ScanStatus, ScanTaxTreatment } from "@devsfleet/shared-types";
import { relations } from "drizzle-orm";
import { boolean, date, index, integer, jsonb, numeric, pgTable, text, timestamp, unique, uuid, varchar } from "drizzle-orm/pg-core";
import { money, primaryId, quantity, softDelete, timestamps } from "./_shared.js";
import { users } from "./auth.js";
import { productVariants, variantUnits } from "./catalog.js";
import { customers, suppliers } from "./partners.js";
import { branches, tenantScope } from "./tenants.js";

/**
 * SCAN INVOICE
 *
 * A photographed paper invoice. A vision model reads it into lines; a person
 * confirms each one; only then does it become a goods receipt or a sale,
 * through the same services that write those everywhere else.
 */

export const documentScans = pgTable(
  "document_scans",
  {
    id: primaryId(),
    ...tenantScope(),
    branchId: uuid()
      .notNull()
      .references(() => branches.id),
    kind: varchar({ length: 10 }).$type<ScanKind>().notNull(),
    status: varchar({ length: 12 }).$type<ScanStatus>().notNull().default("reading"),
    /**
     * Storage keys of the photos, in page order. Private: they are served only
     * through the API, never by public URL, because an invoice names customers
     * and prices.
     */
    pageKeys: jsonb().$type<string[]>().notNull().default([]),
    /** sha256 of the pages together, to spot the same photo uploaded twice. */
    contentHash: varchar({ length: 64 }),
    /** The model's answer as it came back, kept as evidence of what was read. */
    extracted: jsonb().$type<unknown>(),
    /** What the paper calls the supplier or customer. */
    partyName: varchar({ length: 200 }),
    /** The other party's TRN, phone, email and address off the paper, for adding a new supplier. */
    partyDetails: jsonb().$type<ScanPartyDetails>(),
    supplierId: uuid().references(() => suppliers.id),
    customerId: uuid().references(() => customers.id),
    invoiceNumber: varchar({ length: 100 }),
    invoiceDate: date({ mode: "string" }),
    writtenTotal: money(),
    /** Sales only: paid in cash at the time (true), or owed on account. */
    paid: boolean().notNull().default(true),
    /** How the written prices treat VAT. Read off the paper when it is clear; null until then or until a person says. */
    taxTreatment: varchar({ length: 10 }).$type<ScanTaxTreatment>(),
    model: varchar({ length: 80 }),
    /** The platform's spend estimate for reading it, USD (D19). Not a Money value. */
    costUsd: numeric({ precision: 12, scale: 6, mode: "string" }).notNull().default("0"),
    error: text(),
    resultType: varchar({ length: 10 }).$type<"receipt" | "sale">(),
    resultId: uuid(),
    createdBy: uuid().references(() => users.id, { onDelete: "set null" }),
    committedBy: uuid().references(() => users.id, { onDelete: "set null" }),
    committedAt: timestamp({ withTimezone: true }),
    ...timestamps(),
    ...softDelete(),
  },
  (t) => [
    index("idx_document_scans_list").on(t.tenantId, t.kind, t.createdAt),
    index("idx_document_scans_hash").on(t.tenantId, t.contentHash),
  ],
);

export const documentScanLines = pgTable(
  "document_scan_lines",
  {
    id: primaryId(),
    ...tenantScope(),
    scanId: uuid()
      .notNull()
      .references(() => documentScans.id, { onDelete: "cascade" }),
    position: integer().notNull(),
    rawText: varchar({ length: 300 }).notNull(),
    quantity: quantity(),
    unitText: varchar({ length: 40 }),
    unitPrice: money(),
    lineTotal: money(),
    /** A code printed on the line (the supplier's item code or a barcode). */
    code: varchar({ length: 100 }),
    state: varchar({ length: 10 }).$type<ScanLineState>().notNull().default("unmatched"),
    flags: jsonb().$type<ScanLineFlag[]>().notNull().default([]),
    candidates: jsonb().$type<ScanCandidate[]>().notNull().default([]),
    variantId: uuid().references(() => productVariants.id),
    /** A packaging of that variant; null = its base unit. */
    unitId: uuid().references(() => variantUnits.id),
    ...timestamps(),
  },
  (t) => [index("idx_document_scan_lines_scan").on(t.scanId, t.position)],
);

/**
 * What a supplier or customer calls one of our products, learned each time a
 * person confirms a scanned line. The next invoice from them then matches that
 * line on its own. `partyId` null = learned for the whole business.
 */
export const productAliases = pgTable(
  "product_aliases",
  {
    id: primaryId(),
    ...tenantScope(),
    partyType: varchar({ length: 10 }).$type<"supplier" | "customer" | "any">().notNull(),
    partyId: uuid(),
    /** `searchKey()` of the text as written. */
    aliasKey: varchar({ length: 300 }).notNull(),
    variantId: uuid()
      .notNull()
      .references(() => productVariants.id, { onDelete: "cascade" }),
    unitId: uuid().references(() => variantUnits.id, { onDelete: "set null" }),
    uses: integer().notNull().default(1),
    lastUsedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    ...timestamps(),
  },
  (t) => [
    // NULLS NOT DISTINCT: a business-wide alias (partyId null) is still unique.
    unique("uq_product_aliases").on(t.tenantId, t.partyType, t.partyId, t.aliasKey).nullsNotDistinct(),
    index("idx_product_aliases_variant").on(t.variantId),
  ],
);

export const documentScansRelations = relations(documentScans, ({ many, one }) => ({
  lines: many(documentScanLines),
  supplier: one(suppliers, { fields: [documentScans.supplierId], references: [suppliers.id] }),
  customer: one(customers, { fields: [documentScans.customerId], references: [customers.id] }),
  creator: one(users, { fields: [documentScans.createdBy], references: [users.id] }),
}));

export const documentScanLinesRelations = relations(documentScanLines, ({ one }) => ({
  scan: one(documentScans, { fields: [documentScanLines.scanId], references: [documentScans.id] }),
  variant: one(productVariants, { fields: [documentScanLines.variantId], references: [productVariants.id] }),
  unit: one(variantUnits, { fields: [documentScanLines.unitId], references: [variantUnits.id] }),
}));

