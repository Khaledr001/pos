import { describe, expect, it } from "vitest";
import { detectTreatment, recordedTotal, restateLines, restatePrice, type TaxContext } from "./tax.js";

const tax = (mode: TaxContext["mode"]): TaxContext => ({ mode, decimals: 2, rateOf: (v) => (v === "exempt" ? "0" : "5") });
const line = (variantId: string | null, quantity: string, unitPrice: string) => ({ variantId, quantity, unitPrice });

describe("restatePrice", () => {
  it("takes the VAT out, puts it in, or leaves the price alone", () => {
    expect(restatePrice("105", "5", "inclusive", "exclusive")).toBe("100.0000");
    expect(restatePrice("100", "5", "exclusive", "inclusive")).toBe("105.0000");
    expect(restatePrice("30.0000", "5", "exclusive", "exclusive")).toBe("30.0000");
    expect(restatePrice("30.0000", "0", "inclusive", "exclusive")).toBe("30.0000");
  });
});

describe("recordedTotal", () => {
  const paper = [line("v", "3", "30")];

  it.each(["exclusive", "inclusive"] as const)("a shop pricing %s records 90.00 with VAT in it, 94.50 with VAT on top", (mode) => {
    expect(recordedTotal("sale", paper, "included", tax(mode))).toBe("90.00");
    expect(recordedTotal("sale", paper, "added", tax(mode))).toBe("94.50");
  });

  it("does the same for what a supplier is owed", () => {
    expect(recordedTotal("purchase", paper, "included", tax("exclusive"))).toBe("90.00");
    expect(recordedTotal("purchase", paper, "added", tax("exclusive"))).toBe("94.50");
  });

  it("uses each product's own rate, and the default for one not chosen yet", () => {
    const mixed = [line("exempt", "1", "10"), line(null, "1", "100")];
    expect(recordedTotal("sale", mixed, "added", tax("exclusive"))).toBe("115.00");
    expect(recordedTotal("sale", mixed, "included", tax("exclusive"))).toBe("110.00");
  });

  it("ignores lines still missing a number", () => {
    expect(recordedTotal("sale", [...paper, { variantId: "v", quantity: null, unitPrice: "5" }], "included", tax("exclusive"))).toBe("90.00");
    expect(restateLines([{ variantId: "v", quantity: "1", unitPrice: null }], "included", tax("exclusive"))[0]!.unitPrice).toBeNull();
  });
});

describe("detectTreatment", () => {
  const ex = tax("exclusive");
  // A real invoice: 10 × 6.50 and 2 × 10.00, VAT 4.25 in its own column, 89.25 rounded down to 89.00.
  const saffron = [line("a", "10", "6.50"), line("b", "2", "10.00")];
  const paper = { priceTax: null, writtenTax: null, writtenTotal: null };

  it("sees VAT added on top, even with the total rounded down and no word about it", () => {
    expect(detectTreatment("purchase", saffron, { priceTax: "added", writtenTax: "4.25", writtenTotal: "89.00" }, ex)).toBe("added");
    expect(detectTreatment("purchase", saffron, { ...paper, writtenTotal: "89.00" }, ex)).toBe("added");
  });

  it("trusts the arithmetic over a misread word", () => {
    expect(detectTreatment("purchase", saffron, { priceTax: "included", writtenTax: "4.25", writtenTotal: "89.00" }, ex)).toBe("added");
  });

  it("sees VAT inside the prices when the paper shows VAT but the lines already reach the total", () => {
    expect(detectTreatment("sale", saffron, { ...paper, writtenTax: "4.05", writtenTotal: "85.00" }, ex)).toBe("included");
  });

  it("asks when the total fits but the paper never mentions VAT, since it may not be charged at all", () => {
    expect(detectTreatment("sale", saffron, { ...paper, writtenTotal: "85.00" }, ex)).toBeNull();
    expect(detectTreatment("sale", saffron, { ...paper, priceTax: "none", writtenTotal: "85.00" }, ex)).toBe("none");
  });

  it("asks when nothing is written, and doesn't when VAT changes nothing", () => {
    expect(detectTreatment("sale", saffron, paper, ex)).toBeNull();
    expect(detectTreatment("sale", [line("exempt", "1", "10")], { ...paper, priceTax: "added" }, ex)).toBeNull();
  });

  it("doesn't let rounding slack decide a tiny invoice", () => {
    expect(detectTreatment("sale", [line("a", "1", "10")], { ...paper, writtenTotal: "10.25" }, ex)).toBeNull();
  });
});

it("records no VAT when none is charged", () => {
  for (const mode of ["exclusive", "inclusive"] as const) {
    expect(recordedTotal("sale", [line("v", "3", "30")], "none", tax(mode))).toBe("90.00");
    expect(recordedTotal("purchase", [line("v", "3", "30")], "none", tax(mode))).toBe("90.00");
  }
});
