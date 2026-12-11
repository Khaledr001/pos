"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AlertCircle, CheckCircle2, ChefHat, Pencil, Plus, Printer, RefreshCw, Search, Trash2, X } from "lucide-react";
import { KITCHEN_PRINTER_ADDRESS, KITCHEN_STATION_CODE } from "@devsfleet/shared-types";
import { api } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { SelectField } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

interface Station {
  id: string;
  branchId: string;
  branchName: string;
  code: string;
  name: string;
  printerAddress: string | null;
  paperWidth: number;
  copies: number;
  sortOrder: number;
  isActive: boolean;
}

interface Routing {
  codes: string[];
  categories: Array<{
    id: string;
    name: string;
    path: string;
    depth: number;
    kitchenStation: string | null;
    effectiveStation: string | null;
  }>;
}

interface Branch {
  id: string;
  name: string;
}

interface StationForm {
  branchId: string;
  code: string;
  name: string;
  printerAddress: string;
  paperWidth: "58" | "80";
  copies: number;
  isActive: boolean;
}

const BLANK: StationForm = { branchId: "", code: "", name: "", printerAddress: "", paperWidth: "80", copies: 1, isActive: true };

/** Shown per page of the routing table; a 5,000-line catalogue can have hundreds of categories. */
const ROUTING_PAGE = 60;

/**
 * Kitchen printers: where each part of an order is printed.
 *
 * A station (grill, bar, cold) is set up per branch with its printer's
 * network address; the tills print to it directly over the shop's network,
 * so the kitchen keeps getting tickets when the internet is down. Routing is
 * by station code, shared across branches: send "Burgers" to `grill` once
 * and every branch with a grill station prints burgers there.
 */
export default function KitchenPrintersPage() {
  const [stations, setStations] = useState<Station[]>([]);
  const [routing, setRouting] = useState<Routing | null>(null);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Station | null>(null);
  const [form, setForm] = useState<StationForm>(BLANK);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [query, setQuery] = useState("");
  const [show, setShow] = useState<"" | "routed" | "unrouted">("");
  const [limit, setLimit] = useState(ROUTING_PAGE);
  const [savingCategory, setSavingCategory] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [list, routes, branchList] = await Promise.all([
        api.get<Station[]>("/restaurant/kitchen-stations"),
        api.get<Routing>("/restaurant/kitchen-routing"),
        api.get<{ items: Branch[] }>("/branches", { query: { limit: 200 } }),
      ]);
      setStations(list ?? []);
      setRouting(routes ?? { codes: [], categories: [] });
      setBranches(branchList?.items ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the kitchen printers.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const byBranch = useMemo(() => {
    const groups = new Map<string, { name: string; stations: Station[] }>();
    for (const s of stations) {
      const group = groups.get(s.branchId) ?? { name: s.branchName, stations: [] };
      group.stations.push(s);
      groups.set(s.branchId, group);
    }
    return [...groups.entries()];
  }, [stations]);

  /** One label per code: the name the first branch gave it ("grill — Grill"). */
  const codeOptions = useMemo(() => {
    const names = new Map<string, string>();
    for (const s of stations) if (!names.has(s.code)) names.set(s.code, s.name);
    return (routing?.codes ?? []).map((code) => ({ value: code, label: names.get(code) ? `${names.get(code)} (${code})` : code }));
  }, [routing, stations]);

  const visibleCategories = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (routing?.categories ?? []).filter((c) => {
      if (q && !c.name.toLowerCase().includes(q) && !c.path.toLowerCase().includes(q)) return false;
      if (show === "routed") return c.effectiveStation !== null;
      if (show === "unrouted") return c.effectiveStation === null;
      return true;
    });
  }, [routing, query, show]);

  function openCreate() {
    setEditing(null);
    setForm({ ...BLANK, branchId: branches.length === 1 ? branches[0]!.id : "" });
    setFormError(null);
    setOpen(true);
  }

  function openEdit(station: Station) {
    setEditing(station);
    setForm({
      branchId: station.branchId,
      code: station.code,
      name: station.name,
      printerAddress: station.printerAddress ?? "",
      paperWidth: station.paperWidth === 58 ? "58" : "80",
      copies: station.copies,
      isActive: station.isActive,
    });
    setFormError(null);
    setOpen(true);
  }

  /** Checked here so the form says what's wrong beside the fields; the API checks the same. */
  function problem(): string | null {
    if (!editing && !form.branchId) return "Choose the branch this station is in.";
    if (!editing && !KITCHEN_STATION_CODE.test(form.code.trim().toLowerCase()))
      return "The code is lowercase letters, digits, - or _, e.g. grill or cold-bar.";
    if (!form.name.trim()) return "Give the station a name, e.g. Grill.";
    const address = form.printerAddress.trim();
    if (address && !KITCHEN_PRINTER_ADDRESS.test(address))
      return "The printer address looks like tcp://192.168.1.50:9100 (a network printer) or /dev/usb/lp0.";
    return null;
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const why = problem();
    if (why) {
      setFormError(why);
      return;
    }
    const fields = {
      name: form.name.trim(),
      printerAddress: form.printerAddress.trim() || null,
      paperWidth: Number(form.paperWidth),
      copies: form.copies,
      isActive: form.isActive,
    };
    setSaving(true);
    setFormError(null);
    try {
      if (editing) await api.patch(`/restaurant/kitchen-stations/${editing.id}`, fields);
      else await api.post("/restaurant/kitchen-stations", { ...fields, branchId: form.branchId, code: form.code.trim().toLowerCase() });
      setSuccess(`“${fields.name}” saved. Tills pick it up on their next sync.`);
      setOpen(false);
      await load();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Could not save the station.");
    } finally {
      setSaving(false);
    }
  }

  async function remove(station: Station) {
    if (!window.confirm(`Remove “${station.name}” at ${station.branchName}? Dishes routed to “${station.code}” stop printing at that branch.`)) return;
    setError(null);
    try {
      await api.delete(`/restaurant/kitchen-stations/${station.id}`);
      setSuccess(`“${station.name}” removed.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove the station.");
    }
  }

  async function route(categoryId: string, code: string) {
    setSavingCategory(categoryId);
    setError(null);
    try {
      await api.put(`/restaurant/kitchen-routing/categories/${categoryId}`, { kitchenStation: code || null });
      setRouting((await api.get<Routing>("/restaurant/kitchen-routing")) ?? routing);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not change where that category prints.");
    } finally {
      setSavingCategory(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Kitchen Printers</h1>
          <p className="mt-1.5 max-w-2xl text-sm text-muted-foreground">
            Each station prints the part of an order it cooks. The tills print straight to these printers over the shop network,
            so tickets keep printing when the internet is down. Prices are never printed on a kitchen ticket.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
            Refresh
          </Button>
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-4 w-4" />
            Add Station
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

      {!loading && stations.length === 0 && !error && (
        <Card className="flex flex-col items-center gap-3 px-6 py-12 text-center">
          <ChefHat className="h-8 w-8 text-muted-foreground" aria-hidden />
          <div>
            <p className="text-sm font-semibold text-foreground">No kitchen stations yet</p>
            <p className="mt-1 text-xs text-muted-foreground">Start with the places that cook: a grill, a cold kitchen, a bar.</p>
          </div>
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-3.5 w-3.5" /> Add Station
          </Button>
        </Card>
      )}

      {byBranch.map(([branchId, group]) => (
        <section key={branchId} className="space-y-3">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{group.name}</h2>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {group.stations.map((station) => (
              <Card key={station.id} className={cn("flex flex-col gap-2 p-4", !station.isActive && "opacity-70")}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="truncate text-sm font-semibold text-foreground">{station.name}</h3>
                    <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">{station.code}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {!station.isActive && <Badge variant="secondary">Off</Badge>}
                    <button type="button" onClick={() => openEdit(station)} aria-label={`Edit ${station.name}`} className="cursor-pointer p-1.5 text-muted-foreground hover:text-foreground">
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button type="button" onClick={() => void remove(station)} aria-label={`Remove ${station.name}`} className="cursor-pointer p-1.5 text-muted-foreground hover:text-destructive">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <p className={cn("flex items-center gap-1.5 text-xs", station.printerAddress ? "text-foreground" : "text-amber-600 dark:text-amber-400")}>
                  <Printer className="h-3.5 w-3.5 shrink-0" aria-hidden />
                  <span className="truncate font-mono">{station.printerAddress ?? "No printer set: tickets wait at the till"}</span>
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {station.paperWidth}mm paper{station.copies > 1 ? ` · ${station.copies} copies` : ""}
                </p>
              </Card>
            ))}
          </div>
        </section>
      ))}

      {routing && (
        <Card className="space-y-4 p-4">
          <div>
            <h2 className="text-sm font-semibold text-foreground">Where each category prints</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              A sub-category follows its parent unless you set its own. A dish can override its category from the options button
              in the menu items list. Items with no station, like bottled drinks, aren’t sent to the kitchen.
            </p>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input
                aria-label="Find a category"
                placeholder="Find a category"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setLimit(ROUTING_PAGE);
                }}
                className="pl-8"
              />
            </div>
            <SelectField
              size="md"
              label="Show"
              className="sm:w-48"
              value={show}
              onValueChange={(v) => {
                setShow(v as typeof show);
                setLimit(ROUTING_PAGE);
              }}
              options={[
                { value: "", label: "All categories" },
                { value: "routed", label: "Sent to a station" },
                { value: "unrouted", label: "Not sent to kitchen" },
              ]}
            />
          </div>

          {codeOptions.length === 0 ? (
            <p className="text-xs text-muted-foreground">Add a station first, then choose which categories it prints.</p>
          ) : visibleCategories.length === 0 ? (
            <p className="text-xs text-muted-foreground">No categories match.</p>
          ) : (
            <ul className="divide-y divide-border/60">
              {visibleCategories.slice(0, limit).map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-3 py-2">
                  <div className="min-w-0 flex-1" style={{ paddingLeft: `${Math.min(c.depth, 4) * 0.9}rem` }}>
                    <p className="truncate text-sm text-foreground">{c.name}</p>
                    {!c.kitchenStation && c.effectiveStation && (
                      <p className="text-[11px] text-muted-foreground">Follows its parent: {c.effectiveStation}</p>
                    )}
                  </div>
                  <SelectField
                    size="sm"
                    className="w-52"
                    label={`Station for ${c.name}`}
                    disabled={savingCategory === c.id}
                    value={c.kitchenStation ?? ""}
                    onValueChange={(v) => void route(c.id, v)}
                    options={[{ value: "", label: c.depth > 0 ? "Same as parent" : "Not sent to kitchen" }, ...codeOptions]}
                  />
                </li>
              ))}
            </ul>
          )}
          {visibleCategories.length > limit && (
            <Button variant="outline" size="sm" onClick={() => setLimit((n) => n + ROUTING_PAGE)}>
              Show more ({visibleCategories.length - limit} left)
            </Button>
          )}
        </Card>
      )}

      <Dialog open={open} onOpenChange={(o) => !o && setOpen(false)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing ? `Edit ${editing.name}` : "Add kitchen station"}</DialogTitle>
            <DialogDescription>
              {editing
                ? `${editing.branchName} · code ${editing.code}. The code can’t change, because dishes are routed by it.`
                : "Use the same code at every branch for the same kind of station, so one routing works everywhere."}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={save} className="space-y-4">
            {!editing && (
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label htmlFor="station-branch" className="mb-1.5 block text-xs font-medium text-foreground">Branch *</label>
                  <SelectField
                    id="station-branch"
                    size="sm"
                    value={form.branchId}
                    placeholder="Choose a branch"
                    onValueChange={(v) => setForm({ ...form, branchId: v })}
                    options={branches.map((b) => ({ value: b.id, label: b.name }))}
                  />
                </div>
                <div>
                  <label htmlFor="station-code" className="mb-1.5 block text-xs font-medium text-foreground">Code *</label>
                  <Input
                    id="station-code"
                    maxLength={30}
                    value={form.code}
                    onChange={(e) => setForm({ ...form, code: e.target.value.toLowerCase() })}
                    placeholder="grill"
                    className="font-mono"
                    list="station-codes"
                  />
                  <datalist id="station-codes">
                    {routing?.codes.map((code) => <option key={code} value={code} />)}
                  </datalist>
                </div>
              </div>
            )}

            <div>
              <label htmlFor="station-name" className="mb-1.5 block text-xs font-medium text-foreground">Name *</label>
              <Input id="station-name" maxLength={60} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Grill" />
              <p className="mt-1 text-[11px] text-muted-foreground">Printed at the top of every ticket.</p>
            </div>

            <div>
              <label htmlFor="station-printer" className="mb-1.5 block text-xs font-medium text-foreground">Printer address</label>
              <Input
                id="station-printer"
                maxLength={200}
                value={form.printerAddress}
                onChange={(e) => setForm({ ...form, printerAddress: e.target.value })}
                placeholder="tcp://192.168.1.50:9100"
                className="font-mono"
              />
              <p className="mt-1 text-[11px] text-muted-foreground">
                A network thermal printer’s IP and port (9100 for most). Give it a fixed IP on the router so it doesn’t move.
                Leave blank to set it later; tickets wait at the till until it’s set.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label htmlFor="station-paper" className="mb-1.5 block text-xs font-medium text-foreground">Paper width</label>
                <SelectField
                  id="station-paper"
                  size="sm"
                  value={form.paperWidth}
                  onValueChange={(v) => setForm({ ...form, paperWidth: v as "58" | "80" })}
                  options={[
                    { value: "80", label: "80mm" },
                    { value: "58", label: "58mm" },
                  ]}
                />
              </div>
              <div>
                <label htmlFor="station-copies" className="mb-1.5 block text-xs font-medium text-foreground">Copies</label>
                <Input
                  id="station-copies"
                  type="number"
                  min={1}
                  max={5}
                  value={form.copies}
                  onChange={(e) => setForm({ ...form, copies: Math.min(5, Math.max(1, Math.floor(Number(e.target.value) || 1))) })}
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="h-4 w-4" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />
              Print tickets at this station
            </label>

            {formError && (
              <div className="flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive" role="alert">
                <AlertCircle className="h-4 w-4 shrink-0" /><span>{formError}</span>
              </div>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={saving}>{saving ? "Saving..." : editing ? "Save Changes" : "Add Station"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
