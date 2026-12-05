import { NavAnchor } from "@/components/store/nav-anchor";
import { SocialLinkList } from "@/components/store/social-links";
import { getStore } from "@/lib/data";
import { copyrightLine, footerColumns } from "../shared";

/** Link columns under a hairline, then the shop's name set very large across the page, like a label. */
export async function RailFooter() {
  const store = await getStore();
  const { columns, legal } = footerColumns(store);
  return (
    <footer className="rail-footer mt-24 border-t border-ink/10">
      <div className="mx-auto max-w-7xl px-4 pt-14">
        <div className="flex flex-wrap gap-x-16 gap-y-10">
          <div className="basis-full lg:basis-80">
            {(store.navigation.footerNote || store.tagline) && <p className="max-w-[36ch] text-steel">{store.navigation.footerNote || store.tagline}</p>}
            <SocialLinkList social={store.theme.social} className="mt-5 text-ink" />
          </div>
          {columns.map((column) => (
            <div key={column.title} className="min-w-36">
              <h2 className="rail-eyebrow">{column.title}</h2>
              <ul className="mt-4 space-y-2 text-[15px]">
                {column.links.map((link) => (
                  <li key={`${link.label}-${link.href}`}>
                    <NavAnchor href={link.href} className="rail-link">
                      {link.label}
                    </NavAnchor>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <p aria-hidden className="rail-footer-name mt-16">
          {store.name}
        </p>
        <div className="flex flex-col gap-2 border-t border-ink/10 py-6 text-xs text-steel sm:flex-row sm:justify-between">
          <p>
            {copyrightLine(store)}
            {store.trn && ` ${store.region.taxIdLabel} ${store.trn}.`}
          </p>
          <p className="flex gap-4">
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
