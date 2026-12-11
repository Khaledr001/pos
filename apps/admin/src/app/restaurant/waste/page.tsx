"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, RefreshCw, Search, Trash, X } from "lucide-react";
import { Money } from "@devsfleet/shared-utils";
import { api } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { SelectField } from "@/components/ui/select";

interface Branch {
  id: string;
  name: string;
}

/** Something that can be thrown away: a dish with a recipe, or a stocked ingredient. */
interface Pick {
  variantId: string;
  name: string;
  detail: string;
  unit: string | null;
}

interface WasteRow {
  id: string;
  referenceId: string | null;
  name: string;
  unit: string;
  quantity: string;
  notes: string | null;
  recordedBy: string | null;
  createdAt: string;
}

const REASONS = ["Dropped", "Burnt", "Spoiled", "Past its date", "Sent back"];
const DECIMAL = /^\d+(\.\d{0,4})?$/;
const plain = (v: string) => (v.includes(".") ? v.replace(/0+$/, "").replace(/\.$/, "") : v);

/**
 * Kitchen waste: food thrown away, written off so stock stays true. A dish's
 * ingredients go, by its recipe; an ingredient goes itself. Each write-off is
 * a row in the stock ledger, never an edit. A dish voided on a bill after the
 * kitchen made it is written off the same way, from the till.
 */
export default function KitchenWastePage() {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState("");
  const [rows, setRows] = useState<WasteRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [item, setItem] = useState<Pick | null>(null);
  const [quantity, setQuantity] = useState("1");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const load = useCallback(async (branch: string) => {
    if (!branch) return;
    setLoading(true);
    try {
      setRows((await api.get<WasteRow[]>("/restaurant/waste", { query: { branchId: branch, limit: 100 } })) ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the waste log.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void api
      .get<{ items: Branch[] }>("/branches", { query: { limit: 200 } })
      .then((list) => {
        const items = list?.items ?? [];
        setBranches(items);
        if (items[0]) setBranchId(items[0].id);
        else setLoading(false);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : "Could not load branches.");
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    void load(branchId);
  }, [branchId, load]);

  const validQuantity = DECIMAL.test(quantity.trim()) && Money.isPositive(Money.toMinor(quantity.trim()));

  async function submit() {
    if (!item || !validQuantity || !reason.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const result = await api.post<{ moved: Array<{ name: string; quantity: string }> }>("/restaurant/waste", {
        branchId,
        variantId: item.variantId,
        quantity: quantity.trim(),
        reason: reason.trim(),
      });
      setSuccess(`Written off: ${result.moved.map((m) => `${plain(m.quantity)} × ${m.name}`).join(", ")}.`);
      setItem(null);
      setQuantity("1");
      setReason("");
      await load(branchId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not record the waste.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Kitchen Waste</h1>
          <p className="mt-1.5 max-w-2xl text-sm text-muted-foreground">
            Food that went in the bin. Writing it off takes it out of stock with the reason, so the shelf count stays true and waste shows up in the
            reports. A dish takes its recipe&apos;s ingredients with it.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {branches.length > 1 && (
            <SelectField size="sm" aria-label="Branch" value={branchId} onValueChange={setBranchId} options={branches.map((b) => ({ value: b.id, label: b.name }))} />
          )}
          <Button variant="outline" size="sm" onClick={() => void load(branchId)} disabled={loading}>
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} /> Refresh
          </Button>
        </div>
      </div>

      {success && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-600 dark:text-emerald-400" role="status">
          <div className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4" /><span>{success}</span></div>
          <button type="button" aria-label="Dismiss" onClick={() => setSuccess(null)} className="cursor-pointer"><X className="h-3.5 w-3.5" /></button>
        </div>
      )}
      {error && (
        <div className="flex items-center justify-between rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive" role="alert">
          <div className="flex items-center gap-2"><AlertCircle className="h-4 w-4" /><span>{error}</span></div>
          <button type="button" aria-label="Dismiss" onClick={() => setError(null)} className="cursor-pointer"><X className="h-3.5 w-3.5" /></button>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[24rem_1fr]">
        <Card className="space-y-4 p-5">
          <h2 className="text-sm font-semibold text-foreground">Write something off</h2>
          {item ? (
            <div className="flex items-center justify-between gap-2 rounded-lg border bg-muted/40 px-3 py-2">
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-foreground">{item.name}</span>
                <span className="text-xs text-muted-foreground">{item.detail}</span>
              </span>
              <button type="button" aria-label="Choose something else" onClick={() => setItem(null)} className="cursor-pointer rounded p-1 text-muted-foreground hover:text-foreground">
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <ItemPicker onPick={setItem} />
          )}

          <div className="space-y-1.5">
            <label htmlFor="waste-quantity" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              How many{item?.unit ? ` (${item.unit})` : ""}
            </label>
            <Input id="waste-quantity" inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} aria-invalid={!validQuantity} className="w-32 tabular-nums" />
          </div>

          <fieldset className="space-y-2">
            <legend className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Why</legend>
            <div className="flex flex-wrap gap-2">
              {REASONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  aria-pressed={reason === r}
                  onClick={() => setReason(r)}
                  className={cn("cursor-pointer rounded-lg border px-3 py-1.5 text-xs", reason === r ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground hover:text-foreground")}
                >
                  {r}
                </button>
              ))}
            </div>
            <Input aria-label="Reason" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder="Or type one" />
          </fieldset>

          <Button className="w-full" onClick={() => void submit()} disabled={!item || !validQuantity || !reason.trim() || saving || !branchId}>
            <Trash className="h-4 w-4" /> {saving ? "Writing off…" : "Write off"}
          </Button>
        </Card>

        <Card className="p-5">
          <h2 className="mb-3 text-sm font-semibold text-foreground">Recent waste</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs uppercase tracking-wider text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">When</th>
                  <th className="py-2 pr-3 font-medium">What left stock</th>
                  <th className="py-2 pr-3 text-right font-medium">Quantity</th>
                  <th className="py-2 pr-3 font-medium">Why</th>
                  <th className="py-2 font-medium">By</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b last:border-0">
                    <td className="whitespace-nowrap py-2 pr-3 text-muted-foreground">{new Date(r.createdAt).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" })}</td>
                    <td className="py-2 pr-3 font-medium text-foreground">{r.name}</td>
                    <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{plain(r.quantity)} {r.unit}</td>
                    <td className="py-2 pr-3 text-muted-foreground">{r.notes ?? "—"}</td>
                    <td className="py-2 text-muted-foreground">{r.recordedBy ?? "—"}</td>
                  </tr>
                ))}
                {!loading && rows.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-muted-foreground">Nothing written off at this branch yet.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </div>
  );
}

/** Search dishes that have a recipe, and stocked ingredients, in one box. */
function ItemPicker({ onPick }: { onPick: (p: Pick) => void }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Pick[]>([]);

  useEffect(() => {
    const term = query.trim();
    if (term.length < 2) {
      setResults([]);
      return;
    }
    const timer = setTimeout(() => {
      void api
        .get<Array<{ variantId: string; name: string; kind: "dish" | "ingredient"; sku: string | null; unit: string | null; componentCount: number }>>("/restaurant/waste/items", { query: { search: term } })
        .then((list) =>
          setResults(
            (list ?? []).map((i) => ({
              variantId: i.variantId,
              name: i.name,
              detail: i.kind === "dish" ? `Dish · ${i.componentCount} ${i.componentCount === 1 ? "ingredient" : "ingredients"}` : `Ingredient · ${i.sku ?? ""}`,
              unit: i.unit,
            })),
          ),
        )
        .catch(() => setResults([]));
    }, 250);
    return () => clearTimeout(timer);
  }, [query]);

  return (
    <div className="space-y-2">
      <label htmlFor="waste-search" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        What was thrown away
      </label>
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
        <Input id="waste-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="A dish or an ingredient" className="pl-8" />
      </div>
      {query.trim().length >= 2 && (
        <ul className="max-h-60 overflow-auto rounded-lg border">
          {results.map((r) => (
            <li key={r.variantId}>
              <button type="button" onClick={() => onPick(r)} className="w-full cursor-pointer px-3 py-2 text-left text-sm hover:bg-muted">
                <span className="block font-medium text-foreground">{r.name}</span>
                <span className="text-xs text-muted-foreground">{r.detail}</span>
              </button>
            </li>
          ))}
          {results.length === 0 && <li className="px-3 py-3 text-sm text-muted-foreground">Nothing matches. A dish needs a recipe to be written off.</li>}
        </ul>
      )}
    </div>
  );
}
