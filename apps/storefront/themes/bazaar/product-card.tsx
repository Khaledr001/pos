import type { ThemeOptions } from "@devsfleet/shared-types";
import type { ProductCard } from "@devsfleet/storefront-client";
import Link from "next/link";
import { CompareToggle } from "@/components/store/compare/compare-toggle";
import { PriceOnRequest } from "@/components/ui/price-on-request";
import { PriceTag } from "@/components/ui/price-tag";
import { CardRating } from "@/components/ui/stars";
import { ProductImage } from "@/components/ui/product-image";
import { displayName } from "@/lib/format";
import { savedFromCard } from "@/lib/product-summary";

/**
 * A dense card for a long grid: stock state up front in the corner, the price
 * large, the name in two lines. A shopper scanning sixty products reads the
 * price and whether they can have it today before anything else.
 */
export function BazaarProductCard({ product, priority }: { product: ProductCard; priority?: boolean; options: ThemeOptions }) {
  return (
    <article className="bazaar-card group relative flex h-full flex-col rounded-[var(--radius-panel)] border border-galv bg-paper transition-shadow hover:shadow-[0_6px_18px_-8px_color-mix(in_srgb,var(--color-ink)_35%,transparent)]">
      <div className="relative">
        <ProductImage
          image={product.image}
          name={displayName(product.name)}
          brand={product.brand ? displayName(product.brand.name) : undefined}
          priority={priority}
          sizes="(min-width: 1280px) 20vw, (min-width: 768px) 33vw, 50vw"
          frame="aspect-square bg-paper rounded-t-[var(--radius-panel)]"
        />
        <span
          className={
            product.inStock
              ? "absolute left-2 top-2 rounded-[var(--radius-tag)] bg-pipe-tint px-1.5 py-0.5 text-[11px] font-semibold text-pipe-dark"
              : "absolute left-2 top-2 rounded-[var(--radius-tag)] bg-signal-tint px-1.5 py-0.5 text-[11px] font-semibold text-signal"
          }
        >
          {product.inStock ? (product.pickupOnly ? "Pickup only" : "In stock") : "Out of stock"}
        </span>
      </div>
      <div className="flex flex-1 flex-col gap-1.5 border-t border-galv p-2.5">
        <div className="bazaar-price">
          {product.fromPrice ? <PriceTag price={product.fromPrice} uom={product.baseUom} from={product.variantCount > 1} /> : <PriceOnRequest />}
        </div>
        <h3 className="line-clamp-2 text-sm leading-snug">
          <Link href={`/product/${product.slug}`} className="after:absolute after:inset-0 group-hover:underline underline-offset-2">
            {displayName(product.name)}
          </Link>
        </h3>
        <CardRating rating={product.rating} />
        <p className="mt-auto text-xs text-steel">
          {product.brand ? displayName(product.brand.name) : null}
          {product.brand && product.variantCount > 1 ? " · " : null}
          {product.variantCount > 1 ? `${product.variantCount} options` : null}
        </p>
        <CompareToggle product={savedFromCard(product)} className="-ml-2" />
      </div>
    </article>
  );
}

export function bazaarGrid(options: ThemeOptions): string {
  return options.denseGrid === false
    ? "grid grid-cols-2 gap-2.5 sm:gap-3 md:grid-cols-3 xl:grid-cols-4"
    : "grid grid-cols-2 gap-2.5 sm:gap-3 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5";
}
