"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, LayoutGrid, Pencil, Plus, RefreshCw, Save, Trash2, X } from "lucide-react";
import { api } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { SelectField } from "@/components/ui/select";

interface Area {
  id: string;
  branchId: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
}

interface Table {
  id: string;
  branchId: string;
  areaId: string | null;
  label: string;
  seats: number;
  shape: "square" | "round" | "rect";
  x: number;
  y: number;
  w: number;
  h: number;
  isActive: boolean;
  openTabs: number;
}

interface Branch {
  id: string;
  name: string;
}

/** Pixels per grid cell on screen. Positions are stored in cells, so a till draws the same plan at its own size. */
const CELL = 36;
const COLS = 60;
const ROWS = 40;
/** Pointer travel before a press becomes a drag, so a tap still just selects. */
const DRAG_THRESHOLD = 4;

type Position = Pick<Table, "x" | "y" | "w" | "h">;

/**
 * The floor plan: dining areas and the tables in them, per branch.
 *
 * Tables are dragged on a grid; every move can also be made from the
 * keyboard (arrows move the chosen table a cell, Shift+arrows resize it), and
 * the exact numbers are in the panel beside it. Positions are saved together
 * with Save layout, so rearranging a room is one change the tills pick up on
 * their next sync, not a dozen half-moved states.
 */
export default function FloorPlanPage() {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState("");
  const [areas, setAreas] = useState<Area[]>([]);
  const [tables, setTables] = useState<Table[]>([]);
  const [area, setArea] = useState<string>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [moved, setMoved] = useState<Record<string, Position>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [areaName, setAreaName] = useState("");
  const [renaming, setRenaming] = useState<Area | null>(null);

  const load = useCallback(async (branch: string) => {
    if (!branch) return;
    setLoading(true);
    setError(null);
    try {
      const floor = await api.get<{ areas: Area[]; tables: Table[] }>("/restaurant/floor", { query: { branchId: branch } });
      setAreas(floor?.areas ?? []);
      setTables(floor?.tables ?? []);
      setMoved({});
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the floor plan.");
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
    setSelectedId(null);
    setArea("all");
    void load(branchId);
  }, [branchId, load]);

  const placed = useMemo(() => tables.map((t) => ({ ...t, ...(moved[t.id] ?? {}) })), [tables, moved]);
  const visible = placed.filter((t) => area === "all" || t.areaId === area);
  const selected = placed.find((t) => t.id === selectedId) ?? null;
  const dirty = Object.keys(moved).length;

  const place = useCallback((id: string, next: Position) => {
    const clamped = {
      w: Math.min(Math.max(next.w, 1), 12),
      h: Math.min(Math.max(next.h, 1), 12),
      x: 0,
      y: 0,
    };
    clamped.x = Math.min(Math.max(next.x, 0), COLS - clamped.w);
    clamped.y = Math.min(Math.max(next.y, 0), ROWS - clamped.h);
    setMoved((m) => ({ ...m, [id]: clamped }));
  }, []);

  async function saveLayout() {
    if (dirty === 0) return;
    setSaving(true);
    setError(null);
    try {
      await api.put("/restaurant/floor/tables/arrangement", {
        tables: Object.entries(moved).map(([id, p]) => ({ id, ...p })),
      });
      setSuccess("Layout saved. Tills pick it up on their next sync.");
      await load(branchId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the layout.");
    } finally {
      setSaving(false);
    }
  }

  /** The first spot on the grid a 2×2 table fits without overlapping another. */
  function freeSpot(): { x: number; y: number } {
    const taken = (x: number, y: number) => placed.some((t) => x < t.x + t.w && x + 2 > t.x && y < t.y + t.h && y + 2 > t.y);
    for (let y = 0; y < ROWS - 2; y += 1) for (let x = 0; x < COLS - 2; x += 1) if (!taken(x, y)) return { x, y };
    return { x: 0, y: 0 };
  }

  function nextLabel(): string {
    const numbers = tables.map((t) => Number(t.label)).filter((n) => Number.isInteger(n));
    return String((numbers.length ? Math.max(...numbers) : 0) + 1);
  }

  async function addTable() {
    setError(null);
    try {
      const created = await api.post<Table>("/restaurant/floor/tables", {
        branchId,
        areaId: area === "all" ? null : area,
        label: nextLabel(),
        ...freeSpot(),
      });
      await load(branchId);
      if (created) setSelectedId(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add the table.");
    }
  }

  async function updateTable(id: string, fields: Partial<Omit<Table, "id" | "branchId" | "openTabs">>) {
    setError(null);
    try {
      await api.patch(`/restaurant/floor/tables/${id}`, fields);
      await load(branchId);
      setSelectedId(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the table.");
    }
  }

  async function removeTable(table: Table) {
    if (!window.confirm(`Remove table ${table.label}? It disappears from every till at this branch.`)) return;
    setError(null);
    try {
      await api.delete(`/restaurant/floor/tables/${table.id}`);
      setSelectedId(null);
      await load(branchId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove the table.");
    }
  }

  async function saveArea(e: React.FormEvent) {
    e.preventDefault();
    const name = areaName.trim();
    if (!name) return;
    setError(null);
    try {
      if (renaming) await api.patch(`/restaurant/floor/areas/${renaming.id}`, { name });
      else await api.post("/restaurant/floor/areas", { branchId, name, sortOrder: areas.length });
      setAreaName("");
      setRenaming(null);
      await load(branchId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the area.");
    }
  }

  async function removeArea(target: Area) {
    if (!window.confirm(`Remove the area “${target.name}”? Its tables stay, without an area.`)) return;
    try {
      await api.delete(`/restaurant/floor/areas/${target.id}`);
      if (area === target.id) setArea("all");
      await load(branchId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove the area.");
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Floor Plan</h1>
          <p className="mt-1.5 max-w-2xl text-sm text-muted-foreground">
            The tables waiters open bills on. Drag a table to move it, or select it and use the arrow keys (Shift + arrows to resize).
            Every till at the branch shows this plan, and who is sitting where.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          {branches.length > 1 && (
            <SelectField
              size="sm"
              aria-label="Branch"
              value={branchId}
              onValueChange={setBranchId}
              options={branches.map((b) => ({ value: b.id, label: b.name }))}
            />
          )}
          <Button variant="outline" size="sm" onClick={() => void load(branchId)} disabled={loading}>
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
            Refresh
          </Button>
          <Button variant="outline" size="sm" onClick={() => void addTable()} disabled={!branchId}>
            <Plus className="h-4 w-4" />
            Add Table
          </Button>
          <Button size="sm" onClick={() => void saveLayout()} disabled={dirty === 0 || saving}>
            <Save className="h-4 w-4" />
            {dirty > 0 ? `Save layout (${dirty})` : "Layout saved"}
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

      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Areas</span>
          {[{ id: "all", name: "All tables" } as const, ...areas].map((a) => (
            <span key={a.id} className="inline-flex items-center">
              <button
                type="button"
                aria-pressed={area === a.id}
                onClick={() => setArea(a.id)}
                className={cn(
                  "cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-medium",
                  area === a.id ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:text-foreground",
                )}
              >
                {a.name}
              </button>
              {"branchId" in a && area === a.id && (
                <>
                  <button type="button" aria-label={`Rename ${a.name}`} className="cursor-pointer p-1.5 text-muted-foreground hover:text-foreground" onClick={() => { setRenaming(a); setAreaName(a.name); }}>
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button type="button" aria-label={`Remove ${a.name}`} className="cursor-pointer p-1.5 text-muted-foreground hover:text-destructive" onClick={() => void removeArea(a)}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </>
              )}
            </span>
          ))}
          <form onSubmit={saveArea} className="ml-auto flex items-center gap-2">
            <Input aria-label={renaming ? "New area name" : "New area"} value={areaName} maxLength={60} onChange={(e) => setAreaName(e.target.value)} placeholder={renaming ? renaming.name : "e.g. Terrace"} className="h-8 w-44" />
            <Button type="submit" size="sm" variant="outline" disabled={!areaName.trim()}>
              {renaming ? "Rename" : "Add area"}
            </Button>
            {renaming && (
              <Button type="button" size="sm" variant="ghost" onClick={() => { setRenaming(null); setAreaName(""); }}>
                Cancel
              </Button>
            )}
          </form>
        </div>
      </Card>

      <div className="flex flex-col gap-4 xl:flex-row">
        <Card className="min-w-0 flex-1 overflow-auto p-0">
          {!loading && tables.length === 0 ? (
            <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
              <LayoutGrid className="h-8 w-8 text-muted-foreground" aria-hidden />
              <p className="text-sm font-semibold text-foreground">No tables at this branch yet</p>
              <Button size="sm" onClick={() => void addTable()}>
                <Plus className="h-3.5 w-3.5" /> Add the first table
              </Button>
            </div>
          ) : (
            <Grid tables={visible} selectedId={selectedId} onSelect={setSelectedId} onPlace={place} />
          )}
        </Card>

        <Card className="w-full shrink-0 p-4 xl:w-80">
          {selected ? (
            <TableEditor
              key={selected.id + selected.label + selected.seats + selected.shape + selected.areaId + String(selected.isActive)}
              table={selected}
              areas={areas}
              onPlace={(p) => place(selected.id, p)}
              onSave={(fields) => void updateTable(selected.id, fields)}
              onRemove={() => void removeTable(selected)}
            />
          ) : (
            <p className="text-sm text-muted-foreground">Select a table to change its name, seats, shape or area.</p>
          )}
        </Card>
      </div>
    </div>
  );
}

function Grid({
  tables,
  selectedId,
  onSelect,
  onPlace,
}: {
  tables: Table[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onPlace: (id: string, p: Position) => void;
}) {
  const drag = useRef<{ id: string; startX: number; startY: number; from: Position; moving: boolean } | null>(null);

  const onKeyDown = (table: Table) => (e: React.KeyboardEvent) => {
    const step: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const delta = step[e.key];
    if (!delta) return;
    e.preventDefault();
    const [dx, dy] = delta;
    if (e.shiftKey) onPlace(table.id, { ...table, w: table.w + dx, h: table.h + dy });
    else onPlace(table.id, { ...table, x: table.x + dx, y: table.y + dy });
  };

  return (
    <div
      className="relative"
      style={{
        width: COLS * CELL,
        height: ROWS * CELL,
        backgroundSize: `${CELL}px ${CELL}px`,
        backgroundImage: "linear-gradient(to right, var(--border) 1px, transparent 1px), linear-gradient(to bottom, var(--border) 1px, transparent 1px)",
      }}
    >
      {tables.map((table) => (
        <button
          key={table.id}
          type="button"
          aria-label={`Table ${table.label}, ${table.seats} seats, at column ${table.x + 1}, row ${table.y + 1}`}
          aria-pressed={selectedId === table.id}
          onClick={() => onSelect(table.id)}
          onKeyDown={onKeyDown(table)}
          onPointerDown={(e) => {
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
            drag.current = { id: table.id, startX: e.clientX, startY: e.clientY, from: table, moving: false };
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (!d || d.id !== table.id) return;
            const dx = e.clientX - d.startX;
            const dy = e.clientY - d.startY;
            if (!d.moving && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
            d.moving = true;
            onPlace(table.id, { ...d.from, x: d.from.x + Math.round(dx / CELL), y: d.from.y + Math.round(dy / CELL) });
          }}
          onPointerUp={() => {
            if (drag.current?.moving) onSelect(table.id);
            drag.current = null;
          }}
          className={cn(
            "absolute flex cursor-grab touch-none select-none flex-col items-center justify-center border-2 text-center active:cursor-grabbing",
            table.shape === "round" ? "rounded-full" : "rounded-lg",
            selectedId === table.id ? "border-primary bg-primary/15 ring-2 ring-primary/40" : "border-border bg-card hover:border-primary/50",
            !table.isActive && "opacity-50",
          )}
          style={{ left: table.x * CELL + 3, top: table.y * CELL + 3, width: table.w * CELL - 6, height: table.h * CELL - 6 }}
        >
          <span className="text-sm font-bold text-foreground">{table.label}</span>
          <span className="text-[10px] text-muted-foreground">{table.seats} seats</span>
          {table.openTabs > 0 && <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-400">bill open</span>}
        </button>
      ))}
    </div>
  );
}

function TableEditor({
  table,
  areas,
  onPlace,
  onSave,
  onRemove,
}: {
  table: Table;
  areas: Area[];
  onPlace: (p: Position) => void;
  onSave: (fields: Partial<Omit<Table, "id" | "branchId" | "openTabs">>) => void;
  onRemove: () => void;
}) {
  const [label, setLabel] = useState(table.label);
  const [seats, setSeats] = useState(table.seats);
  const [shape, setShape] = useState(table.shape);
  const [areaId, setAreaId] = useState(table.areaId ?? "");
  const [isActive, setIsActive] = useState(table.isActive);
  const changed = label.trim() !== table.label || seats !== table.seats || shape !== table.shape || (areaId || null) !== table.areaId || isActive !== table.isActive;

  const num = (value: string, fallback: number) => (Number.isFinite(Number(value)) ? Number(value) : fallback);

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!label.trim()) return;
        onSave({ label: label.trim(), seats, shape, areaId: areaId || null, isActive });
      }}
    >
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-foreground">Table {table.label}</h2>
        {table.openTabs > 0 && <Badge variant="secondary">Bill open</Badge>}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="table-label" className="mb-1.5 block text-xs font-medium text-foreground">Name *</label>
          <Input id="table-label" maxLength={20} value={label} onChange={(e) => setLabel(e.target.value)} />
        </div>
        <div>
          <label htmlFor="table-seats" className="mb-1.5 block text-xs font-medium text-foreground">Seats</label>
          <Input id="table-seats" type="number" min={1} max={50} value={seats} onChange={(e) => setSeats(Math.max(1, num(e.target.value, seats)))} />
        </div>
      </div>
      <div>
        <label htmlFor="table-shape" className="mb-1.5 block text-xs font-medium text-foreground">Shape</label>
        <SelectField
          id="table-shape"
          size="sm"
          value={shape}
          onValueChange={(v) => setShape(v as Table["shape"])}
          options={[
            { value: "square", label: "Square" },
            { value: "rect", label: "Rectangle" },
            { value: "round", label: "Round" },
          ]}
        />
      </div>
      <div>
        <label htmlFor="table-area" className="mb-1.5 block text-xs font-medium text-foreground">Area</label>
        <SelectField
          id="table-area"
          size="sm"
          value={areaId}
          placeholder="No area"
          onValueChange={setAreaId}
          options={[{ value: "", label: "No area" }, ...areas.map((a) => ({ value: a.id, label: a.name }))]}
        />
      </div>
      <fieldset>
        <legend className="mb-1.5 text-xs font-medium text-foreground">Position and size (grid cells)</legend>
        <div className="grid grid-cols-4 gap-2">
          {(["x", "y", "w", "h"] as const).map((key) => (
            <label key={key} className="text-[11px] text-muted-foreground">
              {{ x: "Column", y: "Row", w: "Width", h: "Depth" }[key]}
              <Input
                type="number"
                min={key === "x" || key === "y" ? 1 : 1}
                value={key === "x" || key === "y" ? table[key] + 1 : table[key]}
                onChange={(e) => {
                  const value = num(e.target.value, 0);
                  onPlace({ ...table, [key]: key === "x" || key === "y" ? value - 1 : value });
                }}
                className="mt-1 h-8"
              />
            </label>
          ))}
        </div>
        <p className="mt-1 text-[11px] text-muted-foreground">Position changes are saved with Save layout.</p>
      </fieldset>
      <label className="flex items-center gap-2 text-sm text-foreground">
        <input type="checkbox" className="h-4 w-4" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
        In use (uncheck to hide it from the tills)
      </label>
      <div className="flex gap-2">
        <Button type="submit" size="sm" className="flex-1" disabled={!changed || !label.trim()}>
          Save table
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={onRemove}
          disabled={table.openTabs > 0}
          title={table.openTabs > 0 ? "A bill is open on this table. Settle or move it first." : undefined}
        >
          <Trash2 className="h-3.5 w-3.5" /> Remove
        </Button>
      </div>
    </form>
  );
}
