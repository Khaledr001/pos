import { SCAN_STATUSES, SCAN_TAX_TREATMENTS } from "@devsfleet/shared-types";
import { z } from "zod";
import { zMoney } from "../../common/validation/money.js";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
/** A quantity or amount typed on the review screen: a plain decimal, as the columns hold it. */
const decimalText = z
  .string()
  .trim()
  .regex(/^\d{1,8}(\.\d{1,4})?$/, "Enter a number, like 12 or 4.50");

export const CreateScanSchema = z.object({
  branchId: z.string().uuid().optional(),
});
export type CreateScanDto = z.infer<typeof CreateScanSchema>;

export const ListScansSchema = z.object({
  status: z.enum(SCAN_STATUSES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export type ListScansDto = z.infer<typeof ListScansSchema>;

export const UpdateScanSchema = z.object({
  /** Purchases. Null clears it. */
  supplierId: z.string().uuid().nullable().optional(),
  /** Sales. Null = walk-in. */
  customerId: z.string().uuid().nullable().optional(),
  invoiceNumber: z.string().trim().max(100).nullable().optional(),
  invoiceDate: isoDate.nullable().optional(),
  writtenTotal: decimalText.nullable().optional(),
  /** Sales: paid in cash at the time (true), or owed on the customer's account. */
  paid: z.boolean().optional(),
  /** How the written prices treat VAT. */
  taxTreatment: z.enum(SCAN_TAX_TREATMENTS).optional(),
  /** Purchases: the name a new supplier is added under, when the reading got it wrong or missed it. */
  partyName: z.string().trim().min(2).max(200).optional(),
});
export type UpdateScanDto = z.infer<typeof UpdateScanSchema>;

export const UpdateLineSchema = z.object({
  rawText: z.string().trim().min(1).max(300).optional(),
  quantity: decimalText.nullable().optional(),
  unitText: z.string().trim().max(40).nullable().optional(),
  unitPrice: decimalText.nullable().optional(),
  lineTotal: decimalText.nullable().optional(),
  /** Choosing a product confirms the line. Null clears the choice. */
  variantId: z.string().uuid().nullable().optional(),
  /** A packaging of the chosen variant; null = its base unit. */
  unitId: z.string().uuid().nullable().optional(),
  /** "skip" leaves the line out; "unmatched" brings a skipped line back. */
  state: z.enum(["skip", "unmatched"]).optional(),
});
export type UpdateLineDto = z.infer<typeof UpdateLineSchema>;

export const AddLineSchema = z.object({
  rawText: z.string().trim().min(1).max(300),
  quantity: decimalText.nullable().optional(),
  unitText: z.string().trim().max(40).nullable().optional(),
  unitPrice: decimalText.nullable().optional(),
});
export type AddLineDto = z.infer<typeof AddLineSchema>;

export const LineSearchSchema = z.object({
  q: z.string().trim().min(1).max(200),
});
export type LineSearchDto = z.infer<typeof LineSearchSchema>;

/** A product made on the spot for a line nobody can match. Finished later under Needs review. */
export const CreateLineProductSchema = z.object({
  name: z.string().trim().min(1).max(500),
  /** The base unit (pcs, kg, m…). */
  unitId: z.string().uuid(),
  categoryId: z.string().uuid().nullable().optional(),
  sku: z.string().trim().min(1).max(64).optional(),
  sellingPrice: zMoney({ positive: "Enter the price it sells for" }),
  purchasePrice: zMoney().optional(),
});
export type CreateLineProductDto = z.infer<typeof CreateLineProductSchema>;

/** Confirm every still-suggested line in one go. */
export const AcceptSuggestionsSchema = z.object({}).strict();
