"use client";

import React, { useId, useState } from "react";
import { X } from "lucide-react";
import type { ThemeOptionField, ThemeOptionValue, ThemeOptions } from "@devsfleet/shared-types";
import { Input } from "@/components/ui/input";
import { Field } from "../shared";
import { OptionCards } from "../option-cards";
import { useSectionLookups } from "../components/section-editor";

/**
 * A theme's own settings, drawn from its declaration in shared-types — the same
 * declaration the API validates against, so every field here is one it accepts.
 */
export function ThemeOptionFields({
  fields,
  values,
  onChange,
}: {
  fields: readonly ThemeOptionField[];
  values: ThemeOptions;
  onChange: (key: string, value: ThemeOptionValue) => void;
}) {
  return (
    <div className="space-y-4">
      {fields.map((field) =>
        field.type === "boolean" ? (
          <label key={field.key} className="flex items-start gap-2 text-xs">
            <input type="checkbox" className="mt-0.5 h-4 w-4" checked={values[field.key] === true} onChange={(e) => onChange(field.key, e.target.checked)} />
            <span>
              <span className="font-medium">{field.label}</span>
              {field.hint && <span className="block text-[11px] text-muted-foreground">{field.hint}</span>}
            </span>
          </label>
        ) : field.type === "categories" ? (
          <CategoryPicker
            key={field.key}
            label={field.label}
            hint={field.hint}
            max={field.max}
            value={Array.isArray(values[field.key]) ? (values[field.key] as string[]) : [...field.default]}
            onChange={(slugs) => onChange(field.key, slugs)}
          />
        ) : (
          <Field key={field.key} label={field.label} hint={field.hint}>
            <OptionCards
              label={field.label}
              value={String(values[field.key] ?? field.default)}
              onChange={(value) => onChange(field.key, value)}
              options={field.choices.map((c) => ({ value: c.value, title: c.label }))}
            />
          </Field>
        ),
      )}
    </div>
  );
}

/**
 * Tick the shop's categories. The chosen ones sit on top as chips, so what is
 * picked is visible without scrolling the list; the filter is for a shop with
 * hundreds of categories.
 */
function CategoryPicker({
  label,
  hint,
  max,
  value,
  onChange,
}: {
  label: string;
  hint?: string;
  max: number;
  value: string[];
  onChange: (slugs: string[]) => void;
}) {
  const { categories } = useSectionLookups();
  const [q, setQ] = useState("");
  const filterId = useId();
  const nameOf = (slug: string) => categories.find((c) => c.slug === slug)?.name.replace(/^(— )+/, "") ?? slug;
  const term = q.trim().toLowerCase();
  const shown = term ? categories.filter((c) => c.name.toLowerCase().includes(term)) : categories;
  const full = value.length >= max;
  const toggle = (slug: string) => onChange(value.includes(slug) ? value.filter((s) => s !== slug) : [...value, slug]);

  return (
    <fieldset className="space-y-2">
      <legend className="text-xs font-medium">
        {label} <span className="font-normal text-muted-foreground">({value.length} of {max})</span>
      </legend>
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label="Chosen categories">
          {value.map((slug) => (
            <li key={slug}>
              <button
                type="button"
                onClick={() => toggle(slug)}
                className="inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-full border border-border bg-muted px-2.5 text-[11px] hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {nameOf(slug)} <X className="h-3 w-3" aria-hidden />
                <span className="sr-only">remove</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <label htmlFor={filterId} className="sr-only">
        Filter categories
      </label>
      <Input id={filterId} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter categories…" className="h-8 text-xs" />
      <div className="max-h-52 overflow-y-auto rounded-lg border border-border p-1">
        {categories.length === 0 ? (
          <p className="px-2 py-2 text-[11px] text-muted-foreground">No categories yet. Add them under Catalog → Categories.</p>
        ) : shown.length === 0 ? (
          <p className="px-2 py-2 text-[11px] text-muted-foreground">No category matches “{q.trim()}”.</p>
        ) : (
          shown.map((c) => {
            const checked = value.includes(c.slug);
            return (
              <label key={c.slug} className="flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-2 text-xs hover:bg-muted has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50">
                <input type="checkbox" className="h-4 w-4" checked={checked} disabled={!checked && full} onChange={() => toggle(c.slug)} />
                <span className="truncate">{c.name}</span>
              </label>
            );
          })
        )}
      </div>
    </fieldset>
  );
}
