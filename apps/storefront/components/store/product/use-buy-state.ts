"use client";

import type { Money, PriceMap, PriceView, ProductDetail, VariantUnit } from "@devsfleet/storefront-client";
import { useQuery } from "@tanstack/react-query";
import { track } from "@/lib/analytics";
import { api } from "@/lib/api-browser";
import { useCartActions, useMe } from "@/lib/hooks/store";
import { useStoreConfig } from "@/lib/store-config";

type Variant = ProductDetail["variants"][number];

export interface ResolvedPrice {
  unit: VariantUnit | undefined;
  price: PriceView | undefined;
  tier: PriceView["tiers"][number] | undefined;
  /** What one unit costs at this quantity, VAT included. */
  unitPrice: Money | undefined;
  unitNet: Money | undefined;
}

/**
 * The one place a shown price is decided, for every way of buying on a
 * product page: a trade customer's own price list over the public price in
 * the page, then the quantity tier. Pure, so the buy box and the shoe page
 * can never disagree about what something costs.
 */
export function resolvePrice(variant: Variant, uom: string | undefined, qty: number, personal: PriceMap | undefined): ResolvedPrice {
  const unit = variant.units.find((u) => u.uom === uom) ?? variant.units[0];
  const price: PriceView | undefined = personal?.[variant.sku]?.find((u) => u.uom === unit?.uom)?.price ?? unit?.price ?? undefined;
  const tier = price ? [...price.tiers].reverse().find((t) => t.minQty <= qty) : undefined;
  return { unit, price, tier, unitPrice: tier?.unit ?? price?.unit, unitNet: tier?.unitNet ?? price?.unitNet };
}

/** Trade customers get their own prices; everyone else's are already in the page. */
export function usePersonalPrices(product: ProductDetail): PriceMap | undefined {
  const { data: me } = useMe();
  const { data } = useQuery({
    queryKey: ["prices", product.slug, me?.id],
    queryFn: () => api.get<PriceMap>(`/catalog/prices?skus=${product.variants.map((v) => v.sku).join(",")}`),
    enabled: me?.type === "TRADE",
  });
  return data;
}

/**
 * Put a variant in the cart. Resolves once the cart has it, and throws the
 * API's error otherwise, so a button can only say "added" when it was.
 */
export function useAddToCart(product: ProductDetail) {
  const { currency } = useStoreConfig();
  const { add } = useCartActions();
  const run = async (variant: Variant, uom: string | undefined, qty: number, unitPrice: Money | undefined) => {
    await add.mutateAsync({ variantId: variant.id, uom, quantity: qty });
    track("add_to_cart", {
      currency,
      // Analytics estimate only; never shown to the shopper.
      value: ((unitPrice?.fils ?? 0) * qty) / 100,
      items: [{ item_id: variant.sku, item_name: product.name, price: (unitPrice?.fils ?? 0) / 100, quantity: qty }],
    });
  };
  return { add: run, pending: add.isPending };
}

/** Everything a buy button needs for one variant, unit and quantity. */
export function useBuyState(product: ProductDetail, variant: Variant, uom: string | undefined, qty: number) {
  const personal = usePersonalPrices(product);
  const resolved = resolvePrice(variant, uom, qty, personal);
  const cart = useAddToCart(product);
  return {
    ...resolved,
    personal,
    out: variant.availability.label === "OUT_OF_STOCK",
    pending: cart.pending,
    add: () => cart.add(variant, resolved.unit?.uom, qty, resolved.unitPrice),
  };
}
