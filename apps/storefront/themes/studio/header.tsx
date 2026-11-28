import { Suspense } from "react";
import { AnnouncementBar } from "@/components/store/announcement-bar";
import { AccountButton, CartButton } from "@/components/store/header-actions";
import { MobileSearch } from "@/components/store/mobile-search";
import { NavAnchor } from "@/components/store/nav-anchor";
import { cn } from "@/lib/cn";
import { chromeData, Wordmark } from "../shared";

/** One slim row: the name, the shop's links, and icons. A hairline under it, no shadow, nothing else. */
export async function StudioHeader() {
  const { store, links, menu, cta, options } = await chromeData();
  const { theme, features } = store;
  const centered = options.centeredNav === true;
  return (
    <>
      <AnnouncementBar announcement={theme.announcement} />
      <header className={cn("studio-header z-40 border-b border-galv bg-paper/95 backdrop-blur", theme.layout.stickyHeader ? "sticky top-0" : "relative")}>
        <div className={cn("mx-auto flex max-w-7xl items-center gap-2 px-4 py-3", centered && "lg:grid lg:grid-cols-[1fr_auto_1fr]")}>
          <div className="flex items-center gap-1">
            {menu}
            <Wordmark store={store} className="studio-wordmark" imageClassName="h-8 w-auto max-w-36 object-contain" />
          </div>
          <nav aria-label="Main" className={cn("hidden lg:block", !centered && "ml-10")}>
            <ul className="flex items-center gap-7 text-[15px]">
              {links.map((l) => (
                <li key={`${l.label}-${l.href}`}>
                  <NavAnchor href={l.href} className="studio-link">
                    {l.label}
                  </NavAnchor>
                </li>
              ))}
            </ul>
          </nav>
          <div className="ml-auto flex items-center justify-end gap-0.5">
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
