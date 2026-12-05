import "server-only";
import { DEFAULT_THEME_ID, type ThemeId } from "@devsfleet/shared-types";
import { Footer } from "@/components/store/footer";
import { Header } from "@/components/store/header";
import { ProductCard } from "@/components/store/product-card";
import { AtelierFooter } from "./atelier/footer";
import { AtelierHeader } from "./atelier/header";
import { AtelierHero } from "./atelier/hero";
import { AtelierProductCard } from "./atelier/product-card";
import { BazaarFooter } from "./bazaar/footer";
import { BazaarHeader } from "./bazaar/header";
import { BazaarProductCard, bazaarGrid } from "./bazaar/product-card";
import { RailFooter } from "./rail/footer";
import { RailHeader } from "./rail/header";
import { RailProductCard, railGrid } from "./rail/product-card";
import { railProductHero } from "./rail/product-hero";
import { StudioFooter } from "./studio/footer";
import { StudioHeader } from "./studio/header";
import { StudioProductCard, studioGrid } from "./studio/product-card";
import type { ThemeKit } from "./types";

/**
 * Every theme this build ships. Foundry is the design the storefront launched
 * with, and is also the fallback: a stored theme id this build does not know
 * draws as Foundry rather than failing the page.
 */
const KITS: Record<ThemeId, ThemeKit> = {
  foundry: {
    Header,
    Footer,
    ProductCard: ({ product, priority }) => ProductCard({ product, priority }),
  },
  atelier: {
    Header: AtelierHeader,
    Footer: AtelierFooter,
    ProductCard: AtelierProductCard,
    gridClass: () => "grid grid-cols-2 gap-x-4 gap-y-10 sm:gap-x-6 md:grid-cols-3",
    Hero: AtelierHero,
  },
  bazaar: {
    Header: BazaarHeader,
    Footer: BazaarFooter,
    ProductCard: BazaarProductCard,
    gridClass: bazaarGrid,
  },
  studio: {
    Header: StudioHeader,
    Footer: StudioFooter,
    ProductCard: StudioProductCard,
    gridClass: studioGrid,
  },
  rail: {
    Header: RailHeader,
    Footer: RailFooter,
    ProductCard: RailProductCard,
    gridClass: railGrid,
    ProductHero: railProductHero,
  },
};

export function themeKit(id: ThemeId | undefined): ThemeKit {
  return (id && KITS[id]) || KITS[DEFAULT_THEME_ID];
}
