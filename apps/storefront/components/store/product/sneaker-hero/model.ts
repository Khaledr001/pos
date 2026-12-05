import { colourHex, type ImageBackground } from "@devsfleet/shared-types";
import type { ProductDetail, ProductImage } from "@devsfleet/storefront-client";
import { colourAxis, sizeAxis } from "@/lib/product-axes";
import { safeImageSrc } from "@/lib/links";

type Variant = ProductDetail["variants"][number];

/** For a colour no word describes ("Colourway 3"): a calm grey rather than a guess. */
const NEUTRAL_SWATCH = "#9fa4aa";

export interface HeroPhoto {
  url: string;
  alt: string;
  background: ImageBackground | null;
}

export interface Colourway {
  /** The colour axis value, or "" for a product with no colour option. */
  key: string;
  name: string;
  swatch: string;
  /** This colour's own photos, else the product's general ones. */
  photos: HeroPhoto[];
}

export interface HeroModel {
  colourCode: string | null;
  sizeCode: string | null;
  colourways: Colourway[];
  /** Null when the product has no size option. */
  sizes: string[] | null;
}

const photo = (image: ProductImage): HeroPhoto | null => {
  const url = safeImageSrc(image.url);
  return url ? { url, alt: image.alt, background: image.background } : null;
};

/**
 * A product as the shoe page shows it: one colourway per value of its colour
 * option, each with the photos staff tied to that colour, and the sizes from
 * its size option. Option codes are whatever the shop typed, found by meaning.
 */
export function heroModel(product: ProductDetail): HeroModel {
  const colour = colourAxis(product.optionAxes);
  const size = sizeAxis(product.optionAxes);
  const colourOf = new Map(product.variants.map((v) => [v.id, colour ? v.options[colour.code] : undefined]));
  const general = product.images.filter((i) => !i.variantId).map(photo).filter((p): p is HeroPhoto => !!p);
  const every = product.images.map(photo).filter((p): p is HeroPhoto => !!p);

  const colourways: Colourway[] = colour
    ? colour.values.map((value) => {
        const own = product.images
          .filter((i) => i.variantId && colourOf.get(i.variantId) === value)
          .map(photo)
          .filter((p): p is HeroPhoto => !!p);
        return { key: value, name: value, swatch: colourHex(value) ?? NEUTRAL_SWATCH, photos: own.length ? own : general.length ? general : every };
      })
    : [{ key: "", name: "", swatch: NEUTRAL_SWATCH, photos: every }];

  return { colourCode: colour?.code ?? null, sizeCode: size?.code ?? null, colourways, sizes: size ? [...size.values] : null };
}

/** The variant for a colour and size. Without a size option, the colour's first variant. */
export function variantFor(product: ProductDetail, model: HeroModel, colourKey: string, size: string | null): Variant | undefined {
  return product.variants.find(
    (v) =>
      (!model.colourCode || v.options[model.colourCode] === colourKey) &&
      (!model.sizeCode || size === null || v.options[model.sizeCode] === size),
  );
}

/** Whether a size can be bought in a colour, and how many are left when the shop shows stock. */
export function sizeState(product: ProductDetail, model: HeroModel, colourKey: string, size: string | null): { soldOut: boolean; left?: number; low: boolean } {
  const variant = variantFor(product, model, colourKey, size);
  if (!variant || variant.availability.label === "OUT_OF_STOCK") return { soldOut: true, low: false };
  return { soldOut: false, left: variant.availability.available, low: variant.availability.label === "LOW_STOCK" };
}

/** The colour and size to open on: the first pair that is in stock, else the first of each. */
export function firstChoice(product: ProductDetail, model: HeroModel): { colour: number; size: string | null } {
  for (let c = 0; c < model.colourways.length; c++) {
    const key = model.colourways[c]!.key;
    if (!model.sizes) {
      if (!sizeState(product, model, key, null).soldOut) return { colour: c, size: null };
      continue;
    }
    const size = model.sizes.find((s) => !sizeState(product, model, key, s).soldOut);
    if (size) return { colour: c, size };
  }
  return { colour: 0, size: model.sizes?.[0] ?? null };
}

/** The first in-stock size in a colour, keeping the current one when it is still available. */
export function sizeIn(product: ProductDetail, model: HeroModel, colourKey: string, current: string | null): string | null {
  if (!model.sizes) return null;
  if (current && !sizeState(product, model, colourKey, current).soldOut) return current;
  return model.sizes.find((s) => !sizeState(product, model, colourKey, s).soldOut) ?? current ?? model.sizes[0] ?? null;
}

/** A few plain sentences from the product's Markdown description, for beside the shoe. */
export function blurb(description: string | null, max = 240): string {
  if (!description) return "";
  const para = description.split(/\n\s*\n/).find((p) => p.trim() && !/^\s*([#|>-]|\d+\.)/.test(p)) ?? "";
  const text = para
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return `${cut.slice(0, cut.lastIndexOf(" ") > max * 0.6 ? cut.lastIndexOf(" ") : max).replace(/[,;:.\s]+$/, "")}…`;
}
