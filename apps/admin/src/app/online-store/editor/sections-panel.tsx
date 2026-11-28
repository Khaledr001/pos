"use client";

import React from "react";
import { ChevronDown, ChevronUp, Eye, EyeOff, Trash2 } from "lucide-react";
import { HOME_SECTION_LABELS, MAX_HOME_SECTIONS, type HomeSection, type HomeSectionType } from "@devsfleet/shared-types";
import { Field } from "../shared";
import { CONTENT_TYPES, SHOP_TYPES, blankSection, isCommerce } from "../components/section-meta";

const iconButton = "inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-30";

/** The home page as a list: pick one to edit, reorder, hide, delete, or add another. */
export function SectionsPanel({
  sections,
  selected,
  showcase,
  previewHint,
  onSelect,
  onChange,
}: {
  sections: HomeSection[];
  selected: string | null;
  /** A site with no products, where shop sections would be empty. */
  showcase: boolean;
  /** Whether a preview is beside the panel to pick sections from. */
  previewHint: boolean;
  onSelect: (id: string | null) => void;
  onChange: (next: HomeSection[]) => void;
}) {
  const move = (index: number, by: -1 | 1) => {
    const next = [...sections];
    const [item] = next.splice(index, 1);
    next.splice(index + by, 0, item!);
    onChange(next);
  };
  const add = (type: HomeSectionType) => {
    const created = blankSection(type, sections.map((s) => s.id));
    onChange([...sections, created]);
    onSelect(created.id);
  };

  return (
    <div className="space-y-4 text-xs">
      <ol className="space-y-1" aria-label="Home page sections, top to bottom">
        {sections.map((s, i) => {
          const label = HOME_SECTION_LABELS[s.type];
          return (
            <li
              key={s.id}
              className={`flex items-center gap-0.5 rounded-md border pl-1 ${selected === s.id ? "border-primary bg-primary/5" : "border-transparent hover:bg-muted"} ${s.enabled ? "" : "opacity-60"}`}
            >
              <button type="button" className="min-h-10 min-w-0 flex-1 cursor-pointer truncate px-1.5 text-left font-medium" onClick={() => onSelect(s.id)}>
                {label}
                {!s.enabled && <span className="ml-1 font-normal text-muted-foreground">(hidden)</span>}
                {showcase && isCommerce(s.type) && <span className="ml-1 font-normal text-amber-600">(needs products)</span>}
              </button>
              <button
                type="button"
                className={iconButton}
                aria-label={s.enabled ? `Hide ${label}` : `Show ${label}`}
                aria-pressed={!s.enabled}
                onClick={() => onChange(sections.map((x) => (x.id === s.id ? { ...x, enabled: !x.enabled } : x)))}
              >
                {s.enabled ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
              </button>
              <button type="button" className={iconButton} aria-label={`Move ${label} up`} disabled={i === 0} onClick={() => move(i, -1)}><ChevronUp className="h-4 w-4" /></button>
              <button type="button" className={iconButton} aria-label={`Move ${label} down`} disabled={i === sections.length - 1} onClick={() => move(i, 1)}><ChevronDown className="h-4 w-4" /></button>
              <button
                type="button"
                className={`${iconButton} hover:text-destructive`}
                aria-label={`Delete ${label}`}
                onClick={() => {
                  onChange(sections.filter((x) => x.id !== s.id));
                  if (selected === s.id) onSelect(null);
                }}
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </li>
          );
        })}
        {sections.length === 0 && <li className="rounded-md border border-dashed p-4 text-center text-muted-foreground">No sections yet. Add one below.</li>}
      </ol>

      <Field label="Add a section" hint={`${sections.length} of ${MAX_HOME_SECTIONS} used`}>
        <select
          className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
          value=""
          disabled={sections.length >= MAX_HOME_SECTIONS}
          onChange={(e) => e.target.value && add(e.target.value as HomeSectionType)}
        >
          <option value="">Choose a section…</option>
          <optgroup label="Shop">
            {SHOP_TYPES.map((t) => <option key={t} value={t} disabled={showcase && isCommerce(t)}>{HOME_SECTION_LABELS[t]}</option>)}
          </optgroup>
          <optgroup label="Content">
            {CONTENT_TYPES.map((t) => <option key={t} value={t}>{HOME_SECTION_LABELS[t]}</option>)}
          </optgroup>
        </select>
      </Field>
      {previewHint && <p className="text-muted-foreground">Tip: point at a section in the preview and press its Edit label to open it here.</p>}
    </div>
  );
}
