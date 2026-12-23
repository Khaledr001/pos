/**
 * SCAN INVOICE
 *
 * A photographed paper invoice, read by a vision model into lines that a
 * person confirms one by one before anything touches stock. A purchase
 * invoice becomes a goods receipt; a sell invoice becomes a sale.
 */

export const SCAN_KINDS = ["purchase", "sale"] as const;
export type ScanKind = (typeof SCAN_KINDS)[number];

/**
 * reading → review → committed. `failed` means the model could not read it;
 * the lines can still be typed in, which moves it to `review`.
 */
export const SCAN_STATUSES = ["reading", "review", "committed", "failed", "discarded"] as const;
export type ScanStatus = (typeof SCAN_STATUSES)[number];

/**
 * - matched: a remembered alias, a supplier code or an exact SKU/barcode, or a person chose it.
 * - suggested: the closest product by name, preselected; still needs a person's yes.
 * - unmatched: no confident match; a person must choose, create, or skip.
 * - new: a product was created from this line.
 * - skip: not an item (a delivery charge, a struck-out row), or not to be recorded.
 */
export const SCAN_LINE_STATES = ["matched", "suggested", "unmatched", "new", "skip"] as const;
export type ScanLineState = (typeof SCAN_LINE_STATES)[number];

/** Why a line deserves a second look. Shown next to it; never silently corrected. */
export const SCAN_LINE_FLAGS = [
  /** quantity × unit price is not the line total written on the paper. */
  "total_mismatch",
  /** The model was unsure it read the name, quantity or price right. */
  "unclear",
  /** The written unit (ctn, box) matches none of the product's packagings. */
  "unit_unknown",
] as const;
export type ScanLineFlag = (typeof SCAN_LINE_FLAGS)[number];

/**
 * How the prices on the paper treat VAT:
 * - included: they contain it.
 * - added: they don't, and it is charged on top.
 * - none: no VAT is charged at all, e.g. a supplier who isn't registered.
 */
export const SCAN_TAX_TREATMENTS = ["included", "added", "none"] as const;
export type ScanTaxTreatment = (typeof SCAN_TAX_TREATMENTS)[number];

export interface ScanPartyDetails {
  trn: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
}

export interface ScanCandidate {
  variantId: string;
  productId: string;
  name: string;
  variantName: string | null;
  sku: string;
  /** 0–1. 1 for an alias, code or exact SKU hit. */
  score: number;
  /** Why it was offered. */
  via: "alias" | "supplier_code" | "sku" | "barcode" | "name";
  /** The packaging the written unit resolved to, when it did. */
  unitId: string | null;
  unitName: string | null;
}

export interface ScanLineView {
  id: string;
  position: number;
  rawText: string;
  /** Decimal strings, as written (after reading); edited by the person. */
  quantity: string | null;
  unitText: string | null;
  unitPrice: string | null;
  lineTotal: string | null;
  code: string | null;
  state: ScanLineState;
  flags: ScanLineFlag[];
  variantId: string | null;
  unitId: string | null;
  /** The chosen product, for display. */
  chosen: { name: string; variantName: string | null; sku: string; unitName: string | null } | null;
  candidates: ScanCandidate[];
  /** Packagings of the chosen product, so the unit can be picked. */
  units: { id: string | null; name: string; factor: string }[];
}

export interface ScanView {
  id: string;
  kind: ScanKind;
  status: ScanStatus;
  branchId: string;
  pageCount: number;
  /** What the paper says, as read. */
  partyName: string | null;
  supplierId: string | null;
  supplierName: string | null;
  customerId: string | null;
  customerName: string | null;
  /** Suggestions for the supplier or customer when none is chosen yet. */
  partyCandidates: { id: string; name: string; score: number }[];
  /** Purchases: the supplier recording this will add, when the one on the paper isn't in the list. */
  newSupplier: ({ name: string } & ScanPartyDetails) | null;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  writtenTotal: string | null;
  /** Sales only: paid in cash at the time, or owed on the customer's account. */
  paid: boolean;
  /** How the written prices treat VAT. Null = the paper didn't make it clear and nobody has said yet. */
  taxTreatment: ScanTaxTreatment | null;
  /**
   * What will be recorded under each answer, VAT included. When VAT matters
   * the question must be answered first. Null once out of review.
   */
  recordedTotals: Record<ScanTaxTreatment, string> | null;
  /** Sum of the lines that will be recorded (not skipped), from quantity × price. */
  linesTotal: string;
  /** Why reading failed, in plain words. */
  error: string | null;
  /** The same supplier invoice number was already received: its receipt id. */
  duplicateOf: { type: "receipt" | "sale"; id: string; number: string } | null;
  result: { type: "receipt" | "sale"; id: string; number: string } | null;
  lines: ScanLineView[];
  createdAt: string;
  committedAt: string | null;
}

export interface ScanListItem {
  id: string;
  kind: ScanKind;
  status: ScanStatus;
  partyName: string | null;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  lineCount: number;
  createdByName: string | null;
  createdAt: string;
  result: { type: "receipt" | "sale"; id: string; number: string } | null;
}

export interface ScanUsageView {
  available: boolean;
  /** Why not, in a sentence the owner can act on. */
  reason: string | null;
  /** Null when the plan has no ceiling. */
  remaining: number | null;
  renewsOn: string;
}
