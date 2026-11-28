import { NavAnchor } from "@/components/store/nav-anchor";
import { SocialLinkList } from "@/components/store/social-links";
import { getStore } from "@/lib/data";
import { copyrightLine, footerColumns } from "../shared";

/** A light, airy footer: the name large in the serif, then the shop's columns in small capitals. */
export async function AtelierFooter() {
  const store = await getStore();
  const { columns, legal } = footerColumns(store);
  const { navigation, theme, region } = store;
  return (
    <footer className="atelier-footer mt-24 border-t border-galv bg-paper text-steel">
      <div className="mx-auto max-w-7xl px-4 pb-10 pt-16">
        <div className="grid gap-12 lg:grid-cols-[1.4fr_repeat(3,1fr)]">
          <div className="space-y-4">
            <p className="atelier-footer-name text-ink">{store.name}</p>
            {store.tagline && <p className="max-w-[36ch] text-sm">{store.tagline}</p>}
            {navigation.footerNote && <p className="max-w-[36ch] text-sm">{navigation.footerNote}</p>}
            <SocialLinkList social={theme.social} className="text-ink" />
          </div>
          {columns.slice(0, 3).map((column) => (
            <div key={column.title}>
              <h2 className="atelier-eyebrow mb-4 text-ink">{column.title}</h2>
              <ul className="space-y-2 text-sm">
                {column.links.map((link) => (
                  <li key={`${link.label}-${link.href}`}>
                    <NavAnchor href={link.href} className="hover:text-ink">
                      {link.label}
                    </NavAnchor>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="mt-14 flex flex-col gap-3 border-t border-galv pt-6 text-xs sm:flex-row sm:items-center sm:justify-between">
          <p>
            {copyrightLine(store)}
            {store.trn && ` ${region.taxIdLabel} ${store.trn}.`}
          </p>
          <p className="flex flex-wrap gap-5">
            {legal.map((link) => (
              <NavAnchor key={`${link.label}-${link.href}`} href={link.href} className="hover:text-ink">
                {link.label}
              </NavAnchor>
            ))}
          </p>
        </div>
      </div>
    </footer>
  );
}
