"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { AlertCircle, ArrowDown, ArrowUp } from "lucide-react";
import { api } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { SelectField } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { ModifierGroup } from "./restaurant-state";

/**
 * Which option groups a dish offers, in the order the till asks them
 * ("Choose a side" before "Extras"). Opened from the Products list.
 */
export function ProductOptionsDialog({
  product,
  onClose,
}: {
  product: { id: string; name: string } | null;
  onClose: () => void;
}) {
  const [groups, setGroups] = useState<ModifierGroup[]>([]);
  const [chosen, setChosen] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The dish's own kitchen station; "" follows its category. */
  const [station, setStation] = useState("");
  const [stationCodes, setStationCodes] = useState<string[]>([]);

  useEffect(() => {
    if (!product) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    Promise.all([
      api.get<ModifierGroup[]>("/restaurant/modifier-groups"),
      api.get<{ groupIds: string[] }>(`/restaurant/products/${product.id}/modifier-groups`),
      api.get<{ kitchenStation: string | null; codes: string[] }>(`/restaurant/products/${product.id}/kitchen-station`),
    ])
      .then(([all, current, kitchen]) => {
        if (cancelled) return;
        setGroups(all ?? []);
        setChosen(current.groupIds);
        setStation(kitchen.kitchenStation ?? "");
        setStationCodes(kitchen.codes);
      })
      .catch((err: Error) => !cancelled && setError(err.message || "Could not load the options."))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [product]);

  const byId = new Map(groups.map((g) => [g.id, g]));
  const unchosen = groups.filter((g) => !chosen.includes(g.id));

  function move(index: number, by: -1 | 1) {
    setChosen((list) => {
      const target = index + by;
      if (target < 0 || target >= list.length) return list;
      const next = [...list];
      [next[index], next[target]] = [next[target]!, next[index]!];
      return next;
    });
  }

  async function save() {
    if (!product) return;
    setSaving(true);
    setError(null);
    try {
      await Promise.all([
        api.put(`/restaurant/products/${product.id}/modifier-groups`, { groupIds: chosen }),
        api.put(`/restaurant/products/${product.id}/kitchen-station`, { kitchenStation: station || null }),
      ]);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the options.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={product !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Options for {product?.name}</DialogTitle>
          <DialogDescription>The till asks these, top to bottom, whenever this dish is added.</DialogDescription>
        </DialogHeader>

        {!loading && stationCodes.length > 0 && (
          <div>
            <label htmlFor="dish-station" className="mb-1.5 block text-xs font-medium text-foreground">Kitchen station</label>
            <SelectField
              id="dish-station"
              size="sm"
              value={station}
              onValueChange={setStation}
              options={[
                { value: "", label: "Same as its category" },
                ...stationCodes.map((code) => ({ value: code, label: code })),
              ]}
            />
            <p className="mt-1 text-[11px] text-muted-foreground">
              Where its ticket prints. Set stations and category routing in{" "}
              <Link href="/restaurant/kitchen" className="text-primary-text underline underline-offset-2 decoration-primary-text/40 hover:decoration-primary-text">Kitchen Printers</Link>.
            </p>
          </div>
        )}

        {loading ? (
          <div className="py-8 text-center text-xs text-muted-foreground">Loading...</div>
        ) : groups.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground">
            No option groups yet. Create some in{" "}
            <Link href="/restaurant/modifiers" className="text-primary-text underline underline-offset-2 decoration-primary-text/40 hover:decoration-primary-text">Menu Options</Link> first.
          </p>
        ) : (
          <div className="space-y-4">
            <div>
              <p className="mb-1.5 text-xs font-medium text-foreground">Offered on this dish</p>
              {chosen.length === 0 ? (
                <p className="rounded-lg border border-dashed px-3 py-3 text-xs text-muted-foreground">
                  None. The dish goes straight onto the bill.
                </p>
              ) : (
                <ol className="space-y-1.5">
                  {chosen.map((id, index) => {
                    const group = byId.get(id);
                    return (
                      <li key={id} className="flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm">
                        <input
                          type="checkbox"
                          className="h-4 w-4"
                          checked
                          aria-label={`Stop offering ${group?.name ?? "this group"}`}
                          onChange={() => setChosen((list) => list.filter((g) => g !== id))}
                        />
                        <span className="min-w-0 flex-1 truncate">{group?.name ?? "Removed group"}</span>
                        <button type="button" aria-label="Ask earlier" disabled={index === 0} onClick={() => move(index, -1)} className="cursor-pointer p-1 text-muted-foreground hover:text-foreground disabled:opacity-30">
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button type="button" aria-label="Ask later" disabled={index === chosen.length - 1} onClick={() => move(index, 1)} className="cursor-pointer p-1 text-muted-foreground hover:text-foreground disabled:opacity-30">
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>

            {unchosen.length > 0 && (
              <div>
                <p className="mb-1.5 text-xs font-medium text-foreground">Add a group</p>
                <ul className="space-y-1.5">
                  {unchosen.map((group) => (
                    <li key={group.id}>
                      <label className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-1.5 text-sm hover:bg-secondary/40">
                        <input
                          type="checkbox"
                          className="h-4 w-4"
                          checked={false}
                          onChange={() => setChosen((list) => [...list, group.id])}
                        />
                        <span className="flex-1 truncate">{group.name}</span>
                        {!group.isActive && <span className="text-[11px] text-muted-foreground">off</span>}
                      </label>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {error && (
          <div className="flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive" role="alert">
            <AlertCircle className="h-4 w-4 shrink-0" /><span>{error}</span>
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="button" onClick={() => void save()} disabled={saving || loading || (groups.length === 0 && stationCodes.length === 0)}>
            {saving ? "Saving..." : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
