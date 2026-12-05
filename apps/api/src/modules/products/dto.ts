import { DEFAULT_PAGE_SIZE, IMAGE_BACKGROUNDS, MAX_PAGE_SIZE } from "@devsfleet/shared-types";
import { z } from "zod";
import { TaxCategorySchema, TaxExemptionCodeSchema } from "../../common/tax/tax-category.js";
import { ZERO_MONEY, zMoney } from "../../common/validation/money.js";
import { zQueryBoolean } from "../../common/pipes/zod-validation.pipe.js";

/**
 * A variant is the sellable unit, so its price lives here rather than on the
 * product. Prices are written to `product_prices` against the tenant's default
 * list — the pricing engine owns them, this is just the intake shape.
 */
const VariantInputSchema = z.object({
  /** Existing variant id when editing; absent when creating a new one. */
  id: z.string().uuid().optional(),
  variantName: z.string().trim().min(1).max(255).default("Default"),
  /** Auto-derived from the product SKU when omitted. */
  sku: z.string().trim().min(1).max(64).optional(),
  barcode: z.string().trim().max(64).nullable().optional(),
  attributes: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),

  sellingPrice: zMoney({ positive: "A selling price is required" }),
  purchasePrice: zMoney().default(ZERO_MONEY),
  wholesalePrice: zMoney().optional(),
  /** Floor. Staff cannot sell below it without `price:override_floor`. */
  minSellingPrice: zMoney().optional(),

  minStock: z.coerce.number().min(0).default(0),
  reorderQuantity: z.coerce.number().min(0).default(0),
  weight: z.coerce.number().min(0).optional(),

  /**
   * Opening stock, posted as an `opening_balance` ledger row through the stock
   * service like any other movement. Never written straight to the balance.
   */
  openingStock: z.coerce.number().min(0).optional(),
  openingStockBranchId: z.string().uuid().optional(),

  isActive: z.boolean().default(true),
});

/**
 * What a product IS, with no defaults. Create adds the defaults a NEW product
 * starts from; Update is this shape made partial. Kept apart because Zod 4
 * applies a `.default()` even through `.partial()`: an update built from the
 * create schema read as "attributes: {}, nameTranslations: {}" and wiped both
 * on every PATCH — including one that only fixed a product's VAT category.
 */
const ProductFields = z.object({
  name: z.string().trim().min(1).max(500),
  /** Auto-generated from the category prefix when omitted. */
  sku: z.string().trim().min(1).max(50).optional(),
  description: z.string().max(5000).optional(),
  categoryId: z.string().uuid().nullable().optional(),
  brandId: z.string().uuid().nullable().optional(),

  attributes: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  nameTranslations: z.record(z.string(), z.string()),

  /** Overrides the tenant VAT rate. Omit to inherit. */
  taxRate: z.coerce.number().min(0).max(100).optional(),
  /**
   * How the product is reported for VAT: S standard, Z zero-rated, E exempt, O
   * out of scope. Omit for S. Must agree with `taxRate` — see resolveProductTax.
   */
  taxCategory: TaxCategorySchema.optional(),
  /** Why an exempt (E) product is exempt. */
  taxExemptionCode: TaxExemptionCodeSchema.nullable().optional(),
  isStockTracked: z.boolean(),
  trackSerial: z.boolean(),
  trackExpiry: z.boolean(),
  warrantyMonths: z.coerce.number().int().min(0).optional(),
});

export const CreateProductSchema = ProductFields.extend({
  unitId: z.string().uuid(),
  attributes: ProductFields.shape.attributes.default({}),
  nameTranslations: ProductFields.shape.nameTranslations.default({}),
  isStockTracked: z.boolean().default(true),
  trackSerial: z.boolean().default(false),
  trackExpiry: z.boolean().default(false),

  /**
   * At least one. A product with no variant is unsellable, and the rest of the
   * system assumes every product has one — enforcing it here keeps that true.
   */
  variants: z.array(VariantInputSchema).min(1, "A product needs at least one variant"),
});
export type CreateProductDto = z.infer<typeof CreateProductSchema>;

export const UpdateProductSchema = ProductFields.partial().extend({
  isActive: z.boolean().optional(),
  /** Omit to leave variants untouched; supply to upsert the listed ones. */
  variants: z.array(VariantInputSchema).optional(),
});
export type UpdateProductDto = z.infer<typeof UpdateProductSchema>;

export const ListProductsSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
  q: z.string().trim().max(255).optional(),
  categoryId: z.string().uuid().optional(),
  brandId: z.string().uuid().optional(),
  includeInactive: zQueryBoolean(false),
  /** Include per-branch stock. Costs a join, so it is opt-in. */
  branchId: z.string().uuid().optional(),
  /**
   * Typed attribute filter (Stage 5.3) — `?attributes[size]=1in` finds every
   * product with a variant carrying that value, via the indexed
   * `variant_attribute_values` table rather than a scan of the JSONB bag.
   * Matched by the attribute's machine name, not its display label.
   */
  attributes: z.record(z.string(), z.string()).optional(),
  sortBy: z.enum(["name", "sku", "createdAt"]).default("name"),
  sortOrder: z.enum(["asc", "desc"]).default("asc"),
});
export type ListProductsDto = z.infer<typeof ListProductsSchema>;

/**
 * The POS search. Returns VARIANTS, not products — a cashier sells a size, not
 * a family, and the terminal needs the sellable row directly.
 */
export const SearchVariantsSchema = z.object({
  q: z.string().trim().max(255).default(""),
  limit: z.coerce.number().int().min(1).max(50).default(25),
  branchId: z.string().uuid().optional(),
  customerId: z.string().uuid().optional(),
});
export type SearchVariantsDto = z.infer<typeof SearchVariantsSchema>;

/**
 * A packaging a variant can be sold in — a box, a carton (Stage 3.4). Pure
 * live configuration, not a document: the SALE snapshots its own
 * conversionFactor at the moment of sale (sale_items.unitConversionFactor),
 * so editing or removing a packaging here never rewrites history.
 */
export const CreateVariantUnitSchema = z.object({
  unitId: z.string().uuid(),
  /** Base units per pack. Box of 20 -> 20. */
  conversionFactor: z.coerce.number().positive(),
  barcode: z.string().trim().max(64).optional(),
  /** Flat price for the pack. Omit to use base price x conversionFactor. */
  priceOverride: zMoney({ positive: true }).optional(),
  /** Offer it in the POS unit picker. */
  isSellable: z.boolean().default(true),
  /**
   * Offer it when raising a purchase order or receiving goods. Independent of
   * `isSellable`: a supplier's outer carton is bought and never sold.
   */
  isPurchasable: z.boolean().default(true),
});
export type CreateVariantUnitDto = z.infer<typeof CreateVariantUnitSchema>;

export const UpdateVariantUnitSchema = CreateVariantUnitSchema.omit({ unitId: true })
  .partial()
  .extend({
    /** Explicit null clears an existing flat price back to the computed default. */
    priceOverride: zMoney({ positive: true }).nullable().optional(),
  });
export type UpdateVariantUnitDto = z.infer<typeof UpdateVariantUnitSchema>;

/**
 * A supplier's OWN identifiers for one variant (Stage 5.4) — their SKU,
 * their barcode. Neither is this catalogue's own sku/barcode; this is what
 * lets receiving match a delivery note that was never typed in this
 * catalogue's own terms.
 */
const ProductSupplierLinkShape = z.object({
  supplierId: z.string().uuid(),
  supplierSku: z.string().trim().min(1).max(100).optional(),
  supplierBarcode: z.string().trim().min(1).max(64).optional(),
  leadTimeDays: z.coerce.number().int().min(0).optional(),
  lastCost: zMoney().optional(),
  notes: z.string().trim().max(1000).optional(),
});

export const CreateProductSupplierLinkSchema = ProductSupplierLinkShape.refine(
  (v) => v.supplierSku || v.supplierBarcode,
  { message: "Give at least a supplier SKU or a supplier barcode", path: ["supplierSku"] },
);
export type CreateProductSupplierLinkDto = z.infer<typeof CreateProductSupplierLinkSchema>;

/** `supplierId` is absent — that would change which unique (supplier, variant) pair this row is. Delete and recreate instead. */
export const UpdateProductSupplierLinkSchema = ProductSupplierLinkShape.omit({
  supplierId: true,
}).partial();
export type UpdateProductSupplierLinkDto = z.infer<typeof UpdateProductSupplierLinkSchema>;

/**
 * The non-file fields alongside a product image upload (Stage 5.6). Arrives
 * as multipart form fields, hence z.coerce — the file itself is handled by
 * FileInterceptor, never by Zod.
 */
export const UploadProductImageSchema = z.object({
  /** Set when this photo shows one specific variant rather than the family. */
  variantId: z.string().uuid().optional(),
  isPrimary: zQueryBoolean(false),
  altText: z.string().trim().max(255).optional(),
  /** Attribution — where the photo came from. Set by the candidate approval and the supplier-pack importer. */
  source: z.string().trim().min(1).max(255).optional(),
  sourceUrl: z.string().trim().min(1).max(1000).optional(),
});
export type UploadProductImageDto = z.infer<typeof UploadProductImageSchema>;

export const UpdateProductImageSchema = z.object({
  isPrimary: z.boolean().optional(),
  altText: z.string().trim().max(255).nullable().optional(),
  sortOrder: z.coerce.number().int().min(0).optional(),
  /** The variant (usually a colour) this photo shows. Null: the product in general. Must be one of this product's. */
  variantId: z.string().uuid().nullable().optional(),
  /** Staff's correction of the detected background. */
  background: z.enum(IMAGE_BACKGROUNDS).nullable().optional(),
});
export type UpdateProductImageDto = z.infer<typeof UpdateProductImageSchema>;
