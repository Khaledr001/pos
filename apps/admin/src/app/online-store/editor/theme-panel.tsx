"use client";

import React from "react";
import Link from "next/link";
import { AlertTriangle, Crown, LayoutGrid } from "lucide-react";
import {
  FONT_PAIR_IDS,
  FOOTER_LAYOUTS,
  HEADER_LAYOUTS,
  HEX_COLOR,
  PRODUCT_CARD_LAYOUTS,
  RADIUS_STYLES,
  THEME_PRESETS,
  THEMES,
  presetsForTheme,
  resolveThemeOptions,
  type StorefrontTheme,
} from "@devsfleet/shared-types";
import { Button } from "@/components/ui/button";
import { Field } from "../shared";
import { themeWarnings } from "../theme-checks";
import { COLOR_FIELDS } from "./checks";
import { ThemeOptionFields } from "./theme-options";

const FONT_TITLES: Record<string, string> = {
  barlow: "Barlow (condensed, trade)",
  inter: "Inter (neutral)",
  poppins: "Poppins (rounded)",
  serif: "Playfair + Inter (serif)",
  jakarta: "Plus Jakarta (geometric)",
};
const HEADER_TITLES: Record<string, string> = { classic: "Classic", centered: "Centred", compact: "Compact", simple: "Simple (no search)" };
const CARD_TITLES: Record<string, string> = { standard: "Standard", minimal: "Minimal", bordered: "Bordered" };
const FOOTER_TITLES: Record<string, string> = { dark: "Dark", light: "Light", minimal: "Minimal" };
const select = "h-9 w-full rounded-md border border-input bg-background px-2 text-xs";

/** The theme's look: style, colours, type, corners, the theme's own settings and page width. */
export function ThemePanel({ theme, premiumLocked, onChange }: { theme: StorefrontTheme; premiumLocked: boolean; onChange: (patch: Partial<StorefrontTheme>) => void }) {
  const definition = THEMES[theme.id];
  const options = resolveThemeOptions(theme.id, theme.options);
  const warnings = themeWarnings(theme);

  return (
    <div className="space-y-6 text-xs">
      <section className="space-y-2" aria-label="Theme">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-semibold">{definition.label}</h3>
          {definition.tier === "premium" && (
            <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium"><Crown className="h-3 w-3" aria-hidden /> Premium</span>
          )}
        </div>
        <p className="text-muted-foreground">{definition.blurb}</p>
        {premiumLocked && <p className="text-amber-700 dark:text-amber-400">Not in your plan: preview it freely; publishing it needs an upgrade.</p>}
        <Button asChild size="sm" variant="outline"><Link href="/online-store/design"><LayoutGrid className="h-4 w-4" /> Change theme</Link></Button>
      </section>

      <section className="space-y-2" aria-labelledby="style-heading">
        <h3 id="style-heading" className="font-semibold">Style</h3>
        <div className="grid grid-cols-2 gap-1.5">
          {presetsForTheme(theme.id).map((id) => {
            const p = THEME_PRESETS[id];
            return (
              <button
                key={id}
                type="button"
                aria-pressed={theme.preset === id}
                onClick={() =>
                  onChange({
                    preset: id,
                    colors: { ...p.colors },
                    font: p.font,
                    radius: p.radius,
                    layout: { ...theme.layout, ...(definition.usesLayoutVariants ? p.layout : { container: p.layout.container }) },
                  })
                }
                className={`min-h-11 cursor-pointer rounded-md border p-1.5 text-left transition-colors ${theme.preset === id ? "border-primary ring-1 ring-primary" : "border-border hover:bg-muted"}`}
              >
                <span className="mb-1 flex h-3 overflow-hidden rounded-sm" aria-hidden>
                  {/* Keyed by role, not colour: a style may use one colour twice (Gallery's text and accent). */}
                  {(["ink", "accent", "highlight", "background"] as const).map((role) => <span key={role} className="flex-1" style={{ background: p.colors[role] }} />)}
                </span>
                {p.label}
              </button>
            );
          })}
        </div>
      </section>

      <section className="space-y-2" aria-labelledby="colours-heading">
        <h3 id="colours-heading" className="font-semibold">Colours</h3>
        {COLOR_FIELDS.map((f) => {
          const value = theme.colors[f.key];
          return (
            <label key={f.key} className="flex min-h-9 items-center gap-2">
              <input
                type="color"
                className="h-8 w-10 shrink-0 cursor-pointer rounded border border-input bg-transparent p-0.5"
                value={HEX_COLOR.test(value) ? value : "#000000"}
                onChange={(e) => onChange({ colors: { ...theme.colors, [f.key]: e.target.value.toLowerCase() } })}
              />
              <span className="flex-1">{f.label}</span>
              <span className="font-mono text-[11px] text-muted-foreground">{value}</span>
            </label>
          );
        })}
        {warnings.map((w) => (
          <p key={w} className="flex gap-1.5 rounded-md bg-amber-500/10 p-2 text-amber-700 dark:text-amber-400"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> {w}</p>
        ))}
      </section>

      <section className="grid grid-cols-2 gap-3" aria-label="Type and shape">
        <Field label="Font">
          <select className={select} value={theme.font} onChange={(e) => onChange({ font: e.target.value as StorefrontTheme["font"] })}>
            {FONT_PAIR_IDS.map((f) => <option key={f} value={f}>{FONT_TITLES[f] ?? f}</option>)}
          </select>
        </Field>
        <Field label="Corners">
          <select className={select} value={theme.radius} onChange={(e) => onChange({ radius: e.target.value as StorefrontTheme["radius"] })}>
            {RADIUS_STYLES.map((r) => <option key={r} value={r}>{r[0]!.toUpperCase() + r.slice(1)}</option>)}
          </select>
        </Field>
      </section>

      {definition.usesLayoutVariants && (
        <section className="space-y-3" aria-labelledby="layout-heading">
          <h3 id="layout-heading" className="font-semibold">Layout</h3>
          <Field label="Header">
            <select className={select} value={theme.layout.header} onChange={(e) => onChange({ layout: { ...theme.layout, header: e.target.value as StorefrontTheme["layout"]["header"] } })}>
              {HEADER_LAYOUTS.map((v) => <option key={v} value={v}>{HEADER_TITLES[v] ?? v}</option>)}
            </select>
          </Field>
          <Field label="Product cards">
            <select className={select} value={theme.layout.productCard} onChange={(e) => onChange({ layout: { ...theme.layout, productCard: e.target.value as StorefrontTheme["layout"]["productCard"] } })}>
              {PRODUCT_CARD_LAYOUTS.map((v) => <option key={v} value={v}>{CARD_TITLES[v] ?? v}</option>)}
            </select>
          </Field>
          <Field label="Footer">
            <select className={select} value={theme.layout.footer} onChange={(e) => onChange({ layout: { ...theme.layout, footer: e.target.value as StorefrontTheme["layout"]["footer"] } })}>
              {FOOTER_LAYOUTS.map((v) => <option key={v} value={v}>{FOOTER_TITLES[v] ?? v}</option>)}
            </select>
          </Field>
        </section>
      )}

      {definition.options.length > 0 && (
        <section className="space-y-2" aria-labelledby="options-heading">
          <h3 id="options-heading" className="font-semibold">{definition.label} settings</h3>
          <ThemeOptionFields fields={definition.options} values={options} onChange={(key, value) => onChange({ options: { ...theme.options, [theme.id]: { ...options, [key]: value } } })} />
        </section>
      )}

      <section className="space-y-2" aria-labelledby="page-heading">
        <h3 id="page-heading" className="font-semibold">Page</h3>
        <label className="flex min-h-9 items-center gap-2">
          <input type="checkbox" className="h-4 w-4" checked={theme.layout.container === "wide"} onChange={(e) => onChange({ layout: { ...theme.layout, container: e.target.checked ? "wide" : "boxed" } })} /> Wide page
        </label>
        <label className="flex min-h-9 items-center gap-2">
          <input type="checkbox" className="h-4 w-4" checked={theme.layout.stickyHeader} onChange={(e) => onChange({ layout: { ...theme.layout, stickyHeader: e.target.checked } })} /> Header stays visible while scrolling
        </label>
      </section>
    </div>
  );
}
