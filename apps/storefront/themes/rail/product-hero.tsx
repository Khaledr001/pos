import { LazySneakerHero } from "@/components/store/product/sneaker-hero/lazy";
import type { ThemeProductHero } from "../types";
import { isFootwear } from "./footwear";

/** Rail draws the shop's footwear with the shoe page; everything else keeps the standard product page. */
export const railProductHero: ThemeProductHero = {
  matches: isFootwear,
  Component: ({ product }) => <LazySneakerHero product={product} heading="h1" />,
};
