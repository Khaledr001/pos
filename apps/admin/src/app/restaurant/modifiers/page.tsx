"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertCircle, ArrowDown, ArrowUp, CheckCircle2, ListChecks, Pencil, Plus, RefreshCw, Trash2, X } from "lucide-react";
import { api } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { ModifierGroup } from "../restaurant-state";


/** A choice being edited: `id` absent until saved; `key` keeps React rows stable meanwhile. */
interface DraftChoice {
  key: string;
  id?: string;
  name: string;
  priceDelta: string;
  isActive: boolean;
}

const PRICE = /^-?\d+(\.\d{1,2})?$/;

function ruleText(group: Pick<ModifierGroup, "minSelect" | "maxSelect">): string {
  const { minSelect: min, maxSelect: max } = group;
  if (max === 1) return min === 1 ? "Pick exactly 1" : "Pick up to 1";
  if (min === max) return `Pick exactly ${max}`;
  return min > 0 ? `Pick ${min} to ${max}` : `Pick up to ${max}`;
}

/**
 * The choices a dish can come with: "Choose a side" (pick exactly 1),
 * "Extras" (up to 5, each priced). Which dishes offer a group is set per
 * product, from the Products list.
 */
export default function ModifierGroupsPage() {
  const [groups, setGroups] = useState<ModifierGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<ModifierGroup | null>(null);
  const [name, setName] = useState("");
  const [minSelect, setMinSelect] = useState(0);
  const [maxSelect, setMaxSelect] = useState(1);
  const [isActive, setIsActive] = useState(true);
  const [choices, setChoices] = useState<DraftChoice[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setGroups((await api.get<ModifierGroup[]>("/restaurant/modifier-groups")) ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the menu options.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function blankChoice(): DraftChoice {
    return { key: crypto.randomUUID(), name: "", priceDelta: "0", isActive: true };
  }

  function openCreate() {
    setEditing(null);
    setName("");
    setMinSelect(0);
    setMaxSelect(1);
    setIsActive(true);
    setChoices([blankChoice(), blankChoice()]);
    setFormError(null);
    setOpen(true);
  }

  function openEdit(group: ModifierGroup) {
    setEditing(group);
    setName(group.name);
    setMinSelect(group.minSelect);
    setMaxSelect(group.maxSelect);
    setIsActive(group.isActive);
    setChoices(group.modifiers.map((m) => ({ key: m.id, id: m.id, name: m.name, priceDelta: m.priceDelta, isActive: m.isActive })));
    setFormError(null);
    setOpen(true);
  }

  function updateChoice(key: string, next: Partial<DraftChoice>) {
    setChoices((list) => list.map((c) => (c.key === key ? { ...c, ...next } : c)));
  }

  function move(index: number, by: -1 | 1) {
    setChoices((list) => {
      const target = index + by;
      if (target < 0 || target >= list.length) return list;
      const next = [...list];
      [next[index], next[target]] = [next[target]!, next[index]!];
      return next;
    });
  }

  /** Checked here so the form says what's wrong beside the fields; the API checks the same. */
  function problem(kept: DraftChoice[]): string | null {
    if (!name.trim()) return "Give the group a name, e.g. “Choose a side”.";
    if (kept.length === 0) return "Add at least one choice.";
    if (kept.some((c) => !PRICE.test(c.priceDelta.trim()))) return "Each price is a number like 4 or 2.50 (0 for no charge).";
    if (maxSelect < Math.max(1, minSelect)) return "The most a customer can pick can't be below the least they must pick.";
    const active = kept.filter((c) => c.isActive).length;
    if (minSelect > active) return `Customers must pick ${minSelect}, but only ${active} choice${active === 1 ? " is" : "s are"} switched on.`;
    return null;
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    // A row left completely blank is a row nobody filled in, not a mistake.
    const kept = choices.filter((c) => c.name.trim() !== "" || c.id);
    const why = problem(kept);
    if (why) {
      setFormError(why);
      return;
    }
    const body = {
      name: name.trim(),
      minSelect,
      maxSelect,
      isActive,
      modifiers: kept.map((c) => ({
        ...(c.id ? { id: c.id } : {}),
        name: c.name.trim(),
        priceDelta: c.priceDelta.trim(),
        isActive: c.isActive,
      })),
    };
    setSaving(true);
    setFormError(null);
    try {
      if (editing) await api.patch(`/restaurant/modifier-groups/${editing.id}`, body);
      else await api.post("/restaurant/modifier-groups", { ...body, sortOrder: groups.length });
      setSuccess(`“${body.name}” saved.`);
      setOpen(false);
      await load();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Could not save the group.");
    } finally {
      setSaving(false);
    }
  }

  async function remove(group: ModifierGroup) {
    const dishes = group.productCount > 0 ? ` It is offered on ${group.productCount} dish${group.productCount === 1 ? "" : "es"}, which will stop asking for it.` : "";
    if (!window.confirm(`Remove “${group.name}”?${dishes} Past receipts keep their choices.`)) return;
    setError(null);
    try {
      await api.delete(`/restaurant/modifier-groups/${group.id}`);
      setSuccess(`“${group.name}” removed.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove the group.");
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Menu Options</h1>
          <p className="mt-1.5 max-w-2xl text-sm text-muted-foreground">
            Choices a dish comes with: a side to pick, extras that cost more. Choose which dishes offer each group from the{" "}
            <Link href="/products" className="text-primary-text underline underline-offset-2 decoration-primary-text/40 hover:decoration-primary-text">
              Products list
            </Link>{" "}
            (the options button on a product).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
            Refresh
          </Button>
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-4 w-4" />
            Add Group
          </Button>
        </div>
      </div>

      {success && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-success" role="status">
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

      {!loading && groups.length === 0 && !error && (
        <Card className="flex flex-col items-center gap-3 px-6 py-12 text-center">
          <ListChecks className="h-8 w-8 text-muted-foreground" aria-hidden />
          <div>
            <p className="text-sm font-semibold text-foreground">No option groups yet</p>
            <p className="mt-1 text-xs text-muted-foreground">Start with something like “Choose a side” or “Extras”.</p>
          </div>
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-3.5 w-3.5" /> Add Group
          </Button>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {groups.map((group) => (
          <Card key={group.id} className={cn("flex flex-col gap-3 p-4", !group.isActive && "opacity-70")}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="truncate text-sm font-semibold text-foreground">{group.name}</h2>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  {ruleText(group)}
                  {group.minSelect > 0 ? " · required" : ""} · {group.productCount} dish{group.productCount === 1 ? "" : "es"}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {!group.isActive && <Badge variant="secondary">Off</Badge>}
                <button
                  type="button"
                  onClick={() => openEdit(group)}
                  aria-label={`Edit ${group.name}`}
                  className="cursor-pointer p-1.5 text-muted-foreground hover:text-foreground"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void remove(group)}
                  aria-label={`Remove ${group.name}`}
                  className="cursor-pointer p-1.5 text-muted-foreground hover:text-destructive"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <ul className="divide-y divide-border/60 text-xs">
              {group.modifiers.map((m) => (
                <li key={m.id} className={cn("flex items-center justify-between gap-2 py-1.5", !m.isActive && "text-muted-foreground line-through")}>
                  <span className="truncate">{m.name}</span>
                  <span className="shrink-0 font-mono tabular-nums text-muted-foreground">
                    {Number(m.priceDelta) === 0 ? "—" : `${Number(m.priceDelta) > 0 ? "+" : ""}${m.priceDelta}`}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>

      <Dialog open={open} onOpenChange={(o) => !o && setOpen(false)}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{editing ? `Edit ${editing.name}` : "Add option group"}</DialogTitle>
            <DialogDescription>
              Removing a choice hides it from the tills; past receipts keep showing it.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={save} className="space-y-4">
            <div>
              <label htmlFor="group-name" className="mb-1.5 block text-xs font-medium text-foreground">Name *</label>
              <Input id="group-name" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Choose a side" />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label htmlFor="group-min" className="mb-1.5 block text-xs font-medium text-foreground">Must pick at least</label>
                <Input
                  id="group-min"
                  type="number"
                  min={0}
                  max={20}
                  value={minSelect}
                  onChange={(e) => setMinSelect(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
                />
                <p className="mt-1 text-[11px] text-muted-foreground">0 makes it optional.</p>
              </div>
              <div>
                <label htmlFor="group-max" className="mb-1.5 block text-xs font-medium text-foreground">Can pick at most</label>
                <Input
                  id="group-max"
                  type="number"
                  min={1}
                  max={20}
                  value={maxSelect}
                  onChange={(e) => setMaxSelect(Math.max(1, Math.floor(Number(e.target.value) || 1)))}
                />
                <p className="mt-1 text-[11px] text-muted-foreground">{ruleText({ minSelect, maxSelect })}</p>
              </div>
            </div>

            <fieldset>
              <legend className="mb-1.5 text-xs font-medium text-foreground">Choices</legend>
              <div className="mb-1 grid grid-cols-[1fr_6.5rem_auto] gap-2 px-0.5 text-[11px] text-muted-foreground">
                <span>Name</span>
                <span>Adds to price</span>
                <span className="sr-only">Actions</span>
              </div>
              <ul className="space-y-2">
                {choices.map((choice, index) => (
                  <li key={choice.key} className="grid grid-cols-[1fr_6.5rem_auto] items-center gap-2">
                    <Input
                      aria-label={`Choice ${index + 1} name`}
                      maxLength={100}
                      value={choice.name}
                      onChange={(e) => updateChoice(choice.key, { name: e.target.value })}
                      placeholder={index === 0 ? "e.g. Fries" : "e.g. Salad"}
                      className={cn(!choice.isActive && "text-muted-foreground line-through")}
                    />
                    <Input
                      aria-label={`Choice ${index + 1} extra price`}
                      inputMode="decimal"
                      value={choice.priceDelta}
                      onChange={(e) => updateChoice(choice.key, { priceDelta: e.target.value })}
                      className="font-mono"
                    />
                    <div className="flex items-center">
                      <label className="flex cursor-pointer items-center p-1.5" title={choice.isActive ? "On at the tills" : "Off at the tills"}>
                        <input
                          type="checkbox"
                          className="h-3.5 w-3.5"
                          aria-label={`Offer ${choice.name || `choice ${index + 1}`}`}
                          checked={choice.isActive}
                          onChange={(e) => updateChoice(choice.key, { isActive: e.target.checked })}
                        />
                      </label>
                      <button type="button" aria-label="Move up" disabled={index === 0} onClick={() => move(index, -1)} className="cursor-pointer p-1.5 text-muted-foreground hover:text-foreground disabled:opacity-30">
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button type="button" aria-label="Move down" disabled={index === choices.length - 1} onClick={() => move(index, 1)} className="cursor-pointer p-1.5 text-muted-foreground hover:text-foreground disabled:opacity-30">
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove ${choice.name || `choice ${index + 1}`}`}
                        onClick={() => setChoices((list) => list.filter((c) => c.key !== choice.key))}
                        className="cursor-pointer p-1.5 text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
              <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => setChoices((list) => [...list, blankChoice()])}>
                <Plus className="h-3.5 w-3.5" /> Add choice
              </Button>
            </fieldset>

            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="h-4 w-4" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
              Offer this group at the tills
            </label>

            {formError && (
              <div className="flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive" role="alert">
                <AlertCircle className="h-4 w-4 shrink-0" /><span>{formError}</span>
              </div>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={saving}>{saving ? "Saving..." : editing ? "Save Changes" : "Create Group"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
