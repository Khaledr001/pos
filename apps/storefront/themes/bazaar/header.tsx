import { Phone } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { AnnouncementBar } from "@/components/store/announcement-bar";
import { DeptNav } from "@/components/store/dept-nav";
import { AccountButton, CartButton } from "@/components/store/header-actions";
import { MobileSearch } from "@/components/store/mobile-search";
import { NavAnchor } from "@/components/store/nav-anchor";
import { SearchBox } from "@/components/store/search-box";
import { cn } from "@/lib/cn";
import { chromeData, Wordmark } from "../shared";

/**
 * A big-catalogue header: one coloured bar with the name, a search box as wide
 * as the page allows, and account and cart; then the department menu. Built
 * for shoppers who arrive knowing what they want and type it.
 */
export async function BazaarHeader() {
  const { store, categories, menu, cta, options, whatsappHref } = await chromeData();
  const { theme, features, navigation } = store;
  const onInk = options.searchBar === "ink";
  return (
    <>
      <AnnouncementBar announcement={theme.announcement} />
      <header className={cn("bazaar-header z-40 bg-paper", theme.layout.stickyHeader ? "sticky top-0" : "relative")}>
        <div className="hidden border-b border-galv text-xs text-steel md:block">
          <div className="mx-auto flex max-w-7xl items-center justify-end gap-5 px-4 py-1.5">
            {store.phone && (
              <a href={`tel:${store.phone.replace(/\s/g, "")}`} className="inline-flex items-center gap-1.5 hover:text-ink">
                <Phone className="size-3.5" aria-hidden /> {store.phone}
              </a>
            )}
            {whatsappHref && (
              <a href={whatsappHref} target="_blank" rel="noopener" className="hover:text-ink">
                WhatsApp
              </a>
            )}
            {features.tracking && (
              <Link href="/track" className="hover:text-ink">
                Track an order
              </Link>
            )}
            <Link href="/branches" className="hover:text-ink">
              Branches
            </Link>
          </div>
        </div>
        <div className={cn("bazaar-bar text-white", onInk ? "bg-ink" : "bg-pipe")}>
          <div className="mx-auto flex max-w-7xl items-center gap-2 px-4 py-2.5 sm:gap-4 sm:py-3">
            <div className="bazaar-on-bar">{menu}</div>
            <Wordmark store={store} className="bazaar-wordmark shrink-0" imageClassName="h-9 w-auto max-w-36 rounded-[var(--radius-tag)] bg-white/95 object-contain p-1" />
            {features.search && (
              <Suspense fallback={<div className="hidden h-11 flex-1 md:block" />}>
                <SearchBox revealOnScroll fly className="bazaar-search mx-auto hidden max-w-3xl flex-1 md:block" />
              </Suspense>
            )}
            <div className="bazaar-on-bar ml-auto flex items-center md:ml-0">
              {features.search && (
                <Suspense>
                  <MobileSearch />
                </Suspense>
              )}
              {features.accounts && <AccountButton />}
              {features.cart && <CartButton />}
              {cta && (
                <NavAnchor href={cta.href} className="ml-2 hidden rounded-[var(--radius-tag)] bg-brass px-4 py-2.5 text-sm font-semibold text-ink lg:inline-block">
                  {cta.label}
                </NavAnchor>
              )}
            </div>
          </div>
        </div>
        {features.products ? (
          <DeptNav categories={categories} links={navigation.header} showTrade={features.accounts} />
        ) : (
          navigation.header.length > 0 && (
            <nav aria-label="Main" className="hidden border-b border-galv lg:block">
              <ul className="mx-auto flex max-w-7xl gap-6 px-4 py-2.5 text-sm font-medium">
                {navigation.header.map((l) => (
                  <li key={`${l.label}-${l.href}`}>
                    <NavAnchor href={l.href} className="hover:text-pipe">
                      {l.label}
                    </NavAnchor>
                  </li>
                ))}
              </ul>
            </nav>
          )
        )}
      </header>
    </>
  );
}
