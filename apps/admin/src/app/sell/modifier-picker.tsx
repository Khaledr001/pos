"use client";

import { useEffect, useMemo, useState } from "react";
import { Check } from "lucide-react";
import { Money } from "@devsfleet/shared-utils";
import type { HeldModifier } from "@/lib/held-carts";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/** What `GET /restaurant/products/:id/options` answers: only what can be chosen now. */
export interface OptionGroup {
  id: string;
  name: string;
  minSelect: number;
  maxSelect: number;
  modifiers: Array<{ id: string; name: string; priceDelta: string }>;
}

/** One option on a cart line, snapshotted when chosen. Same shape a parked cart stores. */
export type OptionChoice = HeldModifier;

/**
 * A dish's options ("Choose a side", "Extras") and a note for the kitchen.
 *
 * The group's minimum is enforced here and only here, as on the till: the
 * server checks what was chosen and what it cost, but a required side is about
 * the kitchen getting a complete order.
 */
export function ModifierPicker({
  open,
  title,
  basePrice,
  groups,
  initial,
  initialNote = "",
  confirmLabel,
  format,
  onClose,
  onConfirm,
}: {
  open: boolean;
  title: string;
  /** The dish's own price, before options. */
  basePrice: string;
  groups: OptionGroup[];
  initial?: OptionChoice[];
  initialNote?: string;
  confirmLabel: string;
  format: (minor: Money.Minor4) => string;
  onClose: () => void;
  onConfirm: (modifiers: OptionChoice[], kitchenNote: string) => void;
}) {
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!open) return;
    setChosen(new Set((initial ?? []).map((m) => m.modifierId)));
    setNote(initialNote);
  }, [open, initial, initialNote]);

  const countIn = (group: OptionGroup) => group.modifiers.filter((m) => chosen.has(m.id)).length;

  function toggle(group: OptionGroup, modifierId: string) {
    setChosen((current) => {
      const next = new Set(current);
      if (next.has(modifierId)) {
        next.delete(modifierId);
        return next;
      }
      // A pick-one group swaps the choice rather than refusing the click.
      if (group.maxSelect === 1) for (const m of group.modifiers) next.delete(m.id);
      else if (countIn(group) >= group.maxSelect) return current;
      next.add(modifierId);
      return next;
    });
  }

  const selection = useMemo<OptionChoice[]>(
    () =>
      groups.flatMap((group) =>
        group.modifiers
          .filter((m) => chosen.has(m.id))
          .map((m) => ({ modifierId: m.id, groupId: group.id, groupName: group.name, name: m.name, priceDelta: m.priceDelta })),
      ),
    [groups, chosen],
  );

  const missing = groups.find((group) => countIn(group) < group.minSelect) ?? null;
  const unitPrice = selection.reduce(
    (sum, m) => Money.add(sum, Money.toMinor(m.priceDelta)),
    Money.toMinor(basePrice || "0"),
  );

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{format(Money.toMinor(basePrice || "0"))} before options</DialogDescription>
        </DialogHeader>

        <div className="max-h-[60vh] space-y-5 overflow-y-auto pr-1">
          {groups.map((group) => {
            const count = countIn(group);
            const full = group.maxSelect > 1 && count >= group.maxSelect;
            const single = group.maxSelect === 1;
            return (
              <fieldset key={group.id}>
                <legend className="mb-2 flex w-full items-baseline justify-between gap-2">
                  <span className="text-sm font-semibold">{group.name}</span>
                  <span className="flex items-center gap-2 text-[11px] text-muted-foreground">
                    {rule(group)}
                    {group.minSelect > 0 && (
                      <span
                        className={cn(
                          "rounded px-1.5 py-0.5 text-[10px] font-semibold",
                          count >= group.minSelect
                            ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                            : "bg-amber-500/10 text-amber-700 dark:text-amber-400",
                        )}
                      >
                        Required
                      </span>
                    )}
                  </span>
                </legend>
                <div role={single ? "radiogroup" : "group"} aria-label={group.name} className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {group.modifiers.map((modifier) => {
                    const on = chosen.has(modifier.id);
                    const delta = Money.toMinor(modifier.priceDelta);
                    return (
                      <button
                        key={modifier.id}
                        type="button"
                        role={single ? "radio" : "checkbox"}
                        aria-checked={on}
                        disabled={!on && full}
                        onClick={() => toggle(group, modifier.id)}
                        className={cn(
                          "flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs font-medium transition-colors",
                          on ? "border-primary bg-primary/10" : "border-input hover:bg-accent",
                          !on && full && "cursor-not-allowed opacity-40",
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            aria-hidden
                            className={cn(
                              "flex size-4 shrink-0 items-center justify-center border",
                              single ? "rounded-full" : "rounded",
                              on ? "border-primary bg-primary text-primary-foreground" : "border-input",
                            )}
                          >
                            {on && <Check className="size-3" strokeWidth={3} />}
                          </span>
                          <span className="truncate">{modifier.name}</span>
                        </span>
                        {delta !== 0n && (
                          <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                            {Money.isPositive(delta) ? "+" : "−"}
                            {Money.toDecimalString(Money.abs(delta), 2)}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            );
          })}

          <div>
            <label htmlFor="sell-kitchen-note" className="mb-1 block text-xs font-medium">
              Note for the kitchen
            </label>
            <Input
              id="sell-kitchen-note"
              value={note}
              onChange={(e) => setNote(e.target.value.slice(0, 200))}
              placeholder="No onion, well done…"
              autoComplete="off"
              className="h-9 text-xs"
            />
          </div>
        </div>

        <DialogFooter className="items-center gap-2 sm:justify-between">
          <p className="text-[11px] text-muted-foreground" role="status">
            {missing
              ? `Choose ${missing.minSelect === 1 ? "one" : `at least ${missing.minSelect}`} from “${missing.name}”.`
              : ""}
          </p>
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button disabled={missing !== null} onClick={() => onConfirm(selection, note.trim())} className="min-w-36">
              {confirmLabel} · {format(unitPrice)}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function rule(group: OptionGroup): string {
  if (group.maxSelect === 1) return group.minSelect === 1 ? "Pick 1" : "Pick up to 1";
  if (group.minSelect === group.maxSelect) return `Pick ${group.maxSelect}`;
  if (group.minSelect > 0) return `Pick ${group.minSelect}–${group.maxSelect}`;
  return `Up to ${group.maxSelect}`;
}
