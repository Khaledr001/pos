import type { ThemeOptions } from "@devsfleet/shared-types";
import type { ProductCard } from "@devsfleet/storefront-client";
import Link from "next/link";
import { PriceOnRequest } from "@/components/ui/price-on-request";
import { PriceTag } from "@/components/ui/price-tag";
import { CardRating } from "@/components/ui/stars";
import { ProductImage } from "@/components/ui/product-image";
import { displayName } from "@/lib/format";

/** The photo first and large; under it the name and the price on one line. */
export function StudioProductCard({ product, priority, options }: { product: ProductCard; priority?: boolean; options: ThemeOptions }) {
  const tinted = options.cardStyle !== "plain";
  return (
    <article className="studio-card group relative flex flex-col">
      <ProductImage
        image={product.image}
        name={displayName(product.name)}
        brand={product.brand ? displayName(product.brand.name) : undefined}
        priority={priority}
        frame={tinted ? "aspect-square rounded-[var(--radius-panel)] bg-galv/45" : "aspect-square rounded-[var(--radius-panel)] bg-paper"}
      />
      {!product.inStock && (
        <span className="absolute left-3 top-3 rounded-full bg-paper px-2.5 py-1 text-xs font-medium text-ink shadow-sm">Sold out</span>
      )}
      <div className="flex items-start justify-between gap-3 pt-3">
        <h3 className="line-clamp-2 text-[15px] font-medium leading-snug">
          <Link href={`/product/${product.slug}`} className="after:absolute after:inset-0 group-hover:underline underline-offset-4">
            {displayName(product.name)}
          </Link>
        </h3>
        <div className="shrink-0 text-right text-[15px]">
          {product.fromPrice ? <PriceTag price={product.fromPrice} uom={product.baseUom} from={product.variantCount > 1} /> : <PriceOnRequest />}
        </div>
      </div>
      {product.brand && <p className="mt-0.5 text-sm text-steel">{displayName(product.brand.name)}</p>}
      <CardRating rating={product.rating} className="mt-1" />
    </article>
  );
}

export function studioGrid(): string {
  return "grid grid-cols-1 gap-x-5 gap-y-9 min-[420px]:grid-cols-2 md:grid-cols-3";
}
