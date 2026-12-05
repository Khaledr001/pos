import type { ThemeOptions } from "@devsfleet/shared-types";
import type { ProductCard } from "@devsfleet/storefront-client";
import Link from "next/link";
import { PriceOnRequest } from "@/components/ui/price-on-request";
import { PriceTag } from "@/components/ui/price-tag";
import { CardRating } from "@/components/ui/stars";
import { ProductImage } from "@/components/ui/product-image";
import { cn } from "@/lib/cn";
import { displayName } from "@/lib/format";

/**
 * No frame and no badges beyond "sold out": the photo carries the card. The
 * brand sits above the name in small capitals, as on a showroom label.
 */
export function AtelierProductCard({ product, priority, options }: { product: ProductCard; priority?: boolean; options: ThemeOptions }) {
  const portrait = options.imageRatio !== "square";
  return (
    <article className="atelier-card group relative flex flex-col">
      {/* The photo sits on the card colour, like a print on a mount, against the page behind. */}
      <div className="overflow-hidden bg-paper">
        <ProductImage
          image={product.image}
          name={displayName(product.name)}
          brand={product.brand ? displayName(product.brand.name) : undefined}
          priority={priority}
          frame={cn("bg-paper", portrait ? "aspect-[4/5]" : "aspect-square")}
          className="transition-transform duration-500 ease-out group-hover:scale-[1.03] motion-reduce:transition-none"
        />
      </div>
      <div className="flex flex-1 flex-col gap-1 pt-3">
        {product.brand && <p className="atelier-eyebrow text-steel">{displayName(product.brand.name)}</p>}
        <h3 className="atelier-card-name line-clamp-2">
          <Link href={`/product/${product.slug}`} className="after:absolute after:inset-0">
            {displayName(product.name)}
          </Link>
        </h3>
        <div className="mt-1 text-sm">
          {product.fromPrice ? <PriceTag price={product.fromPrice} uom={product.baseUom} from={product.variantCount > 1} /> : <PriceOnRequest />}
        </div>
        <CardRating rating={product.rating} />
        {!product.inStock && <p className="text-xs text-steel">Sold out</p>}
      </div>
    </article>
  );
}
