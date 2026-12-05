import type { ThemeOptions } from "@devsfleet/shared-types";
import type { ProductCard } from "@devsfleet/storefront-client";
import Link from "next/link";
import { PriceOnRequest } from "@/components/ui/price-on-request";
import { PriceTag } from "@/components/ui/price-tag";
import { CardRating } from "@/components/ui/stars";
import { ProductImage } from "@/components/ui/product-image";
import { displayName } from "@/lib/format";

/**
 * A lookbook card: a tall photo on a soft tint, then the brand in small
 * capitals, the name and the price. No border, no buttons — the photo sells.
 */
export function RailProductCard({ product, priority, options }: { product: ProductCard; priority?: boolean; options: ThemeOptions }) {
  const frame = options.imageRatio === "tall" ? "aspect-[3/4]" : "aspect-[4/5]";
  return (
    <article className="rail-card group relative flex flex-col">
      <ProductImage
        image={product.image}
        name={displayName(product.name)}
        brand={product.brand ? displayName(product.brand.name) : undefined}
        priority={priority}
        frame={`${frame} rounded-[var(--radius-panel)] bg-ink/[0.045]`}
      />
      {!product.inStock && <span className="rail-chip absolute left-3 top-3">Sold out</span>}
      {product.brand && <p className="rail-eyebrow mt-3">{displayName(product.brand.name)}</p>}
      <h3 className={`line-clamp-2 text-[15px] leading-snug ${product.brand ? "mt-0.5" : "mt-3"}`}>
        <Link href={`/product/${product.slug}`} className="after:absolute after:inset-0 underline-offset-4 group-hover:underline">
          {displayName(product.name)}
        </Link>
      </h3>
      <CardRating rating={product.rating} className="mt-1" />
      <div className="mt-1 text-[15px] text-steel">
        {product.fromPrice ? <PriceTag price={product.fromPrice} uom={product.baseUom} from={product.variantCount > 1} /> : <PriceOnRequest />}
      </div>
    </article>
  );
}

export function railGrid(): string {
  return "grid grid-cols-2 gap-x-4 gap-y-10 sm:gap-x-5 lg:grid-cols-4";
}
