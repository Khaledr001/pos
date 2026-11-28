import { BadgePercent, PackageCheck, Store, Truck } from "lucide-react";
import Link from "next/link";
import { NavAnchor } from "@/components/store/nav-anchor";
import { SocialLinkList } from "@/components/store/social-links";
import { getCategories, getStore } from "@/lib/data";
import { busiestFirst, displayName } from "@/lib/format";
import { resolveThemeOptions } from "@devsfleet/shared-types";
import { copyrightLine, footerColumns } from "../shared";

/**
 * A dark footer with the busiest departments as a column, under an optional
 * strip of what the shop offers (delivery, pickup, trade prices) — each item
 * only when the site really offers it.
 */
export async function BazaarFooter() {
  const [store, categories] = await Promise.all([getStore(), getCategories()]);
  const options = resolveThemeOptions(store.theme.id, store.theme.options);
  const { columns, legal } = footerColumns(store);
  const { features, navigation, theme, region } = store;
  const services = [
    features.checkout && { icon: Truck, title: "Delivery", text: `Across ${region.zones.length > 1 ? `${region.zones.length} ${region.zoneLabel.toLowerCase()}s` : "the area"}` },
    features.checkout && { icon: Store, title: "Store pickup", text: "Order online, collect at a branch" },
    features.accounts && { icon: BadgePercent, title: "Trade prices", text: "Apply for a trade account" },
    features.tracking && { icon: PackageCheck, title: "Track orders", text: "And download your tax invoice" },
  ].filter((s): s is { icon: typeof Truck; title: string; text: string } => !!s);

  return (
    <footer className="mt-16">
      {options.serviceStrip && services.length > 0 && (
        <div className="border-t border-galv bg-paper">
          <ul className="mx-auto grid max-w-7xl gap-4 px-4 py-6 sm:grid-cols-2 lg:grid-cols-4">
            {services.map(({ icon: Icon, title, text }) => (
              <li key={title} className="flex items-center gap-3">
                <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-[var(--radius-tag)] bg-pipe-tint text-pipe">
                  <Icon className="size-5" aria-hidden />
                </span>
                <span>
                  <span className="block text-sm font-semibold">{title}</span>
                  <span className="block text-xs text-steel">{text}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="bg-ink text-white/75">
        <div className="mx-auto grid max-w-7xl gap-10 px-4 py-12 sm:grid-cols-2 lg:grid-cols-[1.3fr_repeat(3,1fr)]">
          <div className="space-y-2 text-sm">
            <p className="text-xl font-semibold text-white">{store.name}</p>
            {navigation.footerNote && <p>{navigation.footerNote}</p>}
            {store.address && <p>{store.address}</p>}
            {store.phone && <p>{store.phone}</p>}
            {store.email && (
              <a href={`mailto:${store.email}`} className="block hover:text-white">
                {store.email}
              </a>
            )}
            <SocialLinkList social={theme.social} className="pt-2 text-white" />
          </div>
          {features.products && (
            <div>
              <h2 className="mb-3 text-base text-white">Departments</h2>
              <ul className="space-y-1.5 text-sm">
                {busiestFirst(categories)
                  .slice(0, 8)
                  .map((c) => (
                    <li key={c.slug}>
                      <Link href={`/category/${c.slug}`} className="hover:text-white">
                        {displayName(c.name)}
                      </Link>
                    </li>
                  ))}
                <li className="pt-1">
                  <Link href="/departments" className="font-semibold text-white hover:underline">
                    All departments
                  </Link>
                </li>
              </ul>
            </div>
          )}
          {columns.slice(0, features.products ? 2 : 3).map((column) => (
            <div key={column.title}>
              <h2 className="mb-3 text-base text-white">{column.title}</h2>
              <ul className="space-y-1.5 text-sm">
                {column.links.map((link) => (
                  <li key={`${link.label}-${link.href}`}>
                    <NavAnchor href={link.href} className="hover:text-white">
                      {link.label}
                    </NavAnchor>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="border-t border-white/10">
          <div className="mx-auto flex max-w-7xl flex-col gap-2 px-4 py-4 text-xs text-white/60 sm:flex-row sm:justify-between">
            <p>
              {copyrightLine(store)}
              {store.trn && ` ${region.taxIdLabel} ${store.trn}.`}
            </p>
            <p className="flex gap-4">
              {legal.map((link) => (
                <NavAnchor key={`${link.label}-${link.href}`} href={link.href} className="hover:text-white">
                  {link.label}
                </NavAnchor>
              ))}
            </p>
          </div>
        </div>
      </div>
    </footer>
  );
}
