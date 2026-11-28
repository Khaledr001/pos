"use client";

import React, { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronUp, Plus, Trash2 } from "lucide-react";
import { MAX_FOOTER_COLUMNS, MAX_NAV_LINKS, NAV_HREF, type FooterColumn, type NavLink, type StorefrontNavigation } from "@devsfleet/shared-types";
import { useAuth } from "@/lib/auth-context";
import { api } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, textareaClass } from "../shared";

interface PageRow {
  slug: string;
  title: string;
  kind: string;
  isPublished: boolean;
}

const BUILT_IN: NavLink[] = [
  { label: "All departments", href: "/departments" },
  { label: "All brands", href: "/brands" },
  { label: "Track an order", href: "/track" },
  { label: "Contact us", href: "/contact" },
  { label: "Branches", href: "/branches" },
  { label: "Guides", href: "/blog" },
  { label: "Trade accounts", href: "/account/trade" },
];

const iconButton = "inline-flex size-8 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-30";

/**
 * The header and footer links. Every list may be left empty: the shop then
 * shows its built-in links, which follow what the site actually offers.
 */
export function MenusPanel({ navigation, onChange }: { navigation: StorefrontNavigation; onChange: (next: StorefrontNavigation) => void }) {
  const { tokens } = useAuth();
  const [pages, setPages] = useState<PageRow[]>([]);
  useEffect(() => {
    api.get<PageRow[]>("/storefront-admin/pages", { accessToken: tokens?.accessToken }).then(setPages).catch(() => setPages([]));
  }, [tokens]);
  const suggestions = useMemo<NavLink[]>(
    () => [...BUILT_IN, ...pages.filter((p) => p.isPublished).map((p) => ({ label: p.title, href: p.kind === "blog" ? `/blog/${p.slug}` : `/pages/${p.slug}` }))],
    [pages],
  );

  const setCol = (i: number, col: FooterColumn) => onChange({ ...navigation, footerColumns: navigation.footerColumns.map((c, j) => (j === i ? col : c)) });
  const moveCol = (i: number, by: -1 | 1) => {
    const next = [...navigation.footerColumns];
    const [c] = next.splice(i, 1);
    next.splice(i + by, 0, c!);
    onChange({ ...navigation, footerColumns: next });
  };

  return (
    <div className="space-y-6 text-xs">
      <section className="space-y-2" aria-labelledby="header-links-heading">
        <h3 id="header-links-heading" className="font-semibold">Header links</h3>
        <p className="text-muted-foreground">Up to {MAX_NAV_LINKS}. None keeps the built-in links.</p>
        <LinkList label="Header" links={navigation.header} onChange={(header) => onChange({ ...navigation, header })} suggestions={suggestions} />
      </section>

      <section className="space-y-3" aria-labelledby="footer-columns-heading">
        <h3 id="footer-columns-heading" className="font-semibold">Footer columns</h3>
        <p className="text-muted-foreground">Up to {MAX_FOOTER_COLUMNS}. None keeps the built-in Help and Company columns.</p>
        {navigation.footerColumns.map((col, i) => (
          <div key={i} className="space-y-2 rounded-lg border border-border p-2.5">
            <div className="flex items-end gap-1">
              <div className="min-w-0 flex-1">
                <Field label={`Column ${i + 1} title`}>
                  <Input maxLength={40} value={col.title} onChange={(e) => setCol(i, { ...col, title: e.target.value })} />
                </Field>
              </div>
              <button type="button" className={iconButton} aria-label={`Move column ${i + 1} up`} disabled={i === 0} onClick={() => moveCol(i, -1)}><ChevronUp className="h-4 w-4" /></button>
              <button type="button" className={iconButton} aria-label={`Move column ${i + 1} down`} disabled={i === navigation.footerColumns.length - 1} onClick={() => moveCol(i, 1)}><ChevronDown className="h-4 w-4" /></button>
              <button type="button" className={iconButton} aria-label={`Delete column ${i + 1}`} onClick={() => onChange({ ...navigation, footerColumns: navigation.footerColumns.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4" /></button>
            </div>
            <LinkList label={`Column ${i + 1}`} links={col.links} onChange={(links) => setCol(i, { ...col, links })} suggestions={suggestions} />
          </div>
        ))}
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={navigation.footerColumns.length >= MAX_FOOTER_COLUMNS}
          onClick={() => onChange({ ...navigation, footerColumns: [...navigation.footerColumns, { title: "", links: [] }] })}
        >
          <Plus className="h-4 w-4" /> Add column
        </Button>
      </section>

      <section className="space-y-2" aria-labelledby="legal-heading">
        <h3 id="legal-heading" className="font-semibold">Legal links</h3>
        <p className="text-muted-foreground">Small links at the very bottom. None keeps Privacy and Terms.</p>
        <LinkList label="Legal" links={navigation.legal} onChange={(legal) => onChange({ ...navigation, legal })} suggestions={suggestions} />
      </section>

      <section aria-label="Footer note">
        <Field label="Footer note" hint={`${navigation.footerNote.length}/300 · shown under your name`}>
          <textarea rows={3} maxLength={300} className={textareaClass} value={navigation.footerNote} onChange={(e) => onChange({ ...navigation, footerNote: e.target.value })} />
        </Field>
      </section>
    </div>
  );
}

/** One list of links. Narrow by design: label over address, so it fits the editor's side panel. */
function LinkList({ label, links, onChange, suggestions }: { label: string; links: NavLink[]; onChange: (l: NavLink[]) => void; suggestions: NavLink[] }) {
  const set = (i: number, patch: Partial<NavLink>) => onChange(links.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const move = (i: number, by: -1 | 1) => {
    const next = [...links];
    const [l] = next.splice(i, 1);
    next.splice(i + by, 0, l!);
    onChange(next);
  };
  const full = links.length >= MAX_NAV_LINKS;
  return (
    <div className="space-y-2">
      {links.map((l, i) => (
        <div key={i} className="flex gap-1 rounded-md bg-muted/40 p-1.5">
          <div className="min-w-0 flex-1 space-y-1">
            <Input aria-label={`${label} link ${i + 1} label`} placeholder="Label" maxLength={40} value={l.label} onChange={(e) => set(i, { label: e.target.value })} />
            <Input
              aria-label={`${label} link ${i + 1} address`}
              placeholder="/pages/about or https://…"
              aria-invalid={!!l.href && !NAV_HREF.test(l.href)}
              value={l.href}
              onChange={(e) => set(i, { href: e.target.value })}
            />
          </div>
          <div className="flex flex-col">
            <button type="button" className={iconButton} aria-label={`Move ${label} link ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}><ChevronUp className="h-4 w-4" /></button>
            <button type="button" className={iconButton} aria-label={`Move ${label} link ${i + 1} down`} disabled={i === links.length - 1} onClick={() => move(i, 1)}><ChevronDown className="h-4 w-4" /></button>
            <button type="button" className={iconButton} aria-label={`Remove ${label} link ${i + 1}`} onClick={() => onChange(links.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></button>
          </div>
        </div>
      ))}
      <div className="flex gap-1.5">
        <Button type="button" size="sm" variant="outline" disabled={full} onClick={() => onChange([...links, { label: "", href: "" }])}><Plus className="h-4 w-4" /> Link</Button>
        <select
          aria-label={`Add a page to ${label}`}
          className="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-xs"
          value=""
          disabled={full}
          onChange={(e) => {
            const s = suggestions.find((x) => x.href === e.target.value);
            if (s) onChange([...links, s]);
          }}
        >
          <option value="">Add a page…</option>
          {suggestions.map((s) => <option key={s.href} value={s.href}>{s.label}</option>)}
        </select>
      </div>
    </div>
  );
}
