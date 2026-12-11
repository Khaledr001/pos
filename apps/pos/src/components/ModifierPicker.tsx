import { Money } from "@devsfleet/shared-utils";
import { Check } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { amount, money } from "../lib/money.js";
import type { PosModifierChoice, PosModifierGroup, PosProduct } from "../lib/pos-data.js";
import { Dialog } from "./Dialog.js";

/**
 * Options on a dish: "Choose a side", "Extras", plus a note for the kitchen.
 *
 * The group's minimum is enforced here and only here. The server checks what
 * was chosen and what it cost, but a required side is about the kitchen ticket
 * being complete, so it is the till that won't add the dish without one.
 */
export function ModifierPicker({
  open,
  product,
  groups,
  initial,
  initialNote = "",
  confirmLabel = "Add",
  onClose,
  onConfirm,
}: {
  open: boolean;
  product: PosProduct | null;
  groups: PosModifierGroup[];
  /** The line's current choices, when editing one already on the bill. */
  initial?: PosModifierChoice[];
  initialNote?: string;
  confirmLabel?: string;
  onClose: () => void;
  onConfirm: (modifiers: PosModifierChoice[], kitchenNote: string) => void;
}) {
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!open) return;
    setChosen(new Set((initial ?? []).map((m) => m.modifierId)));
    setNote(initialNote);
  }, [open, initial, initialNote]);

  const countIn = (group: PosModifierGroup) => group.modifiers.filter((m) => chosen.has(m.id)).length;

  function toggle(group: PosModifierGroup, modifierId: string) {
    setChosen((current) => {
      const next = new Set(current);
      if (next.has(modifierId)) {
        next.delete(modifierId);
        return next;
      }
      // A pick-one group swaps the choice rather than refusing the tap.
      if (group.maxSelect === 1) for (const m of group.modifiers) next.delete(m.id);
      else if (countIn(group) >= group.maxSelect) return current;
      next.add(modifierId);
      return next;
    });
  }

  const selection = useMemo<PosModifierChoice[]>(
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
    Money.toMinor(product?.sellingPrice ?? "0"),
  );

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={product?.name ?? "Options"}
      description={product ? `${money(Money.toMinor(product.sellingPrice))} before options` : undefined}
      width="lg"
      footer={
        <div className="flex w-full items-center justify-between gap-3">
          <p className="text-xs font-medium text-(--pos-text-3)" role="status">
            {missing ? `Choose ${missing.minSelect === 1 ? "one" : `at least ${missing.minSelect}`} from “${missing.name}”.` : ""}
          </p>
          <div className="flex gap-2.5">
            <button type="button" className="btn btn-ghost text-xs" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary min-w-40 text-xs font-bold"
              disabled={missing !== null}
              onClick={() => onConfirm(selection, note.trim())}
            >
              {confirmLabel} · {money(unitPrice)}
            </button>
          </div>
        </div>
      }
    >
      <div className="max-h-[60vh] space-y-5 overflow-y-auto pr-1">
        {groups.map((group) => {
          const count = countIn(group);
          const full = group.maxSelect > 1 && count >= group.maxSelect;
          return (
            <fieldset key={group.id}>
              <legend className="mb-2 flex w-full items-baseline justify-between gap-2">
                <span className="text-sm font-bold text-(--pos-text)">{group.name}</span>
                <span className="text-[11px] font-semibold text-(--pos-text-3)">
                  {rule(group)}
                  {group.minSelect > 0 && (
                    <span
                      className={[
                        "ml-2 rounded px-1.5 py-0.5 text-[10px] font-bold",
                        count >= group.minSelect ? "bg-signal-green/10 text-signal-green" : "bg-signal-amber/10 text-signal-amber",
                      ].join(" ")}
                    >
                      Required
                    </span>
                  )}
                </span>
              </legend>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {group.modifiers.map((modifier) => {
                  const on = chosen.has(modifier.id);
                  const delta = Money.toMinor(modifier.priceDelta);
                  return (
                    <button
                      key={modifier.id}
                      type="button"
                      role={group.maxSelect === 1 ? "radio" : "checkbox"}
                      aria-checked={on}
                      disabled={!on && full}
                      onClick={() => toggle(group, modifier.id)}
                      className={[
                        "flex min-h-12 cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs font-semibold transition-colors",
                        on
                          ? "border-(--pos-accent) bg-(--pos-accent)/10 text-(--pos-text)"
                          : "border-(--pos-border) bg-(--pos-raised) text-(--pos-text-2) hover:bg-(--pos-hover)",
                        !on && full ? "cursor-not-allowed opacity-40" : "",
                      ].join(" ")}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span
                          aria-hidden
                          className={[
                            "flex size-4 shrink-0 items-center justify-center border",
                            group.maxSelect === 1 ? "rounded-full" : "rounded",
                            on ? "border-(--pos-accent) bg-(--pos-accent) text-black" : "border-(--pos-border)",
                          ].join(" ")}
                        >
                          {on && <Check className="size-3" strokeWidth={3} />}
                        </span>
                        <span className="truncate">{modifier.name}</span>
                      </span>
                      {delta !== 0n && (
                        <span className="num shrink-0 font-mono text-[11px] text-(--pos-text-3)">
                          {Money.isPositive(delta) ? "+" : "−"}
                          {amount(Money.abs(delta))}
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
          <label htmlFor="kitchen-note" className="eyebrow mb-1 block">
            Note for the kitchen
          </label>
          <input
            id="kitchen-note"
            value={note}
            onChange={(e) => setNote(e.target.value.slice(0, 200))}
            placeholder="No onion, well done…"
            autoComplete="off"
            className="field border-(--pos-border) bg-(--pos-raised) text-xs text-(--pos-text)"
          />
        </div>
      </div>
    </Dialog>
  );
}

function rule(group: PosModifierGroup): string {
  if (group.maxSelect === 1) return group.minSelect === 1 ? "Pick 1" : "Pick up to 1";
  if (group.minSelect === group.maxSelect) return `Pick ${group.maxSelect}`;
  if (group.minSelect > 0) return `Pick ${group.minSelect}–${group.maxSelect}`;
  return `Up to ${group.maxSelect}`;
}
