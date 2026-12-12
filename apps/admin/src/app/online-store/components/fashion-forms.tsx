"use client";

import React, { useRef } from "react";
import { GARMENT_KINDS, GARMENT_KIND_LABELS, HEX_COLOR, suggestGarment, type HomeSectionSettings, type RailItem } from "@devsfleet/shared-types";
import { Input } from "@/components/ui/input";
import { SelectField } from "@/components/ui/select";
import { Field } from "../shared";
import { ImageUrlField } from "./item-list-editor";
import { ProductPicker } from "./product-picker";
import { CAPS } from "./section-meta";

const kindOptions = GARMENT_KINDS.map((k) => ({ value: k, label: GARMENT_KIND_LABELS[k] }));

/**
 * The clothing rail: pick the pieces, then for each the garment it is drawn
 * as and its colour — both guessed from the product name when it is added.
 * A shop with transparent cut-out photos can hang those instead.
 */
export function ClothingRailForm({ settings, onChange }: { settings: HomeSectionSettings["clothing_rail"]; onChange: (p: Record<string, unknown>) => void }) {
  const items = settings.items ?? [];
  // A product's guessed look, from when it was picked until its row exists.
  const guesses = useRef(new Map<string, Pick<RailItem, "kind" | "color">>());
  const byId = new Map(items.map((i) => [i.productId, i]));

  const setIds = (ids: string[]) => {
    const next = ids.map((id, i): RailItem => byId.get(id) ?? { productId: id, ...(guesses.current.get(id) ?? suggestGarment("", null, i)), photo: "illustration" });
    onChange({ items: next });
  };
  const patch = (productId: string, p: Partial<RailItem>) => {
    onChange({
      items: items.map((i) => {
        if (i.productId !== productId) return i;
        const merged = { ...i, ...p };
        // A drawn piece has no back photo to keep.
        if (merged.photo === "illustration") delete merged.backImageUrl;
        return merged;
      }),
    });
  };

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <Field label="Small line above" hint="e.g. New season · Ten pieces"><Input maxLength={80} value={settings.eyebrow ?? ""} onChange={(e) => onChange({ eyebrow: e.target.value })} /></Field>
        <Field label="Heading"><Input maxLength={120} value={settings.heading ?? ""} onChange={(e) => onChange({ heading: e.target.value })} /></Field>
        <div className="md:col-span-2">
          <Field label="Caption under the rail" hint="Shown until a visitor picks a piece."><Input maxLength={200} value={settings.caption ?? ""} onChange={(e) => onChange({ caption: e.target.value })} /></Field>
        </div>
        <Field label="Button label"><Input maxLength={40} value={settings.ctaLabel ?? ""} onChange={(e) => onChange({ ctaLabel: e.target.value })} /></Field>
        <Field label="Button link" hint="/category/clothing or an https:// address."><Input value={settings.ctaHref ?? ""} onChange={(e) => onChange({ ctaHref: e.target.value })} /></Field>
      </div>
      <ProductPicker
        label="Pieces on the rail"
        max={CAPS.rail}
        value={items.map((i) => i.productId)}
        onChange={setIds}
        onAdd={(p) => guesses.current.set(p.productId, suggestGarment(p.name, null, items.length))}
        renderItem={(id) => {
          const item = byId.get(id);
          if (!item) return null;
          return (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)]">
              <Field label="Drawn as">
                <SelectField size="sm" label="Garment" value={item.kind} onValueChange={(v) => patch(id, { kind: v as RailItem["kind"] })} options={kindOptions} />
              </Field>
              <Field label="Colour">
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    aria-label="Fabric colour"
                    value={HEX_COLOR.test(item.color) ? item.color : "#000000"}
                    onChange={(e) => patch(id, { color: e.target.value })}
                    className="h-9 w-10 shrink-0 cursor-pointer rounded border border-input bg-transparent p-0.5"
                  />
                  <Input aria-label="Fabric colour (hex)" value={item.color} maxLength={7} onChange={(e) => patch(id, { color: e.target.value.trim() })} />
                </div>
              </Field>
              <Field label="Picture on the rail">
                <SelectField
                  size="sm"
                  label="Picture on the rail"
                  value={item.photo}
                  onValueChange={(v) => patch(id, { photo: v as RailItem["photo"] })}
                  options={[
                    { value: "illustration", label: "Drawn garment" },
                    { value: "cutout", label: "My cut-out photo" },
                  ]}
                />
              </Field>
              {item.photo === "cutout" && (
                <div className="sm:col-span-3">
                  <ImageUrlField label="Back photo (optional)" value={item.backImageUrl ?? ""} onChange={(v) => patch(id, { backImageUrl: v || undefined })} />
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    Hangs the product&apos;s main photo, so it must be a transparent cut-out. Front and back need the same canvas and scale, or the piece changes size as it turns.
                  </p>
                </div>
              )}
            </div>
          );
        }}
      />
      {items.length === 0 && <p className="text-[11px] text-muted-foreground">Nothing picked: the rail hangs your newest products, drawn as the garment their name suggests.</p>}
      {items.length > 0 && items.length < 3 && <p className="text-[11px] text-warning">A rail looks best with at least three pieces.</p>}
    </div>
  );
}

/** The shoe wall: a title, the shelf colour, and the pairs in order. */
export function ShoeWallForm({ settings, onChange }: { settings: HomeSectionSettings["shoe_wall"]; onChange: (p: Record<string, unknown>) => void }) {
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <Field label="Heading"><Input maxLength={80} value={settings.title ?? ""} onChange={(e) => onChange({ title: e.target.value })} /></Field>
        <Field label="Shelves">
          <SelectField
            size="sm"
            label="Shelf colour"
            value={settings.shelfTone ?? "light"}
            onValueChange={(v) => onChange({ shelfTone: v })}
            options={[
              { value: "light", label: "Light wall (white-background photos blend in)" },
              { value: "dark", label: "Dark wall, warm light" },
            ]}
          />
        </Field>
        <div className="md:col-span-2">
          <Field label="Line under the heading"><Input maxLength={200} value={settings.subtitle ?? ""} onChange={(e) => onChange({ subtitle: e.target.value })} /></Field>
        </div>
        <Field label="Link label (optional)" hint="e.g. Shop all footwear"><Input maxLength={40} value={settings.ctaLabel ?? ""} onChange={(e) => onChange({ ctaLabel: e.target.value })} /></Field>
        <Field label="Link" hint="/category/shoes or an https:// address."><Input value={settings.ctaHref ?? ""} onChange={(e) => onChange({ ctaHref: e.target.value })} /></Field>
      </div>
      <ProductPicker label="Pairs on the wall" max={CAPS.rail} value={settings.productIds ?? []} onChange={(ids) => onChange({ productIds: ids })} />
      {(settings.productIds ?? []).length === 0 && <p className="text-[11px] text-muted-foreground">Nothing picked: the wall shows your newest products.</p>}
    </div>
  );
}
