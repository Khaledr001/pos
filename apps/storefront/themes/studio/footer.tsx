import { NavAnchor } from "@/components/store/nav-anchor";
import { SocialLinkList } from "@/components/store/social-links";
import { getStore } from "@/lib/data";
import { copyrightLine, footerColumns } from "../shared";

/** A sign-off rather than a sitemap: the name large, the links in one line, the small print under it. */
export async function StudioFooter() {
  const store = await getStore();
  const { columns, legal } = footerColumns(store);
  const links = columns.flatMap((c) => c.links);
  return (
    <footer className="studio-footer mt-24 border-t border-galv">
      <div className="mx-auto max-w-7xl px-4 py-14">
        <div className="flex flex-col gap-8 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="studio-footer-name">{store.name}</p>
            {(store.navigation.footerNote || store.tagline) && (
              <p className="mt-2 max-w-[44ch] text-steel">{store.navigation.footerNote || store.tagline}</p>
            )}
          </div>
          <SocialLinkList social={store.theme.social} className="text-ink" />
        </div>
        <ul className="mt-10 flex flex-wrap gap-x-7 gap-y-2 text-[15px]">
          {links.map((link) => (
            <li key={`${link.label}-${link.href}`}>
              <NavAnchor href={link.href} className="studio-link">
                {link.label}
              </NavAnchor>
            </li>
          ))}
        </ul>
        <div className="mt-10 flex flex-col gap-2 text-xs text-steel sm:flex-row sm:justify-between">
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
