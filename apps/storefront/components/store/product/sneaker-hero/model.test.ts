import type { ProductDetail } from "@devsfleet/storefront-client";
import { describe, expect, it } from "vitest";
import { colourAxis, sizeAxis } from "@/lib/product-axes";
import { blurb, firstChoice, heroModel, sizeIn, sizeState, variantFor } from "./model";

type Variant = ProductDetail["variants"][number];

const variant = (id: string, options: Record<string, string>, label: "IN_STOCK" | "LOW_STOCK" | "OUT_OF_STOCK" = "IN_STOCK", available?: number): Variant => ({
  id,
  sku: id.toUpperCase(),
  name: Object.values(options).join(" "),
  options,
  baseUom: "pair",
  weightGrams: 0,
  attributes: [],
  units: [],
  availability: { label, ...(available !== undefined ? { available } : {}) },
});

const product = (variants: Variant[], images: ProductDetail["images"] = []): ProductDetail => {
  const axes = new Map<string, string[]>();
  for (const v of variants) for (const [k, val] of Object.entries(v.options)) axes.set(k, [...new Set([...(axes.get(k) ?? []), val])]);
  return {
    id: "p1",
    slug: "court-trainer",
    name: "Court trainer",
    description: null,
    specs: [],
    seoTitle: null,
    seoDescription: null,
    pickupOnly: false,
    taxPercent: "5",
    vatClass: "STANDARD_5",
    brand: null,
    category: null,
    breadcrumbs: [],
    images,
    documents: [],
    rating: null,
    optionAxes: [...axes].map(([code, values]) => ({ code, values })),
    variants,
    related: [],
    alternatives: [],
    boughtTogether: [],
  };
};

const img = (url: string, variantId: string | null, background: "cutout" | "white" | "photo" | null = "cutout") => ({ url: `https://cdn.example/${url}`, alt: url, variantId, background });

describe("option axes are found by meaning, whatever the shop typed", () => {
  const axes = (...codes: string[]) => codes.map((code) => ({ code, values: ["x"] }));
  it("knows a colour", () => {
    for (const code of ["colour", "Color", "COLOURS", "shade", "Colourway"]) expect(colourAxis(axes(code))?.code).toBe(code);
    expect(colourAxis(axes("finish"))).toBeUndefined();
  });
  it("knows a size", () => {
    for (const code of ["size", "Shoe size", "EU size", "uk_size", "Size UK"]) expect(sizeAxis(axes(code))?.code).toBe(code);
    expect(sizeAxis(axes("capacity", "width"))).toBeUndefined();
  });
});

describe("heroModel", () => {
  const variants = [
    variant("b8", { Colour: "Black", Size: "8" }),
    variant("b9", { Colour: "Black", Size: "9" }, "OUT_OF_STOCK"),
    variant("w8", { Colour: "Off-white", Size: "8" }, "LOW_STOCK", 2),
    variant("w9", { Colour: "Off-white", Size: "9" }),
  ];

  it("makes one colourway per colour, each with the photos tied to it", () => {
    const p = product(variants, [img("black.png", "b9"), img("white-side.png", "w8"), img("white-top.png", "w9"), img("box.jpg", null, "photo")]);
    const m = heroModel(p);
    expect(m.colourways.map((c) => c.name)).toEqual(["Black", "Off-white"]);
    expect(m.colourways[0]!.photos.map((x) => x.alt)).toEqual(["black.png"]);
    expect(m.colourways[1]!.photos.map((x) => x.alt)).toEqual(["white-side.png", "white-top.png"]);
    expect(m.colourways[1]!.swatch).toBe("#ece6da");
    expect(m.sizes).toEqual(["8", "9"]);
  });

  it("falls back to the general photos, then to any photo, for a colour with none of its own", () => {
    expect(heroModel(product(variants, [img("box.jpg", null, "photo"), img("black.png", "b8")])).colourways[1]!.photos.map((x) => x.alt)).toEqual(["box.jpg"]);
    expect(heroModel(product(variants, [img("black.png", "b8")])).colourways[1]!.photos.map((x) => x.alt)).toEqual(["black.png"]);
  });

  it("drops a photo whose address isn't safe to put in the page", () => {
    const m = heroModel(product(variants, [{ url: "javascript:alert(1)", alt: "x", variantId: null, background: null }]));
    expect(m.colourways[0]!.photos).toEqual([]);
  });

  it("has one unnamed colourway when the product has no colour option, and no size row without sizes", () => {
    const m = heroModel(product([variant("a", { Width: "Wide" }), variant("b", { Width: "Regular" })]));
    expect(m.colourways).toHaveLength(1);
    expect(m.colourways[0]!.name).toBe("");
    expect(m.sizes).toBeNull();
  });

  it("finds the variant for a colour and size, and its stock", () => {
    const p = product(variants);
    const m = heroModel(p);
    expect(variantFor(p, m, "Off-white", "9")?.id).toBe("w9");
    expect(sizeState(p, m, "Black", "9")).toEqual({ soldOut: true, low: false });
    expect(sizeState(p, m, "Off-white", "8")).toEqual({ soldOut: false, left: 2, low: true });
    // A combination the shop doesn't make is sold out, not invented.
    expect(sizeState(p, m, "Black", "10").soldOut).toBe(true);
  });

  it("opens on a pair that is in stock and keeps the size when the colour changes, if it can", () => {
    const p = product([variant("b8", { Colour: "Black", Size: "8" }, "OUT_OF_STOCK"), variant("w8", { Colour: "White", Size: "8" }), variant("w9", { Colour: "White", Size: "9" })]);
    const m = heroModel(p);
    expect(firstChoice(p, m)).toEqual({ colour: 1, size: "8" });
    expect(sizeIn(p, m, "White", "9")).toBe("9");
    // Black 8 is sold out and there is no Black 9: stay on the size, the page says it's sold out.
    expect(sizeIn(p, m, "Black", "9")).toBe("9");
  });
});

describe("blurb", () => {
  it("takes the first plain paragraph of the Markdown and shortens it on a word", () => {
    expect(blurb("# Heading\n\nA **light** shoe with [grippy](/x) soles.\n\nMore.")).toBe("A light shoe with grippy soles.");
    expect(blurb("word ".repeat(80), 40).endsWith("…")).toBe(true);
    expect(blurb(null)).toBe("");
  });
});
