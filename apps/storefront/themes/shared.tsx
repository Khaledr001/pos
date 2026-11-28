import { resolveThemeOptions, type FooterColumn, type NavLink, type ThemeOptions } from "@devsfleet/shared-types";
import type { CategoryNode, StoreInfo } from "@devsfleet/storefront-client";
import Link from "next/link";
import { MobileMenu } from "@/components/store/dept-nav";
import { getCategories, getStore } from "@/lib/data";
import { whatsappLink } from "@/lib/format";
import { safeHref } from "@/lib/links";

/**
 * What every theme's header and footer is drawn from, read once per request.
 * Themes differ in layout, never in which links a site may show: the rules
 * about features (no cart on a catalogue, no search on a company site) live here.
 */
export async function chromeData(): Promise<{
  store: StoreInfo;
  categories: CategoryNode[];
  options: ThemeOptions;
  whatsappHref: string | null;
  cta: { label: string; href: string } | null;
  /** The shop's own header links, or sensible ones for a shop that set none. */
  links: NavLink[];
  menu: React.ReactNode;
}> {
  const [categories, store] = await Promise.all([getCategories(), getStore()]);
  const { navigation, features, site, theme } = store;
  const whatsappHref = store.whatsapp ? whatsappLink(store.whatsapp) : null;
  const cta = site.headerCta && safeHref(site.headerCta.href) && site.headerCta.label.trim() ? site.headerCta : null;
  const links: NavLink[] =
    navigation.header.length > 0
      ? navigation.header
      : [
          ...(features.products ? [{ label: "Shop", href: "/departments" }, { label: "Brands", href: "/brands" }] : []),
          { label: "Branches", href: "/branches" },
          { label: "Contact", href: "/contact" },
        ];
  const menu = (
    <MobileMenu
      categories={features.products ? categories : []}
      phone={store.phone}
      whatsappHref={whatsappHref}
      links={navigation.header}
      features={features}
      cta={cta}
      title={store.name}
    />
  );
  return { store, categories, options: resolveThemeOptions(theme.id, theme.options), whatsappHref, cta, links, menu };
}

/** The footer's link columns: the shop's own, or the built-in ones (only links the site actually has). */
export function footerColumns(store: StoreInfo): { columns: FooterColumn[]; legal: NavLink[] } {
  const { navigation, features } = store;
  const columns: FooterColumn[] =
    navigation.footerColumns.length > 0
      ? navigation.footerColumns
      : [
          {
            title: "Help",
            links: [...(features.tracking ? [{ label: "Track an order", href: "/track" }] : []), { label: "Contact us", href: "/contact" }],
          },
          {
            title: "Company",
            links: [
              { label: "About us", href: "/pages/about" },
              { label: "Branches & opening hours", href: "/branches" },
              ...(features.accounts ? [{ label: "Trade accounts", href: "/account/trade" }] : []),
            ],
          },
        ];
  const legal =
    navigation.legal.length > 0
      ? navigation.legal
      : [
          { label: "Privacy", href: "/pages/privacy" },
          { label: "Terms", href: "/pages/terms" },
        ];
  return { columns, legal };
}

export function copyrightLine(store: StoreInfo): string {
  const prices = store.features.prices ? ` Prices in ${store.currency} include ${store.region.taxLabel}.` : "";
  return `© ${new Date().getFullYear()} ${store.legalName || store.name}.${prices}`;
}

/** The shop's name as text, or its uploaded logo. Themes size and colour it with their own classes. */
export function Wordmark({ store, className, imageClassName }: { store: StoreInfo; className?: string; imageClassName?: string }) {
  return (
    <Link href="/" aria-label={`${store.name}, home`} className={className}>
      {store.logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- tenant-uploaded logo of unknown size
        <img src={store.logoUrl} alt="" className={imageClassName ?? "h-9 w-auto max-w-40 object-contain"} />
      ) : (
        <span className="wordmark">{store.name}</span>
      )}
    </Link>
  );
}
