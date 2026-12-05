import { colourHex, resolveThemeOptions } from "@devsfleet/shared-types";
import { describe, expect, it } from "vitest";
import { ThemeSchema } from "./appearance.dto.js";

const ok = (value: unknown) => ThemeSchema.safeParse(value).success;

describe("a categories theme option (Rail's footwear categories)", () => {
  it("accepts a list of category slugs, up to the declared maximum", () => {
    expect(ok({ options: { rail: { footwearCategories: ["shoes", "sandals"] } } })).toBe(true);
    expect(ok({ options: { rail: { footwearCategories: [] } } })).toBe(true);
    expect(ok({ options: { rail: { footwearCategories: Array.from({ length: 21 }, (_, i) => `c${i}`) } } })).toBe(false);
  });

  it("refuses anything that isn't a list of slugs", () => {
    expect(ok({ options: { rail: { footwearCategories: "shoes" } } })).toBe(false);
    expect(ok({ options: { rail: { footwearCategories: [""] } } })).toBe(false);
    expect(ok({ options: { rail: { footwearCategories: [3] } } })).toBe(false);
  });

  it("is off by default, and the quick view is on", () => {
    const options = resolveThemeOptions("rail", undefined);
    expect(options.footwearCategories).toEqual([]);
    expect(options.sneakerQuickView).toBe(true);
  });

  it("resolves a stored list, dropping duplicates and junk a newer or older build left behind", () => {
    const options = resolveThemeOptions("rail", { rail: { footwearCategories: ["shoes", "shoes", "", "boots"] as string[] } });
    expect(options.footwearCategories).toEqual(["shoes", "boots"]);
    expect(resolveThemeOptions("rail", { rail: { footwearCategories: "shoes" } }).footwearCategories).toEqual([]);
  });
});

describe("colourHex", () => {
  it("finds a swatch for the words shops use, and admits when there is none", () => {
    expect(colourHex("Black")).toBe("#1b1c1e");
    expect(colourHex("Off-white")).toBe("#ece6da");
    expect(colourHex("Navy / White")).toBeTruthy();
    expect(colourHex("#A1B2C3")).toBe("#a1b2c3");
    expect(colourHex("Colourway 3")).toBeNull();
  });
});
