import { DEFAULT_TENANT_SETTINGS, type RestaurantSettings, type SyncPricingInfo } from "@devsfleet/shared-types";
import { useEffect } from "react";
import { create } from "zustand";
import { hasBridge, posData, type PosTerminalConfig } from "../lib/pos-data.js";

/**
 * What the server last told this terminal about how the tenant prices, and
 * whether it runs the restaurant module.
 *
 * Kept in the main process's device_state (written on every pull) and read
 * here, so it survives a restart with the network down.
 */

/** How a till priced before the server sent its settings; the fallback for an older server. */
export const DEFAULT_PRICING: SyncPricingInfo = {
  taxMode: DEFAULT_TENANT_SETTINGS.tax.mode,
  decimals: DEFAULT_TENANT_SETTINGS.currency.decimals,
  defaultTaxRate: DEFAULT_TENANT_SETTINGS.tax.defaultRate,
  taxEnabled: DEFAULT_TENANT_SETTINGS.tax.enabled,
};

interface TerminalConfigState extends PosTerminalConfig {
  load: () => Promise<void>;
}

export const useTerminalConfig = create<TerminalConfigState>((set) => ({
  pricing: null,
  restaurant: null,
  async load() {
    const config = await posData.terminalConfig();
    set({ pricing: config.pricing, restaurant: config.restaurant });
  },
}));

export function pricingOf(config: PosTerminalConfig): SyncPricingInfo {
  return config.pricing ?? DEFAULT_PRICING;
}

/** The restaurant settings when the module is on for this tenant, else null. */
export function restaurantOf(config: PosTerminalConfig): RestaurantSettings | null {
  return config.restaurant?.enabled ? config.restaurant : null;
}

export function useRestaurant(): RestaurantSettings | null {
  return useTerminalConfig((s) => (s.restaurant?.enabled ? s.restaurant : null));
}

/**
 * Load on start, and again after every pull: a manager switching the module on
 * or changing the service charge reaches the till within one sync cycle.
 */
export function useTerminalConfigSync(): void {
  useEffect(() => {
    const load = useTerminalConfig.getState().load;
    void load();
    if (!hasBridge()) return;
    let lastPull: string | null = null;
    return window.devsfleet.sync.onStatusChange((status) => {
      if (status.lastPullAt && status.lastPullAt !== lastPull) {
        lastPull = status.lastPullAt;
        void load();
      }
    });
  }, []);
}
