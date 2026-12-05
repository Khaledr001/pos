import { suggestGarment, type HomeSectionSettings, type ThemeOptions } from "@devsfleet/shared-types";
import type { HomeData, ProductCard } from "@devsfleet/storefront-client";
import { safeImageSrc } from "@/lib/links";
import { ClothingRailHero, type RailGarment } from "./rail-hero";

/** A rail with no pieces picked hangs this many of the newest products. */
const FALLBACK_PIECES = 8;

function piece(product: ProductCard, extra: Partial<RailGarment>): RailGarment {
  return {
    id: product.id,
    name: product.name,
    href: `/product/${product.slug}`,
    tag: product.fromPrice?.formatted,
    photo: safeImageSrc(product.image?.url) ?? undefined,
    details: [product.brand?.name, product.inStock ? null : "Sold out"].filter((d): d is string => !!d),
    ...extra,
  };
}

/**
 * The clothing rail section: the pieces the shop picked, drawn as the garment
 * and colour it chose — or hung as the shop's own cut-out photo. With nothing
 * picked yet, the newest products hang there, drawn as the garment their
 * name suggests, so a shop trying the theme sees its own range at once.
 */
export function ClothingRail({
  settings,
  products,
  home,
  options,
}: {
  settings: HomeSectionSettings["clothing_rail"];
  products: Record<string, ProductCard>;
  home: HomeData;
  /** The Rail theme's options; other themes get the defaults. */
  options: ThemeOptions;
}) {
  const picked = (settings.items ?? []).flatMap((item) => {
    const product = products[item.productId];
    if (!product) return [];
    const cutout = item.photo === "cutout" ? safeImageSrc(product.image?.url) : null;
    return [
      piece(product, {
        kind: item.kind,
        color: item.color,
        trim: item.trim,
        ...(cutout ? { image: cutout, backImage: safeImageSrc(item.backImageUrl) ?? undefined } : {}),
      }),
    ];
  });
  const items = picked.length > 0 ? picked : home.newArrivals.slice(0, FALLBACK_PIECES).map((p, i) => piece(p, suggestGarment(p.name, null, i)));
  if (items.length === 0) return null;

  const cta = settings.ctaLabel?.trim() && settings.ctaHref ? { label: settings.ctaLabel.trim(), href: settings.ctaHref } : null;
  return (
    <ClothingRailHero
      items={items}
      hanger={options.hanger === "matte" ? "matte" : "wood"}
      autoplay={options.autoplay !== false}
      eyebrow={settings.eyebrow?.trim() || undefined}
      heading={settings.heading?.trim() || "New on the rail"}
      caption={settings.caption?.trim() || "Brush along the rail, choose a piece, lift it to see the back."}
      action={
        cta ? (
          <a
            href={cta.href}
            className="inline-flex rounded-full bg-ink px-5 py-2.5 text-sm font-medium text-paper shadow-sm outline-none transition-[transform,box-shadow] hover:-translate-y-px hover:shadow-md focus-visible:ring-2 focus-visible:ring-pipe focus-visible:ring-offset-2 motion-reduce:transition-none"
          >
            {cta.label}
          </a>
        ) : undefined
      }
    />
  );
}
