import type { ProductDetail } from "@devsfleet/storefront-client";

type Axis = ProductDetail["optionAxes"][number];

const norm = (code: string) => code.trim().toLowerCase().replace(/[\s_-]+/g, " ");

/**
 * Variant option codes are free-form — whatever the shop typed when it set up
 * the product ("Colour", "color", "Shoe size", "EU size") — so the axes a
 * page treats specially are found by meaning, not by an exact key.
 */
export function colourAxis(axes: Axis[]): Axis | undefined {
  return axes.find((a) => /^(colou?r|colou?rway|shade)s?$/.test(norm(a.code)));
}

export function sizeAxis(axes: Axis[]): Axis | undefined {
  return axes.find((a) => /^((shoe|eu|uk|us)\s)?sizes?$/.test(norm(a.code)) || /^sizes?\s(eu|uk|us)$/.test(norm(a.code)));
}
