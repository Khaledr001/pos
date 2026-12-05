import type { ThemeOptions } from "@devsfleet/shared-types";
import type { ProductDetail } from "@devsfleet/storefront-client";

/** The shop's footwear categories. A product in one, or in any category under one, is a shoe. */
export function isFootwear(product: Pick<ProductDetail, "breadcrumbs" | "category">, options: ThemeOptions): boolean {
  const chosen = Array.isArray(options.footwearCategories) ? options.footwearCategories : [];
  if (chosen.length === 0) return false;
  const slugs = new Set([...product.breadcrumbs.map((c) => c.slug), ...(product.category ? [product.category.slug] : [])]);
  return chosen.some((slug) => slugs.has(slug));
}
