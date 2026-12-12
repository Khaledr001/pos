"use client";

import { Bell, ClipboardList, CreditCard, FileText, Palette, Settings, Shapes, type LucideIcon } from "lucide-react";
import { usePathname } from "next/navigation";
import type React from "react";
import { cn } from "@/lib/utils";
import { FolderTabs, folderPanel } from "@/components/ui/folder-tabs";

/**
 * The screens that shape the website, as tabs under the one "Website" entry in
 * the sidebar. One tab per job: everything about the shop's LOOK (theme,
 * colours, home page, menus, brand) lives under Design, which opens the visual
 * editor; it used to be spread over five tabs that all edited the same draft.
 *
 * `exact` keeps "Settings" (the section's landing page) from lighting up on
 * every other tab; `also` lights a tab for screens it covers (Leads is the
 * inbox of Forms).
 */
const TABS: readonly { href: string; label: string; icon: LucideIcon; exact?: boolean; also?: readonly string[] }[] = [
  { href: "/online-store", label: "Settings", icon: Settings, exact: true },
  { href: "/online-store/payments", label: "Payments", icon: CreditCard },
  { href: "/online-store/site", label: "Site type", icon: Shapes },
  { href: "/online-store/design", label: "Design", icon: Palette },
  { href: "/online-store/content", label: "Pages & banners", icon: FileText },
  { href: "/online-store/forms", label: "Forms & leads", icon: ClipboardList, also: ["/online-store/leads"] },
  { href: "/online-store/notifications", label: "Notifications", icon: Bell },
];

const under = (pathname: string, href: string) => pathname === href || pathname.startsWith(`${href}/`);
const isActive = (pathname: string, tab: (typeof TABS)[number]) =>
  tab.exact ? pathname === tab.href : under(pathname, tab.href) || (tab.also ?? []).some((href) => under(pathname, href));

/**
 * The tab bar for website configuration, and the panel its screens sit in.
 * Rendered once, by the section layout, so no screen has to remember it and
 * none is a dead end. It shows only on the configuration screens — orders,
 * listings, promo codes and the other day-to-day store screens have their own
 * sidebar entries, no tabs and no frame.
 *
 * Seven tabs do not fit every phone, so the strip scrolls sideways with a fade
 * on the edge that has more, and the current tab is scrolled into view on
 * arrival (both in FolderTabs).
 */
export function WebsiteFrame({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const current = TABS.find((t) => isActive(pathname, t));
  if (!current) return <>{children}</>;

  return (
    <div>
      <p className="mb-2 text-[13px] text-muted-foreground">Website</p>
      <FolderTabs
        label="Website settings"
        value={current.href}
        tabs={TABS.map((t) => ({ value: t.href, href: t.href, label: t.label, icon: t.icon }))}
      />
      <div className={cn("rounded-panel bg-card p-4 sm:p-6", folderPanel(current.href === TABS[0]!.href))}>{children}</div>
    </div>
  );
}
