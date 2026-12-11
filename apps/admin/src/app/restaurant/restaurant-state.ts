"use client";

import { useEffect, useSyncExternalStore } from "react";
import type { RestaurantSettings } from "@devsfleet/shared-types";
import { api } from "@/lib/api-client";

/** What GET /restaurant/settings answers. */
export interface RestaurantSettingsView {
  settings: RestaurantSettings;
  /** The tenant's plan has the restaurant module. */
  planIncludes: boolean;
  /** Switched on and in the plan: the menus and tills show it. */
  active: boolean;
}

/** An option group as GET /restaurant/modifier-groups lists it. */
export interface ModifierGroup {
  id: string;
  name: string;
  minSelect: number;
  maxSelect: number;
  isActive: boolean;
  sortOrder: number;
  /** Dishes that offer it. */
  productCount: number;
  modifiers: Array<{ id: string; name: string; priceDelta: string; isActive: boolean; sortOrder: number }>;
}

export interface RestaurantState {
  planIncludes: boolean;
  active: boolean;
  /** Keep the retail tools in view; see `RestaurantSettings.retailTools`. */
  retailTools: boolean;
}

const CACHE_KEY = "devsfleet_restaurant_state";

/**
 * Whether this tenant has the restaurant module, for the sidebar and the
 * product screen. Same shape as the site mode: outside React state so the
 * settings screen updates the sidebar the moment it saves, and cached for the
 * session so a reload doesn't make the menu jump.
 *
 * Unlike the site mode, "not known yet" hides: a retail business must never
 * see a restaurant menu flash past.
 */
let current: RestaurantState | null | undefined;
let requested = false;
const listeners = new Set<() => void>();

function read(): RestaurantState | null {
  if (current !== undefined) return current;
  try {
    const stored = sessionStorage.getItem(CACHE_KEY);
    // `?? false`: a state cached before the field existed reads as the default.
    const parsed = stored ? (JSON.parse(stored) as Partial<RestaurantState>) : null;
    current = parsed ? { planIncludes: !!parsed.planIncludes, active: !!parsed.active, retailTools: parsed.retailTools ?? false } : null;
  } catch {
    current = null;
  }
  return current;
}

export function setKnownRestaurantState(state: RestaurantState | null): void {
  current = state;
  try {
    if (state) sessionStorage.setItem(CACHE_KEY, JSON.stringify(state));
    else sessionStorage.removeItem(CACHE_KEY);
  } catch {
    // Storage can be blocked; the in-memory value still works.
  }
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/**
 * A restaurant and nothing else: the retail-only screens stay out of its menus.
 * Presentation only — every screen still works for whoever opens it.
 */
export function isRestaurantOnly(state: RestaurantState | null): boolean {
  return !!state?.active && !state.retailTools;
}

/**
 * Read from `GET /tenant`, which every signed-in user may call, rather than
 * the restaurant settings route, which needs `settings:read`: a cashier has to
 * see the restaurant menus too. `enabled` is false until there is a session.
 */
export function useRestaurantState(enabled: boolean): RestaurantState | null {
  const state = useSyncExternalStore(subscribe, read, () => null);
  useEffect(() => {
    if (!enabled || requested) return;
    requested = true;
    api
      .get<{ settings: { restaurant?: RestaurantSettings }; plan?: { features?: { restaurant?: boolean } } }>("/tenant")
      .then((tenant) => {
        const planIncludes = !!tenant.plan?.features?.restaurant;
        const restaurant = tenant.settings.restaurant;
        setKnownRestaurantState({
          planIncludes,
          active: planIncludes && !!restaurant?.enabled,
          retailTools: restaurant?.retailTools ?? false,
        });
      })
      .catch(() => {
        // Not fatal and worth another try on the next screen.
        requested = false;
      });
  }, [enabled]);
  return state;
}
