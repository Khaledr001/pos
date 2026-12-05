"use client";

import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ImageOff, Plus, Search, X } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { api } from "@/lib/api-client";
import { Input } from "@/components/ui/input";

/** What the picker knows about a product: enough to show it and to guess how to draw it. */
export interface PickedProduct {
  productId: string;
  name: string;
  imageUrl: string | null;
  published: boolean;
}

interface ListingRow {
  productId: string;
  name: string;
  imageUrl: string | null;
  listing: { isPublished: boolean } | null;
}

const toPicked = (row: ListingRow): PickedProduct => ({
  productId: row.productId,
  name: row.name,
  imageUrl: row.imageUrl,
  published: !!row.listing?.isPublished,
});

/**
 * Pick products in order: search the shop's listings, add, reorder, remove.
 * Saved sections hold only product ids, so the names of those are looked up
 * once when the editor opens. `onAdd` lets a section pre-fill its own
 * settings for a newly picked product.
 */
export function ProductPicker({
  value,
  onChange,
  max,
  label,
  onAdd,
  renderItem,
}: {
  value: string[];
  onChange: (ids: string[]) => void;
  max: number;
  label: string;
  onAdd?: (product: PickedProduct) => void;
  /** A section's own settings for one picked product, shown under its row. */
  renderItem?: (productId: string, index: number) => React.ReactNode;
}) {
  const { tokens } = useAuth();
  const auth = useMemo(() => ({ accessToken: tokens?.accessToken }), [tokens]);
  const [known, setKnown] = useState<Record<string, PickedProduct>>({});
  const [q, setQ] = useState("");
  const [results, setResults] = useState<PickedProduct[]>([]);
  const [searching, setSearching] = useState(false);
  const searchId = useId();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Names for ids saved earlier.
  useEffect(() => {
    const missing = value.filter((id) => !known[id]);
    if (missing.length === 0) return;
    let live = true;
    void Promise.all(
      missing.map((id) =>
        api
          .get<{ product: { id: string; name: string; imageUrl?: string | null }; listing?: { isPublished: boolean } | null }>(`/storefront-admin/listings/${id}`, auth)
          .then((d) => ({ productId: d.product.id, name: d.product.name, imageUrl: d.product.imageUrl ?? null, published: !!d.listing?.isPublished }))
          .catch(() => ({ productId: id, name: "Product no longer available", imageUrl: null, published: false })),
      ),
    ).then((rows) => {
      if (live) setKnown((k) => ({ ...k, ...Object.fromEntries(rows.map((r) => [r.productId, r])) }));
    });
    return () => {
      live = false;
    };
  }, [value, known, auth]);

  // Search as the shop types, a beat after it stops.
  useEffect(() => {
    clearTimeout(timer.current);
    const term = q.trim();
    if (!term) {
      setResults([]);
      return;
    }
    timer.current = setTimeout(() => {
      setSearching(true);
      api
        .get<{ items?: ListingRow[] }>("/storefront-admin/listings", { ...auth, query: { q: term, status: "published", pageSize: 8 } })
        .then((res) => setResults((res.items ?? []).map(toPicked)))
        .catch(() => setResults([]))
        .finally(() => setSearching(false));
    }, 250);
    return () => clearTimeout(timer.current);
  }, [q, auth]);

  const full = value.length >= max;
  const add = (p: PickedProduct) => {
    if (full || value.includes(p.productId)) return;
    setKnown((k) => ({ ...k, [p.productId]: p }));
    onAdd?.(p);
    onChange([...value, p.productId]);
  };
  const move = (index: number, by: number) => {
    const next = [...value];
    const [id] = next.splice(index, 1);
    next.splice(index + by, 0, id!);
    onChange(next);
  };

  return (
    <div className="space-y-3">
      <div>
        <label htmlFor={searchId} className="mb-1.5 block text-xs font-medium text-foreground">
          {label} <span className="font-normal text-muted-foreground">({value.length} of {max})</span>
        </label>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input id={searchId} type="search" value={q} disabled={full} placeholder={full ? "That's the most this section takes" : "Search your published products…"} onChange={(e) => setQ(e.target.value)} className="pl-9" />
        </div>
        {q.trim() && (
          <ul className="mt-1 max-h-60 overflow-y-auto rounded-lg border border-border bg-background p-1" aria-label="Search results">
            {searching && results.length === 0 && <li className="px-2 py-2 text-xs text-muted-foreground">Searching…</li>}
            {!searching && results.length === 0 && <li className="px-2 py-2 text-xs text-muted-foreground">No published product matches “{q.trim()}”.</li>}
            {results.map((p) => {
              const taken = value.includes(p.productId);
              return (
                <li key={p.productId}>
                  <button
                    type="button"
                    disabled={taken || full}
                    onClick={() => add(p)}
                    className="flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-left text-xs hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Thumb src={p.imageUrl} />
                    <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    {taken ? <span className="text-muted-foreground">Added</span> : <Plus className="h-4 w-4 text-muted-foreground" aria-hidden />}
                    <span className="sr-only">{taken ? "already added" : "add"}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {value.length > 0 && (
        <ol className="space-y-1.5">
          {value.map((id, i) => {
            const p = known[id];
            return (
              <li key={id} className="rounded-lg border border-border px-2 py-1.5 text-xs">
                <div className="flex items-center gap-2">
                <span className="w-5 text-right tabular-nums text-muted-foreground">{i + 1}</span>
                <Thumb src={p?.imageUrl ?? null} />
                <span className="min-w-0 flex-1 truncate">{p?.name ?? "Loading…"}</span>
                {p && !p.published && <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-700 dark:text-amber-400">Not on the shop</span>}
                <IconButton label={`Move ${p?.name ?? "product"} up`} disabled={i === 0} onClick={() => move(i, -1)}>
                  <ArrowUp className="h-3.5 w-3.5" aria-hidden />
                </IconButton>
                <IconButton label={`Move ${p?.name ?? "product"} down`} disabled={i === value.length - 1} onClick={() => move(i, 1)}>
                  <ArrowDown className="h-3.5 w-3.5" aria-hidden />
                </IconButton>
                <IconButton label={`Remove ${p?.name ?? "product"}`} onClick={() => onChange(value.filter((v) => v !== id))}>
                  <X className="h-3.5 w-3.5" aria-hidden />
                </IconButton>
                </div>
                {renderItem && <div className="mt-2 border-t border-border pt-2">{renderItem(id, i)}</div>}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

function Thumb({ src }: { src: string | null }) {
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element -- the shop's own product photo, any host
    <img src={src} alt="" className="h-8 w-8 shrink-0 rounded object-cover" />
  ) : (
    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-muted">
      <ImageOff className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
    </span>
  );
}

function IconButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick} className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40">
      {children}
    </button>
  );
}
