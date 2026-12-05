import type { ProductCard as Card } from "@devsfleet/storefront-client";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { PriceOnRequest } from "@/components/ui/price-on-request";
import { PriceTag } from "@/components/ui/price-tag";
import { CardRating } from "@/components/ui/stars";
import { ProductImage } from "@/components/ui/product-image";
import { displayName } from "@/lib/format";
import { savedFromCard } from "@/lib/product-summary";
import { CompareToggle } from "./compare/compare-toggle";

export function ProductCard({ product, priority }: { product: Card; priority?: boolean }) {
  return (
    <article className="product-card group relative flex flex-col overflow-hidden rounded-[var(--radius-panel)] border border-galv bg-paper">
      <ProductImage image={product.image} name={displayName(product.name)} brand={product.brand ? displayName(product.brand.name) : undefined} priority={priority} />
      <div className="product-card-body flex flex-1 flex-col gap-2 border-t border-galv p-3">
        {product.brand && <p className="text-sm font-medium text-steel">{displayName(product.brand.name)}</p>}
        <h3 className="font-sans text-[15px] font-medium leading-snug line-clamp-2">
          <Link href={`/product/${product.slug}`} className="after:absolute after:inset-0 group-hover:underline underline-offset-2">
            {displayName(product.name)}
          </Link>
        </h3>
        <CardRating rating={product.rating} />
        <div className="mt-auto pt-1">
          {product.fromPrice ? (
            <PriceTag price={product.fromPrice} uom={product.baseUom} from={product.variantCount > 1} />
          ) : (
            <p><PriceOnRequest /></p>
          )}
          <div className="mt-2 flex flex-wrap gap-1.5">
            {!product.inStock && <Badge tone="signal">Out of stock</Badge>}
            {product.pickupOnly && <Badge tone="neutral">Store pickup only</Badge>}
            {product.variantCount > 1 && <Badge tone="neutral">{product.variantCount} options</Badge>}
          </div>
          <CompareToggle product={savedFromCard(product)} className="-ml-2 mt-1" />
        </div>
      </div>
    </article>
  );
}
