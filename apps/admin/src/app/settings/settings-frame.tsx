"use client";

import { Building2, ReceiptText, Truck, UtensilsCrossed, type LucideIcon } from "lucide-react";
import { usePathname } from "next/navigation";
import type React from "react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth-context";
import { FolderTabs, folderPanel } from "@/components/ui/folder-tabs";
import { isRestaurantOnly, useRestaurantState } from "@/app/restaurant/restaurant-state";

type Tab = { href: string; label: string; icon: LucideIcon; exact?: boolean; when?: "retail" | "restaurant" };

/**
 * The settings screens as folder tabs under the one "Settings" entry in the
 * sidebar, the way Website works. `when` follows the business type: couriers
 * are a shop's concern, the restaurant tab exists only once it is one.
 */
const TABS: readonly Tab[] = [
  { href: "/settings", label: "Business & tax", icon: Building2, exact: true },
  { href: "/settings/einvoicing", label: "E-invoicing", icon: ReceiptText },
  { href: "/settings/couriers", label: "Couriers", icon: Truck, when: "retail" },
  { href: "/settings/restaurant", label: "Restaurant", icon: UtensilsCrossed, when: "restaurant" },
];

const isActive = (pathname: string, tab: Tab) =>
  tab.exact ? pathname === tab.href : pathname === tab.href || pathname.startsWith(`${tab.href}/`);

/** Rendered once, by the section layout, so every settings screen gets it. */
export function SettingsFrame({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { user } = useAuth();
  const restaurant = useRestaurantState(Boolean(user));
  const restaurantOnly = isRestaurantOnly(restaurant);

  // Presentation only, like the sidebar: a hidden tab's screen still opens by
  // its URL, and then its tab shows so the page is never a dead end.
  const tabs = TABS.filter(
    (t) =>
      isActive(pathname, t) ||
      (t.when === "retail" && !restaurantOnly) ||
      (t.when === "restaurant" && !!restaurant?.active) ||
      !t.when,
  );
  const current = tabs.find((t) => isActive(pathname, t));
  if (!current) return <>{children}</>;

  return (
    <div>
      <p className="mb-2 text-[13px] text-muted-foreground">Settings</p>
      <FolderTabs
        label="Settings"
        value={current.href}
        tabs={tabs.map((t) => ({ value: t.href, href: t.href, label: t.label, icon: t.icon }))}
      />
      <div className={cn("rounded-panel bg-card p-4 sm:p-6", folderPanel(current.href === tabs[0]!.href))}>{children}</div>
    </div>
  );
}
