import type { ScanKind, ScanTaxTreatment, TaxMode } from "@devsfleet/shared-types";
import { Money, calculateDocument } from "@devsfleet/shared-utils";

/**
 * PRICES WITH AND WITHOUT VAT
 *
 * One paper invoice writes prices with VAT in them, the next without. Sales
 * and receipts each expect one convention, and a return later recomputes the
 * sale under the tenant's setting, so the written price is restated in that
 * convention here rather than recording one document under a different mode.
 */

export interface TaxContext {
  /** The convention the document being written expects its unit prices in. */
  mode: TaxMode;
  decimals: number;
  /** The rate that document will charge on a line. An unchosen product gets the default. */
  rateOf: (variantId: string | null) => string;
}

export interface PricedLine {
  variantId: string | null;
  quantity: string | null;
  unitPrice: string | null;
}

/** A written unit price, restated with or without tax. Four decimals, as the columns hold it. */
export function restatePrice(price: string, rate: string, from: TaxMode, to: TaxMode): string {
  const percent = Money.toMinor(rate);
  if (from === to || percent === 0n) return price;
  const minor = Money.toMinor(price);
  if (to === "inclusive") return Money.toDecimalString(Money.add(minor, Money.percentOf(minor, rate)), 4);
  const whole = Money.toDecimalString(Money.add(Money.toMinor("100"), percent), 4);
  return Money.toDecimalString(Money.divideByQuantity(Money.multiplyByQuantity(minor, "100"), whole), 4);
}

/** The lines as the sale or receipt will be given them. */
export function restateLines<T extends PricedLine>(lines: T[], treatment: ScanTaxTreatment, tax: TaxContext): T[] {
  if (treatment === "none") return lines;
  const from: TaxMode = treatment === "included" ? "inclusive" : "exclusive";
  return lines.map((l) => (l.unitPrice ? { ...l, unitPrice: restatePrice(l.unitPrice, tax.rateOf(l.variantId), from, tax.mode) } : l));
}

/** What the invoice will be recorded as, from the same restated prices and the same arithmetic as the document. */
export function recordedTotal(kind: ScanKind, lines: PricedLine[], treatment: ScanTaxTreatment, tax: TaxContext): string {
  const rateOf = treatment === "none" ? () => "0" : tax.rateOf;
  const priced = restateLines(lines, treatment, tax).filter((l) => l.quantity && l.unitPrice);
  if (kind === "purchase") {
    // A receipt bills the supplier at four decimals, never rounding per line.
    const owed = priced.map((l) => {
      const value = Money.multiplyByQuantity(Money.toMinor(l.unitPrice!), l.quantity!);
      return Money.add(value, Money.percentOf(value, rateOf(l.variantId)));
    });
    return Money.toDecimalString(Money.add(0n, ...owed), tax.decimals);
  }
  const { total } = calculateDocument({
    taxMode: tax.mode,
    decimals: tax.decimals,
    lines: priced.map((l) => ({ quantity: l.quantity!, unitPrice: l.unitPrice!, taxPercent: rateOf(l.variantId) })),
  });
  return Money.toDecimalString(total, tax.decimals);
}

/** What the paper itself says about VAT, as transcribed. */
export interface PaperTax {
  /** What its columns or wording say about the prices. */
  priceTax: ScanTaxTreatment | null;
  /** The VAT amount written on it. */
  writtenTax: string | null;
  writtenTotal: string | null;
}

/**
 * The treatment the paper shows, or null when it doesn't settle it.
 *
 * Arithmetic outranks the reading: if the lines only reach the written total
 * with VAT added, it was added, whatever the wording was read as. A total may
 * be a little off either way, because shops round it down (89.25 to 89.00),
 * but never by so much that both answers would fit.
 */
export function detectTreatment(kind: ScanKind, lines: PricedLine[], paper: PaperTax, tax: TaxContext): ScanTaxTreatment | null {
  const included = Money.toMinor(recordedTotal(kind, lines, "included", tax));
  const added = Money.toMinor(recordedTotal(kind, lines, "added", tax));
  const gap = Money.abs(Money.subtract(added, included));
  if (gap === 0n) return null;

  const showsTax = paper.writtenTax !== null && Money.isPositive(Money.toMinor(paper.writtenTax));
  if (paper.writtenTotal !== null) {
    const written = Money.toMinor(paper.writtenTotal);
    const half = Money.percentOf(written, "0.5");
    const slack = half > Money.toMinor("1") ? half : Money.toMinor("1");
    const fits = (total: bigint) => {
      const off = Money.abs(Money.subtract(total, written));
      return off <= slack && off * 2n < gap;
    };
    if (fits(added)) return "added";
    if (fits(included)) {
      if (showsTax || paper.priceTax === "included") return "included";
      // The same total whether VAT is inside the prices or not charged at all.
      return paper.priceTax === "none" ? "none" : null;
    }
  }
  return paper.priceTax === "none" && showsTax ? null : paper.priceTax;
}
