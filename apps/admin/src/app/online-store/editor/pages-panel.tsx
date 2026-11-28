"use client";

import React from "react";
import Link from "next/link";
import { LayoutTemplate } from "lucide-react";
import type { HomeSection, PageLayout } from "@devsfleet/shared-types";
import { Button } from "@/components/ui/button";
import { Field } from "../shared";
import type { DraftPage, TextPage } from "../use-store-draft";
import { SectionsPanel } from "./sections-panel";

export const HOME = "home";

/**
 * Every page of the shop: the home page, pages built from sections, and text
 * pages. Pick one to see it in the preview. A sections page is edited here; a
 * text page can be turned into one, its text becoming the first section. That
 * change is drafted like any other, so shoppers see nothing until publish.
 * A page's title, address and SEO stay in Pages & banners, where pages are made.
 */
export function PagesPanel({
  pageId,
  pages,
  textPages,
  current,
  sections,
  layout,
  selected,
  showcase,
  previewHint,
  onPage,
  onConvert,
  onSelect,
  onSections,
  onLayout,
}: {
  pageId: string;
  pages: DraftPage[];
  textPages: TextPage[];
  /** The page chosen, unless it is the home page. */
  current: { slug: string; isPublished: boolean; isText: boolean; converted: boolean } | null;
  sections: HomeSection[];
  layout: PageLayout | null;
  selected: string | null;
  showcase: boolean;
  previewHint: boolean;
  onPage: (id: string) => void;
  onConvert: () => void;
  onSelect: (id: string | null) => void;
  onSections: (next: HomeSection[]) => void;
  onLayout: (layout: PageLayout) => void;
}) {
  return (
    <div className="space-y-4 text-xs">
      <Field label="Page">
        <select className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs" value={pageId} onChange={(e) => onPage(e.target.value)}>
          <option value={HOME}>Home page</option>
          {pages.length > 0 && (
            <optgroup label="Pages">
              {pages.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                  {p.isPublished ? "" : " (not published)"}
                  {p.changed ? " •" : ""}
                </option>
              ))}
            </optgroup>
          )}
          {textPages.length > 0 && (
            <optgroup label="Text pages">
              {textPages.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                  {p.isPublished ? "" : " (not published)"}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </Field>

      {current && (
        <div className="space-y-2 rounded-md bg-muted/50 p-2.5">
          <p className="font-mono text-muted-foreground">/pages/{current.slug}</p>
          {!current.isPublished && <p className="text-amber-700 dark:text-amber-400">Not published yet: only you see it, in the preview.</p>}
          {current.converted && <p>Turning this text page into a sections page. Its text is the first section; publish to make the change live.</p>}
          {!current.isText && (
            <Field label="Page frame">
              <select className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs" value={layout ?? "full"} onChange={(e) => onLayout(e.target.value as PageLayout)}>
                <option value="full">Full: sections run edge to edge</option>
                <option value="standard">Standard: title and breadcrumb above</option>
              </select>
            </Field>
          )}
          <p className="text-muted-foreground">
            Title, address, SEO and publishing are in <Link className="underline" href="/online-store/content">Pages &amp; banners</Link>.
          </p>
        </div>
      )}

      {current?.isText ? (
        <div className="space-y-3 rounded-md border border-dashed border-border p-3">
          <p className="font-medium">This page is written as text.</p>
          <p className="text-muted-foreground">
            Design it with sections to add pictures, cards, a form or a map. Its text becomes the first section, and nothing changes for shoppers until you publish.
          </p>
          <Button type="button" size="sm" onClick={onConvert}>
            <LayoutTemplate className="h-4 w-4" aria-hidden /> Design it with sections
          </Button>
        </div>
      ) : (
        <SectionsPanel sections={sections} selected={selected} showcase={showcase} previewHint={previewHint} onSelect={onSelect} onChange={onSections} />
      )}
    </div>
  );
}
