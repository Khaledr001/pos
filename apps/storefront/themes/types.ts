import type { HomeSectionSettings, ThemeOptions } from "@devsfleet/shared-types";
import type { HomeData, ProductCard, ProductDetail, StoreInfo } from "@devsfleet/storefront-client";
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
 * things around it and restyle it, but there is one implementation of it. A
 * theme's product hero buys through that same implementation (use-buy-state),
 * so it can draw a product differently but never price or sell it differently.
 */
export interface ThemeKit {
  Header: () => Promise<ReactNode>;
  Footer: () => Promise<ReactNode>;
  ProductCard: (props: { product: ProductCard; priority?: boolean; options: ThemeOptions }) => ReactNode;
  /** The product grid's columns; the base grid when absent. */
  gridClass?: (options: ThemeOptions) => string;
  /** Replaces the hero section; the base hero when absent. */
  Hero?: (props: ThemeHeroProps) => ReactNode;
  /** Replaces the top of a product page (photos and buy box) for the products it matches. */
  ProductHero?: ThemeProductHero;
}

export interface ThemeProductHero {
  matches: (product: ProductDetail, options: ThemeOptions) => boolean;
  Component: (props: { product: ProductDetail; options: ThemeOptions }) => ReactNode;
}
