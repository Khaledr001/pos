"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AlertCircle, CheckCircle2, CookingPot, Plus, Save, Search, Trash2, X } from "lucide-react";
import { Money } from "@devsfleet/shared-utils";
import { api } from "@/lib/api-client";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

type Kind = "dish" | "option";

interface RecipeItem {
  id: string;
  kind: Kind;
  name: string;
  groupName: string | null;
  sku: string | null;
  componentCount: number;
}

interface Ingredient {
  variantId: string;
  name: string;
  sku: string;
  unit: string;
  purchasePrice: string | null;
}

interface Recipe {
  kind: Kind;
  id: string;
  name: string;
  sellingPrice: string | null;
  components: Array<{
    componentVariantId: string;
    name: string;
    sku: string;
    unit: string;
    quantity: string;
    wastePercent: string;
    unitCost: string | null;
  }>;
}

/** One row being edited: the inputs stay strings, as typed. */
interface Row {
  componentVariantId: string;
  name: string;
  sku: string;
  unit: string;
  unitCost: string | null;
  quantity: string;
  wastePercent: string;
}

const DECIMAL = /^\d+(\.\d{0,4})?$/;
const valid = (v: string) => DECIMAL.test(v.trim());

/** A row's cost: quantity plus waste, times the unit cost. Null when it can't be worked out. */
function rowCost(row: Row): Money.Minor4 | null {
  if (!row.unitCost || !valid(row.quantity) || !valid(row.wastePercent || "0")) return null;
  const quantity = Money.toMinor(row.quantity.trim());
  const used = Money.add(quantity, Money.percentOf(quantity, row.wastePercent.trim() || "0"));
  return Money.multiplyByQuantity(Money.toMinor(row.unitCost), Money.toDecimalString(used, 4));
}

/** Quantities shown without trailing zeros: 0.1500 → 0.15. */
const plain = (v: string) => (v.includes(".") ? v.replace(/0+$/, "").replace(/\.$/, "") : v);

/**
 * Recipes: what a dish, or an option on it, takes out of stock each time it
 * sells. A sale deducts the ingredients instead of the dish, and the dish's
 * cost on the sale is what they cost, so food cost falls out of the ordinary
 * margin reports.
 */
export default function RecipesPage() {
  const [items, setItems] = useState<RecipeItem[]>([]);
  const [kind, setKind] = useState<Kind>("dish");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<RecipeItem | null>(null);
  const [recipe, setRecipe] = useState<Recipe | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const loadItems = useCallback(async () => {
    try {
      setItems((await api.get<RecipeItem[]>("/restaurant/recipes")) ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the menu.");
    }
  }, []);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  const open = useCallback(async (item: RecipeItem) => {
    setSelected(item);
    setError(null);
    setSuccess(null);
    try {
      const next = await api.get<Recipe>(`/restaurant/recipes/${item.kind}/${item.id}`);
      setRecipe(next);
      setRows(
        next.components.map((c) => ({
          componentVariantId: c.componentVariantId,
          name: c.name,
          sku: c.sku,
          unit: c.unit,
          unitCost: c.unitCost,
          quantity: plain(c.quantity),
          wastePercent: plain(c.wastePercent),
        })),
      );
      setDirty(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the recipe.");
    }
  }, []);

  const shown = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return items.filter(
      (i) => i.kind === kind && (!needle || i.name.toLowerCase().includes(needle) || (i.groupName ?? "").toLowerCase().includes(needle) || (i.sku ?? "").toLowerCase().includes(needle)),
    );
  }, [items, kind, search]);

  const costs = rows.map(rowCost);
  const total = rows.length > 0 && costs.every((c) => c !== null) ? costs.reduce<Money.Minor4>((sum, c) => Money.add(sum, c!), 0n) : null;
  const price = recipe?.sellingPrice ? Money.toMinor(recipe.sellingPrice) : null;
  const foodCost = total !== null && price !== null && Money.isPositive(price) ? Money.divideByQuantity(Money.multiplyByQuantity(total, "100"), Money.toDecimalString(price, 4)) : null;
  const invalid = rows.some((r) => !valid(r.quantity) || !Money.isPositive(Money.toMinor(r.quantity.trim() || "0")) || !valid(r.wastePercent || "0"));

  function edit(index: number, patch: Partial<Row>) {
    setRows((current) => current.map((r, i) => (i === index ? { ...r, ...patch } : r)));
    setDirty(true);
  }

  function add(ingredient: Ingredient) {
    if (rows.some((r) => r.componentVariantId === ingredient.variantId)) return;
    setRows((current) => [
      ...current,
      { componentVariantId: ingredient.variantId, name: ingredient.name, sku: ingredient.sku, unit: ingredient.unit, unitCost: ingredient.purchasePrice, quantity: "", wastePercent: "0" },
    ]);
    setDirty(true);
  }

  async function save() {
    if (!selected) return;
    setSaving(true);
    setError(null);
    try {
      await api.put(`/restaurant/recipes/${selected.kind}/${selected.id}`, {
        components: rows.map((r) => ({ componentVariantId: r.componentVariantId, quantity: r.quantity.trim(), wastePercent: r.wastePercent.trim() || "0" })),
      });
      setSuccess(rows.length > 0 ? `Saved. Each ${selected.name} sold now takes these from stock.` : `Recipe removed from ${selected.name}.`);
      await Promise.all([open(selected), loadItems()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the recipe.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Recipes</h1>
        <p className="mt-1.5 max-w-3xl text-sm text-muted-foreground">
          What each dish, and each option on it, uses from stock. When one sells, its ingredients leave stock instead of the dish, and the sale records
          what they cost. Quantities are in each ingredient&apos;s own unit: 0.15 of mince counted by the kg is 150 g.
        </p>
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

      <div className="grid gap-6 lg:grid-cols-[22rem_1fr]">
        <Card className="flex max-h-[calc(100vh-14rem)] flex-col gap-3 p-4">
          <div role="tablist" aria-label="Recipe for" className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
            {(["dish", "option"] as const).map((k) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={kind === k}
                onClick={() => setKind(k)}
                className={cn("cursor-pointer rounded-md px-3 py-1.5 text-sm font-medium", kind === k ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
              >
                {k === "dish" ? "Dishes" : "Options"}
              </button>
            ))}
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input aria-label="Find a dish or option" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={kind === "dish" ? "Find a dish" : "Find an option"} className="pl-8" />
          </div>
          <ul className="-mx-1 min-h-0 flex-1 space-y-1 overflow-auto px-1">
            {shown.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => void open(item)}
                  className={cn(
                    "flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm",
                    selected?.id === item.id ? "border-primary bg-primary/5" : "border-transparent hover:bg-muted",
                  )}
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-foreground">{item.name}</span>
                    {item.groupName && <span className="block truncate text-xs text-muted-foreground">{item.groupName}</span>}
                  </span>
                  {item.componentCount > 0 ? (
                    <Badge variant="secondary" className="shrink-0">{item.componentCount} {item.componentCount === 1 ? "ingredient" : "ingredients"}</Badge>
                  ) : (
                    <span className="shrink-0 text-xs text-muted-foreground">No recipe</span>
                  )}
                </button>
              </li>
            ))}
            {shown.length === 0 && (
              <li className="px-2 py-6 text-center text-sm text-muted-foreground">
                {kind === "dish"
                  ? "No dishes. A dish here is a menu item whose own stock isn't counted; anything counted in stock is an ingredient."
                  : "No options. Add them under Menu Options."}
              </li>
            )}
          </ul>
        </Card>

        <Card className="p-5">
          {!selected || !recipe ? (
            <div className="flex h-64 flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground">
              <CookingPot className="h-8 w-8" />
              Choose a dish or an option to see what goes into it.
            </div>
          ) : (
            <div className="space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-foreground">{recipe.name}</h2>
                  <p className="text-sm text-muted-foreground">
                    {recipe.kind === "dish" ? "Sells for" : "Adds"} {formatMoney(recipe.sellingPrice)} · per {recipe.kind === "dish" ? "dish" : "time it's chosen"}
                  </p>
                </div>
                <div className="flex gap-2">
                  {recipe.components.length > 0 && (
                    <Button variant="outline" size="sm" disabled={saving} onClick={() => { setRows([]); setDirty(true); }}>
                      <Trash2 className="h-4 w-4" /> Clear
                    </Button>
                  )}
                  <Button size="sm" onClick={() => void save()} disabled={!dirty || saving || invalid}>
                    <Save className="h-4 w-4" /> {saving ? "Saving…" : "Save recipe"}
                  </Button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs uppercase tracking-wider text-muted-foreground">
                      <th className="py-2 pr-3 font-medium">Ingredient</th>
                      <th className="py-2 pr-3 font-medium">Quantity</th>
                      <th className="py-2 pr-3 font-medium">Waste %</th>
                      <th className="py-2 pr-3 text-right font-medium">Cost</th>
                      <th className="py-2" aria-label="Remove" />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, index) => {
                      const cost = costs[index] ?? null;
                      const badQuantity = row.quantity !== "" && (!valid(row.quantity) || !Money.isPositive(Money.toMinor(row.quantity.trim() || "0")));
                      return (
                        <tr key={row.componentVariantId} className="border-b last:border-0">
                          <td className="py-2 pr-3">
                            <span className="block font-medium text-foreground">{row.name}</span>
                            <span className="text-xs text-muted-foreground">{row.sku}</span>
                          </td>
                          <td className="py-2 pr-3">
                            <div className="flex items-center gap-1.5">
                              <Input
                                aria-label={`Quantity of ${row.name} in ${row.unit}`}
                                aria-invalid={badQuantity || row.quantity === ""}
                                inputMode="decimal"
                                value={row.quantity}
                                onChange={(e) => edit(index, { quantity: e.target.value })}
                                className="h-8 w-24 text-right tabular-nums"
                                placeholder="0"
                              />
                              <span className="text-xs text-muted-foreground">{row.unit}</span>
                            </div>
                          </td>
                          <td className="py-2 pr-3">
                            <Input
                              aria-label={`Waste allowance for ${row.name}, percent`}
                              inputMode="decimal"
                              value={row.wastePercent}
                              onChange={(e) => edit(index, { wastePercent: e.target.value })}
                              className="h-8 w-20 text-right tabular-nums"
                            />
                          </td>
                          <td className="py-2 pr-3 text-right tabular-nums">
                            {cost !== null ? formatMoney(Money.toDecimalString(cost, 4)) : <span className="text-xs text-muted-foreground">{row.unitCost ? "—" : "No price"}</span>}
                          </td>
                          <td className="py-2 text-right">
                            <button
                              type="button"
                              aria-label={`Remove ${row.name}`}
                              onClick={() => { setRows((current) => current.filter((_, i) => i !== index)); setDirty(true); }}
                              className="cursor-pointer rounded p-1.5 text-muted-foreground hover:text-destructive"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                    {rows.length === 0 && (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-sm text-muted-foreground">
                          No recipe: selling it takes nothing from stock{recipe.kind === "dish" ? "" : " beyond the dish's own recipe"}.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <IngredientPicker onPick={add} exclude={rows.map((r) => r.componentVariantId)} />

              <dl className="grid gap-3 rounded-lg bg-muted/50 p-4 text-sm sm:grid-cols-3">
                <div>
                  <dt className="text-xs text-muted-foreground">Ingredients cost</dt>
                  <dd className="text-lg font-semibold tabular-nums text-foreground">{total !== null ? formatMoney(Money.toDecimalString(total, 4)) : "—"}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Food cost</dt>
                  <dd className="text-lg font-semibold tabular-nums text-foreground">{foodCost !== null ? `${Money.toDecimalString(foodCost, 1)}%` : "—"}</dd>
                </div>
                <p className="text-xs text-muted-foreground sm:self-center">
                  At list purchase prices. A sale uses each ingredient&apos;s average cost at its branch.
                  {total === null && rows.length > 0 && " An ingredient with no purchase price leaves the total unknown."}
                </p>
              </dl>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

/** Find a stocked product and add it as an ingredient. */
function IngredientPicker({ onPick, exclude }: { onPick: (i: Ingredient) => void; exclude: string[] }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Ingredient[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const term = query.trim();
    if (term.length < 2) {
      setResults([]);
      return;
    }
    setBusy(true);
    const timer = setTimeout(() => {
      void api
        .get<Ingredient[]>("/restaurant/recipes/ingredients", { query: { search: term } })
        .then((list) => setResults(list ?? []))
        .catch(() => setResults([]))
        .finally(() => setBusy(false));
    }, 250);
    return () => clearTimeout(timer);
  }, [query]);

  const shown = results.filter((r) => !exclude.includes(r.variantId));
  return (
    <div className="space-y-2">
      <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground" htmlFor="ingredient-search">
        Add an ingredient
      </label>
      <div className="relative">
        <Plus className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
        <Input id="ingredient-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search stocked products by name or SKU" className="pl-8" />
      </div>
      {query.trim().length >= 2 && (
        <ul className="max-h-56 overflow-auto rounded-lg border">
          {shown.map((r) => (
            <li key={r.variantId}>
              <button
                type="button"
                onClick={() => { onPick(r); setQuery(""); }}
                className="flex w-full cursor-pointer items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-muted"
              >
                <span className="min-w-0">
                  <span className="block truncate font-medium text-foreground">{r.name}</span>
                  <span className="text-xs text-muted-foreground">{r.sku} · counted by {r.unit}</span>
                </span>
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{r.purchasePrice ? `${formatMoney(r.purchasePrice)} / ${r.unit}` : "No price"}</span>
              </button>
            </li>
          ))}
          {!busy && shown.length === 0 && <li className="px-3 py-3 text-sm text-muted-foreground">No stocked product matches.</li>}
        </ul>
      )}
    </div>
  );
}
