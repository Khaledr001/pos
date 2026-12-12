"use client";

import type { Permission } from "@devsfleet/shared-types";
import React, { useState, useEffect } from "react";
import { usePathname } from "next/navigation";
import { RequireAuth } from "@/lib/require-auth";
import { Sidebar } from "./sidebar";
import { Header } from "./header";
import { ImpersonationBanner } from "./impersonation-banner";
import { cn } from "@/lib/utils";

/**
 * What each area of the admin panel needs, in one place.
 *
 * Deliberately a map rather than a wrapper on each page: this is the whole
 * authorisation surface of the panel, reviewable at a glance, and a page added
 * without an entry is still guarded — it just requires nothing beyond being
 * signed in, which is the safe default here because the API refuses the data
 * regardless. The map matches by prefix, so nested routes inherit.
 */
const ROUTE_PERMISSIONS: Array<[string, Permission]> = [
  ["/users", "user:read"],
  ["/settings", "settings:read"],
  ["/branches", "branch:read"],
  ["/products", "product:read"],
  ["/categories", "product:read"],
  ["/brands", "product:read"],
  ["/inventory", "inventory:read"],
  ["/stock-take", "inventory:read"],
  ["/serials", "inventory:read"],
  ["/expenses", "expense:read"],
  ["/cash-drawers", "day_close:read"],
  ["/customers", "customer:read"],
  ["/suppliers", "supplier:read"],
  ["/sales", "sale:read"],
  ["/einvoicing", "sale:read"],
  ["/sell", "sale:create"],
  ["/quotations", "quotation:read"],
  ["/reports", "report:read"],
  ["/whatsapp", "whatsapp:read"],
  ["/devices", "branch:read"],
  ["/roles", "role:write"],
  ["/audit-log", "audit:read"],
  ["/day-close", "day_close:read"],
  ["/transfers", "transfer:read"],
  ["/purchases", "purchase:read"],
  // Throwing food away is a stock write-off, not menu work: a head chef may do it.
  ["/restaurant/waste", "inventory:adjust"],
  ["/restaurant/reports", "report:read"],
  ["/restaurant", "restaurant:manage"],
  // Order matters: the first matching prefix wins, so the online store's
  // specific screens come before its overview.
  ["/online-store/orders", "order:read"],
  ["/online-store/quotes", "order:read"],
  ["/online-store/stock-alerts", "product:read"],
  ["/online-store/reviews", "storefront:read"],
  ["/online-store/trade", "customer:read"],
  ["/online-store", "storefront:read"],
];

function permissionFor(pathname: string): Permission | undefined {
  return ROUTE_PERMISSIONS.find(([prefix]) => pathname.startsWith(prefix))?.[1];
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  // Close mobile sidebar automatically on navigation
  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  // /login, and the design preview, which draws its own shell from sample data.
  if (pathname === "/login" || pathname.startsWith("/design-preview")) {
    return <>{children}</>;
  }

  const permission = permissionFor(pathname);
  const isPlatformRoute = pathname.startsWith("/platform");

  return (
    <div className="flex min-h-dvh w-full flex-col bg-background">
      {/* First stop for a keyboard: past the sidebar's forty-odd links. */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[100] focus:rounded-full focus:bg-raised focus:px-4 focus:py-2.5 focus:text-sm focus:font-medium focus:text-foreground focus:shadow-pop focus:outline-none focus:ring-[3px] focus:ring-ring/40"
      >
        Skip to content
      </a>

      {/* Impersonation Banner spanning 100% full viewport width across sidebar and content */}
      <ImpersonationBanner />

      <div className="flex flex-1 w-full">
        {/* Responsive Sidebar */}
        <Sidebar
          collapsed={collapsed}
          onToggle={() => setCollapsed(!collapsed)}
          mobileOpen={mobileOpen}
          onMobileClose={() => setMobileOpen(false)}
        />

        {/* Main Content Area */}
        <div
          className={cn(
            "flex flex-1 flex-col min-w-0 w-full transition-all duration-300 ease-in-out",
            collapsed ? "lg:pl-20" : "lg:pl-60",
            "pl-0",
          )}
        >
          <Header onOpenMobileMenu={() => setMobileOpen(true)} />

          <main id="main-content" tabIndex={-1} className="flex-1 px-3 pb-6 pt-1 sm:px-4 md:px-6 min-w-0 max-w-full focus:outline-none">
            <RequireAuth
              platformOnly={isPlatformRoute}
              {...(permission ? { permission } : {})}
            >
              {children}
            </RequireAuth>
          </main>
        </div>
      </div>
    </div>
  );
}
