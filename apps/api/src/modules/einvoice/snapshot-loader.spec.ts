import type { Sale } from "@devsfleet/db";
import { calculateDocument, Money, type TaxMode } from "@devsfleet/shared-utils";
import { describe, expect, it } from "vitest";
import { buildSnapshot } from "./pint-ae/snapshot.js";
import { invoiceSource, line } from "./pint-ae/test-fixtures.js";
import { validateSnapshot } from "./pint-ae/validate.js";
import { saleHeader, serviceChargeLine } from "./snapshot-loader.js";

const dec = (v: bigint) => Money.toDecimalString(v, 4);

/**
 * A restaurant sale as sales.create stores it: two dishes at 5% plus a 10%
 * service charge, priced by calculateDocument. `sign` -1 gives the matching
 * return, which stores every figure negative.
 */
function restaurantSale(taxMode: TaxMode, sign: 1n | -1n = 1n) {
  const dishes = [
    { quantity: 2, unitPrice: "37.50", taxPercent: 5 },
    { quantity: 1, unitPrice: "35.25", taxPercent: 5 },
  ];
  const totals = calculateDocument({
    lines: dishes,
    taxMode,
    decimals: 2,
    charges: [{ code: "service_charge", percent: 10, taxPercent: 5, taxCategory: "S" }],
  });
  const charge = totals.charges[0]!;
  const sale = {
    saleNumber: sign > 0n ? "INV-DXB-2026-000500" : "CRN-DXB-2026-000050",
    occurredAt: new Date("2026-11-03T19:15:00Z"),
    currency: "AED",
    exchangeRate: "1.0000",
    taxMode,
    subtotal: dec(totals.subtotal * sign),
    taxAmount: dec(totals.taxAmount * sign),
    total: dec(totals.total * sign),
    dueAmount: "0.0000",
    creditReason: sign > 0n ? null : "DL8.61.1.D",
    serviceChargePercent: "10.0000",
    serviceChargeAmount: dec(charge.net * sign),
    serviceChargeTax: dec(charge.tax * sign),
    serviceChargeTaxPercent: "5.0000",
    serviceChargeTaxCategory: "S",
  } as unknown as Sale;
  const lines = dishes.map((d, i) =>
    line({
      sortOrder: i,
      productName: `Dish ${i + 1}`,
      quantity: String(Number(sign) * d.quantity),
      unitPrice: d.unitPrice,
      taxAmount: dec(totals.lines[i]!.tax * sign),
      lineSubtotal: dec(totals.lines[i]!.net * sign),
      unitCode: "C62",
    }),
  );
  return { sale, lines, totals };
}

describe("e-invoice — restaurant service charge", () => {
  for (const taxMode of ["exclusive", "inclusive"] as const) {
    it(`adds up to the sale's own total (${taxMode})`, () => {
      const { sale, lines, totals } = restaurantSale(taxMode);
      const snapshot = buildSnapshot(
        invoiceSource({ sale: saleHeader(sale), lines: [...lines, ...serviceChargeLine(sale, lines.length)] }),
      );

      expect(snapshot.lines).toHaveLength(3);
      expect(snapshot.lines[2]!.name).toContain("Service charge 10%");
      expect(Money.toMinor(snapshot.totals.total)).toBe(Money.roundTo(totals.total, 2));
      expect(Money.toMinor(snapshot.totals.tax)).toBe(Money.roundTo(totals.taxAmount, 2));
      expect(validateSnapshot(snapshot)).toEqual([]);
    });
  }

  it("credits the charge on a return", () => {
    const { sale, lines, totals } = restaurantSale("exclusive", -1n);
    const source = invoiceSource({
      docType: "credit_note",
      sale: saleHeader(sale),
      lines: [...lines, ...serviceChargeLine(sale, lines.length)],
      original: { saleNumber: "INV-DXB-2026-000500", occurredAt: new Date("2026-11-03T19:15:00Z") },
    });
    const snapshot = buildSnapshot(source);

    expect(Money.toMinor(snapshot.totals.total)).toBe(Money.roundTo(totals.total, 2));
    expect(validateSnapshot(snapshot)).toEqual([]);
  });

  it("adds no line and changes no figure for a retail sale", () => {
    const retail = { subtotal: "110.0000", serviceChargeAmount: null, taxMode: "exclusive" } as unknown as Sale;
    expect(serviceChargeLine(retail, 1)).toEqual([]);
    expect(saleHeader(retail).subtotal).toBe("110.0000");
  });
});
