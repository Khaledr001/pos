import type { HomeSectionSettings, ThemeOptions } from "@devsfleet/shared-types";
import type { HomeData, ProductCard, StoreInfo } from "@devsfleet/storefront-client";
import type { ReactNode } from "react";

export interface ThemeHeroProps {
  settings: HomeSectionSettings["hero"];
  home: HomeData;
  store: StoreInfo;
  options: ThemeOptions;
  /** The hero is the first thing on the page, so a theme may lay its header over it. */
  first: boolean;
}

/**
 * What a theme replaces. Everything else on the page — the sections it does
 * not redraw, the product page, cart, checkout, account — is the shared base,
 * styled through the theme's CSS variables and its stylesheet (themes.css).
 *
 * The money path (buy box, cart, checkout) is never a slot: a theme can move
 * things around it and restyle it, but there is one implementation of it.
 */
export interface ThemeKit {
  Header: () => Promise<ReactNode>;
  Footer: () => Promise<ReactNode>;
  ProductCard: (props: { product: ProductCard; priority?: boolean; options: ThemeOptions }) => ReactNode;
  /** The product grid's columns; the base grid when absent. */
  gridClass?: (options: ThemeOptions) => string;
  /** Replaces the hero section; the base hero when absent. */
  Hero?: (props: ThemeHeroProps) => ReactNode;
}
