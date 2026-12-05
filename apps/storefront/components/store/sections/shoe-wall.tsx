import type { HomeSectionSettings, ThemeOptions } from "@devsfleet/shared-types";
import type { HomeData, ProductCard } from "@devsfleet/storefront-client";
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { cn } from "@/lib/cn";
import { safeImageSrc } from "@/lib/links";
import { SectionFrame } from "./section-header";
import { ShoeQuickViewProvider, QuickViewLink } from "./shoe-quick-view";
import { ShoeTilt } from "./shoe-tilt";

/** A wall with nothing picked shows this many of the newest products. */
const FALLBACK_SHOES = 8;

/**
 * Footwear the way a shoe shop shows it: each pair in its own lit cubby on
 * the wall, standing on a ledge with a shelf label under it. Hovering lifts
 * the pair toward you, choosing it opens the product. On a phone the wall is
 * one row you swipe along.
 *
 * Any product photo works: a white-background shot melts into a light
 * cubby, anything else is framed by it, and a product with no photo gets a
 * drawn shoe rather than an empty box. It is a plain list of links for a
 * keyboard or a screen reader; a plain click opens the pair in a quick view
 * (the theme's `sneakerQuickView`, on unless a theme turns it off).
 */
export function ShoeWall({
  id,
  settings,
  products,
  home,
  options,
}: {
  id: string;
  settings: HomeSectionSettings["shoe_wall"];
  products: Record<string, ProductCard>;
  home: HomeData;
  options?: ThemeOptions;
}) {
  const picked = (settings.productIds ?? []).map((pid) => products[pid]).filter((p): p is ProductCard => !!p);
  const shoes = picked.length > 0 ? picked : home.newArrivals.slice(0, FALLBACK_SHOES);
  if (shoes.length === 0) return null;
  const dark = settings.shelfTone === "dark";
  const heading = `shoe-wall-${id}`;
  const link = settings.ctaLabel?.trim() && settings.ctaHref ? { label: settings.ctaLabel.trim(), href: settings.ctaHref } : null;

  return (
    <SectionFrame>
      <section className={cn("shoe-wall mt-14", dark ? "shoe-wall--dark" : "shoe-wall--light")} aria-labelledby={heading}>
        <header className="shoe-wall__head">
          <div>
            <h2 id={heading} className="text-3xl">
              {settings.title?.trim() || "The shoe wall"}
            </h2>
            {settings.subtitle?.trim() && <p className="shoe-wall__subtitle">{settings.subtitle.trim()}</p>}
          </div>
          {link && (
            <Link href={link.href} className="shoe-wall__more">
              {link.label} <ArrowRight className="size-4" aria-hidden />
            </Link>
          )}
        </header>
        <ShoeQuickViewProvider enabled={options?.sneakerQuickView !== false}>
        <ul className="shoe-wall__grid">
          {shoes.map((shoe, index) => {
            const src = safeImageSrc(shoe.image?.url);
            const price = shoe.fromPrice?.formatted;
            return (
              <li key={shoe.id} className="shoe-wall__bay">
                <QuickViewLink
                  slug={shoe.slug}
                  className="shoe-wall__link"
                  aria-label={[shoe.name, price, shoe.inStock ? null : "sold out"].filter(Boolean).join(", ")}
                >
                  <span className="shoe-wall__niche">
                    <span aria-hidden className="shoe-wall__spot" />
                    <ShoeTilt>
                      {src ? (
                        // eslint-disable-next-line @next/next/no-img-element -- the shop's own product photo, any size
                        <img src={src} alt="" loading={index < 4 ? "eager" : "lazy"} decoding="async" className="shoe-wall__shoe" />
                      ) : (
                        <ShoeOutline />
                      )}
                    </ShoeTilt>
                    <span aria-hidden className="shoe-wall__shadow" />
                    {!shoe.inStock && <span className="shoe-wall__sold">Sold out</span>}
                  </span>
                  <span aria-hidden className="shoe-wall__ledge" />
                  <span aria-hidden className="shoe-wall__label">
                    <span className="shoe-wall__name">{shoe.name}</span>
                    {price && <span className="shoe-wall__price">{price}</span>}
                  </span>
                </QuickViewLink>
              </li>
            );
          })}
        </ul>
        </ShoeQuickViewProvider>
      </section>
    </SectionFrame>
  );
}

/** A trainer in outline, for a product with no photo yet: the cubby still reads as a shoe, not a missing image. */
function ShoeOutline() {
  return (
    <svg viewBox="0 0 160 90" aria-hidden className="shoe-wall__shoe shoe-wall__shoe--drawn" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M10 66c0-9 5-14 12-16l22-6c6-2 10-7 13-13l5-10c2-4 7-5 10-2 6 6 13 9 22 9 6 0 10 4 13 9l6 11c4 6 10 9 19 11 8 2 13 7 13 14v4c0 4-3 7-7 7H17c-4 0-7-3-7-7z" />
      <path d="M10 70h141" />
      <path d="M66 32l8 6M60 41l8 6M54 49l8 5" />
      <path d="M96 30c3 10 1 20-6 28" opacity="0.5" />
    </svg>
  );
}
