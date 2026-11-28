import { Suspense } from "react";
import { AnnouncementBar } from "@/components/store/announcement-bar";
import { AccountButton, CartButton } from "@/components/store/header-actions";
import { MobileSearch } from "@/components/store/mobile-search";
import { NavAnchor } from "@/components/store/nav-anchor";
import { cn } from "@/lib/cn";
import { chromeData, Wordmark } from "../shared";

/**
 * A showroom header: menu links on the left, the name centred in the serif,
 * quiet icons on the right. No department bar and no search box in the bar;
 * a showroom is browsed, and search is one tap away.
 *
 * With `overlayHeader`, a home page that opens on a photo hero draws this
 * header transparent over the photo (themes.css, keyed off the hero's class).
 */
export async function AtelierHeader() {
  const { store, links, menu, cta, options } = await chromeData();
  const { theme, features } = store;
  return (
    <>
      <AnnouncementBar announcement={theme.announcement} />
      <header
        className={cn(
          "atelier-header z-40 border-b border-galv bg-paper text-ink",
          theme.layout.stickyHeader ? "sticky top-0" : "relative",
        )}
        data-overlay={options.overlayHeader ? "allowed" : undefined}
      >
        <div className="mx-auto grid max-w-7xl grid-cols-[1fr_auto_1fr] items-center gap-4 px-4 py-3 lg:py-5">
          <nav aria-label="Main" className="flex items-center">
            {menu}
            <ul className={cn("hidden items-center gap-7 text-[13px] lg:flex", options.uppercaseNav && "uppercase tracking-[0.16em]")}>
              {links.map((l) => (
                <li key={`${l.label}-${l.href}`}>
                  <NavAnchor href={l.href} className="atelier-link">
                    {l.label}
                  </NavAnchor>
                </li>
              ))}
            </ul>
          </nav>
          <Wordmark store={store} className="atelier-wordmark text-center" />
          <div className="flex items-center justify-end gap-0.5">
            {cta && (
              <NavAnchor
                href={cta.href}
                className={cn("atelier-cta mr-2 hidden border border-current px-4 py-2 text-[13px] lg:inline-block", options.uppercaseNav && "uppercase tracking-[0.14em]")}
              >
                {cta.label}
              </NavAnchor>
            )}
            {features.search && (
              <Suspense>
                <MobileSearch everywhere />
              </Suspense>
            )}
            {features.accounts && <AccountButton variant="icon" />}
            {features.cart && <CartButton variant="icon" />}
          </div>
        </div>
      </header>
    </>
  );
}
