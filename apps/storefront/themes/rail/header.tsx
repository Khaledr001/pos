import { Suspense } from "react";
import { AnnouncementBar } from "@/components/store/announcement-bar";
import { AccountButton, CartButton } from "@/components/store/header-actions";
import { MobileSearch } from "@/components/store/mobile-search";
import { NavAnchor } from "@/components/store/nav-anchor";
import { cn } from "@/lib/cn";
import { chromeData, Wordmark } from "../shared";

/**
 * A fashion floor's header: the shop's links on the left, the name in the
 * middle, search, account and bag on the right. One hairline, no shadow.
 */
export async function RailHeader() {
  const { store, links, menu, cta, options } = await chromeData();
  const { theme, features } = store;
  return (
    <>
      <AnnouncementBar announcement={theme.announcement} />
      <header className={cn("rail-header z-40 border-b border-ink/10 bg-sheet/90 backdrop-blur", theme.layout.stickyHeader ? "sticky top-0" : "relative")}>
        {/* On a phone the name takes what the menu and icons leave; on a desktop it sits dead centre. */}
        <div className="mx-auto grid max-w-7xl grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 px-4 py-3.5 lg:grid-cols-[1fr_auto_1fr]">
          <div className="flex items-center gap-1">
            {menu}
            <nav aria-label="Main" className="hidden lg:block">
              <ul className={cn("flex items-center gap-6", options.uppercaseNav !== false ? "rail-nav--caps" : "text-[15px]")}>
                {links.map((l) => (
                  <li key={`${l.label}-${l.href}`}>
                    <NavAnchor href={l.href} className="rail-link">
                      {l.label}
                    </NavAnchor>
                  </li>
                ))}
              </ul>
            </nav>
          </div>
          <Wordmark store={store} className="rail-wordmark min-w-0 max-w-full justify-self-center" imageClassName="h-8 w-auto max-w-40 object-contain" />
          <div className="flex items-center justify-end gap-0.5">
            {features.search && (
              <Suspense>
                <MobileSearch everywhere />
              </Suspense>
            )}
            {features.accounts && <AccountButton variant="icon" />}
            {features.cart && <CartButton variant="icon" />}
            {cta && (
              <NavAnchor href={cta.href} className="ml-2 hidden rounded-full bg-ink px-4 py-2 text-sm font-medium text-paper lg:inline-block">
                {cta.label}
              </NavAnchor>
            )}
          </div>
        </div>
      </header>
    </>
  );
}
