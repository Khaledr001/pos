import type { Permission } from "@devsfleet/shared-types";
import { Money } from "@devsfleet/shared-utils";
import { ArrowLeft, ArrowRightLeft, ChefHat, Combine, CreditCard, Gift, MoreHorizontal, Printer, Send, Users, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Dialog } from "../components/Dialog.js";
import { ManagerOverrideDialog } from "../components/ManagerOverrideDialog.js";
import { ModifierPicker } from "../components/ModifierPicker.js";
import { ProductSearch } from "../components/ProductSearch.js";
import { amount } from "../lib/money.js";
import { posData, type PosModifierChoice, type PosModifierGroup, type PosProduct } from "../lib/pos-data.js";
import {
  cartLinesFor,
  chargedItemPrice,
  minutesOpen,
  owedItems,
  tabsApi,
  tabTitle,
  tabTotals,
  type PosFloor,
  type PosTab,
  type PosTabItem,
} from "../lib/tabs.js";
import { useAuth } from "../store/auth.js";
import { appliedServiceCharge, useCart } from "../store/cart.js";
import { useTerminalConfig } from "../store/terminal-config.js";

const REFRESH_MS = 3000;

const VOID_REASONS = ["Customer changed mind", "Ordered by mistake", "Kitchen error", "Took too long"];
const COMP_REASONS = ["Kitchen error", "Long wait", "Regular guest", "Manager's choice"];

type ItemAction = { kind: "void" | "comp"; item: PosTabItem } | null;

/**
 * One open bill. Dishes go on as they're ordered, and to the kitchen when the
 * waiter presses Send; anything not yet sent can be taken off freely. After
 * that a void or a comp needs a reason and a manager, because the food may
 * already be on the pass.
 *
 * Paying hands the unpaid items to the Sale screen, which takes the money the
 * way it always does. Choosing some items first pays only those: that is a
 * split by item or by seat, and the rest stay on the bill.
 */
export function Tab() {
  const { localId = "" } = useParams();
  const navigate = useNavigate();
  const config = useTerminalConfig();
  const cashier = useAuth((s) => s.cashier);
  const can = useAuth((s) => s.can);

  const [tab, setTab] = useState<PosTab | null>(null);
  const [missing, setMissing] = useState(false);
  const [seat, setSeat] = useState<number | null>(null);
  const [course, setCourse] = useState<number | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [options, setOptions] = useState<{ product: PosProduct; groups: PosModifierGroup[] } | null>(null);
  const [action, setAction] = useState<ItemAction>(null);
  const [moving, setMoving] = useState<"items" | "merge" | "transfer" | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [focusSignal, setFocusSignal] = useState(0);
  const [now, setNow] = useState(Date.now());

  const load = useCallback(() => {
    void tabsApi.get(localId).then((next) => {
      setNow(Date.now());
      if (!next) {
        setMissing(true);
        return;
      }
      // Merged into another bill (here or on another till): follow it.
      if (next.localId !== localId) navigate(`/tab/${next.localId}`, { replace: true });
      setTab(next);
      setSelected((current) => new Set([...current].filter((id) => next.items.some((i) => i.localId === id && !i.settled && !i.voidedAt))));
    });
  }, [localId, navigate]);

  useEffect(() => {
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  const owed = useMemo(() => (tab ? owedItems(tab) : []), [tab]);
  const unsent = owed.filter((i) => !i.sentAt);
  const open = tab?.status === "open" || tab?.status === "billed";

  const totals = useMemo(() => (tab ? tabTotals(tab, owed, config) : null), [tab, owed, config]);

  const run = async (fn: () => Promise<unknown>, done?: string) => {
    setMessage(null);
    try {
      await fn();
      if (done) setMessage({ tone: "ok", text: done });
    } catch (err) {
      setMessage({ tone: "error", text: err instanceof Error ? err.message : "That didn't work." });
    } finally {
      load();
    }
  };

  async function addProduct(product: PosProduct, modifiers: PosModifierChoice[] = [], note = "") {
    if (!tab) return;
    await run(() =>
      tabsApi.addItems(
        tab.localId,
        [
          {
            variantId: product.id,
            productName: product.name,
            variantName: product.variantName,
            sku: product.sku,
            quantity: "1",
            unitPrice: product.sellingPrice,
            taxPercent: product.taxPercent,
            modifiers,
            kitchenNote: note || null,
            seat,
            course,
          },
        ],
        cashier?.id ?? null,
      ),
    );
    setFocusSignal((n) => n + 1);
  }

  async function pick(product: PosProduct) {
    const groups = await posData.modifierGroups(product.productId);
    if (groups.length > 0) setOptions({ product, groups });
    else await addProduct(product);
  }

  async function send() {
    if (!tab) return;
    await run(async () => {
      const result = await tabsApi.send(tab.localId);
      setMessage({
        tone: "ok",
        text:
          result.sent === 0
            ? "Nothing new to send."
            : result.tickets > 0
              ? `Sent ${result.sent} item${result.sent === 1 ? "" : "s"} to the kitchen.`
              : `${result.sent} item${result.sent === 1 ? "" : "s"} marked sent. None of them print in the kitchen.`,
      });
    });
  }

  async function printBill() {
    if (!tab || !totals) return;
    const percent = appliedServiceCharge({ orderType: tab.orderType, covers: tab.covers, serviceChargeWaived: false }, config);
    const charge = totals.charges[0];
    await run(async () => {
      await tabsApi.printBill({
        title: tabTitle(tab),
        covers: tab.covers,
        waiterName: tab.waiterName,
        openedAt: tab.openedAt,
        lines: owed.map((item, index) => ({
          name: item.variantName ? `${item.productName} ${item.variantName}` : item.productName,
          quantity: item.quantity,
          total: Money.toDecimalString(totals.lines[index]?.total ?? 0n, 2),
          modifiers: item.modifiers.map((m) => m.name),
          comped: !!item.compedAt,
          seat: item.seat,
        })),
        subtotal: Money.toDecimalString(totals.subtotal, 2),
        discountAmount: Money.toDecimalString(totals.discountAmount, 2),
        serviceCharge: charge ? { label: `Service charge ${percent}%`, amount: Money.toDecimalString(charge.net, 2) } : null,
        taxAmount: Money.toDecimalString(totals.taxAmount, 2),
        total: Money.toDecimalString(totals.total, 2),
      });
      await tabsApi.change(tab.localId, { kind: "billed" });
    }, "Bill printed.");
  }

  function pay() {
    if (!tab) return;
    const items = selected.size > 0 ? owed.filter((i) => selected.has(i.localId)) : owed;
    if (items.length === 0) return;
    const cart = useCart.getState();
    if (cart.lines.length > 0 && !cart.tab && !confirm("There's an unfinished sale on the Sell screen. Replace it with this bill?")) return;
    cart.loadTab({ localId: tab.localId, title: tabTitle(tab) }, cartLinesFor(items, config), { orderType: tab.orderType, covers: tab.covers });
    navigate("/");
  }

  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const seats = [...new Set(owed.map((i) => i.seat).filter((s): s is number => s !== null))].sort((a, b) => a - b);

  if (missing) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-sm text-pos-text-3">
        <p>This bill isn't on this till yet. It will appear after the next sync.</p>
        <button type="button" className="btn" onClick={() => navigate("/floor")}>
          Back to tables
        </button>
      </div>
    );
  }
  if (!tab) return null;

  return (
    <div className="flex min-h-0 flex-1">
      <section className="flex min-w-0 flex-1 flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="btn btn-ghost" onClick={() => navigate("/floor")}>
            <ArrowLeft className="size-4" aria-hidden /> Tables
          </button>
          <Picker label="Seat" value={seat} max={Math.max(tab.covers ?? 0, 8)} onChange={setSeat} />
          <Picker label="Course" value={course} max={4} onChange={setCourse} />
        </div>
        {open ? (
          <ProductSearch autoFocusSignal={focusSignal} onPick={(product) => void pick(product)} />
        ) : (
          <p className="rounded-lg border border-pos-border bg-pos-raised p-4 text-sm text-pos-text-3">
            This bill is {tab.status === "voided" ? "voided" : "paid and closed"}. Open a new one from the floor for anything else.
          </p>
        )}
      </section>

      <aside className="flex w-[26rem] shrink-0 flex-col border-l border-pos-border bg-pos-panel">
        <header className="border-b border-pos-border p-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h1 className="text-xl font-bold text-pos-text">{tabTitle(tab)}</h1>
              <p className="text-xs text-pos-text-3">
                {minutesOpen(tab.openedAt, now)} min{tab.waiterName ? ` · ${tab.waiterName}` : ""}
                {tab.status === "billed" ? " · bill printed" : ""}
              </p>
            </div>
            {open && (
              <button
                type="button"
                className="btn btn-ghost text-xs"
                onClick={() => {
                  const value = prompt("How many guests?", String(tab.covers ?? ""));
                  const covers = Number(value);
                  if (value !== null && Number.isInteger(covers) && covers > 0 && covers <= 500) {
                    void run(() => tabsApi.change(tab.localId, { kind: "covers", covers }));
                  }
                }}
              >
                <Users className="size-4" aria-hidden /> {tab.covers ?? "—"}
              </button>
            )}
          </div>
          {open && (
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className="btn text-xs" onClick={() => setMoving("transfer")}>
                <ArrowRightLeft className="size-4" aria-hidden /> Move table
              </button>
              <button type="button" className="btn text-xs" onClick={() => setMoving("merge")}>
                <Combine className="size-4" aria-hidden /> Merge into…
              </button>
              {owed.length === 0 && (
                <button
                  type="button"
                  className="btn text-xs text-signal-red"
                  onClick={() => void run(async () => {
                    await tabsApi.change(tab.localId, { kind: "void", reason: "Closed with nothing on it" });
                    navigate("/floor");
                  })}
                >
                  <X className="size-4" aria-hidden /> Close empty bill
                </button>
              )}
            </div>
          )}
        </header>

        {message && (
          <p role="status" className={`mx-4 mt-3 rounded-lg px-3 py-2 text-xs ${message.tone === "ok" ? "bg-signal-green/10 text-signal-green" : "bg-signal-red/10 text-signal-red"}`}>
            {message.text}
          </p>
        )}

        <ul className="min-h-0 flex-1 overflow-auto p-2" aria-label="Items on this bill">
          {tab.items.length === 0 && <li className="p-4 text-sm text-pos-text-3">Nothing ordered yet. Search for a dish to add it.</li>}
          {tab.items.map((item, index) => {
            const payable = !item.settled && !item.voidedAt;
            const lineTotal = payable ? (totals?.lines[owed.indexOf(item)]?.total ?? 0n) : Money.multiplyByQuantity(Money.toMinor(chargedItemPrice(item)), item.quantity);
            return (
              <li key={item.localId} className={`flex items-start gap-2 rounded-lg px-2 py-2 ${index > 0 ? "border-t border-pos-border/60" : ""}`}>
                {open && payable ? (
                  <input
                    type="checkbox"
                    className="mt-1 size-4 shrink-0"
                    checked={selected.has(item.localId)}
                    onChange={() => toggle(item.localId)}
                    aria-label={`Choose ${item.productName} to pay or move`}
                  />
                ) : (
                  <span className="size-4 shrink-0" aria-hidden />
                )}
                <div className={`min-w-0 flex-1 ${payable ? "" : "opacity-60"}`}>
                  <p className={`text-sm font-semibold text-pos-text ${item.voidedAt ? "line-through" : ""}`}>
                    {Number(item.quantity)} × {item.productName}
                    {item.variantName ? ` ${item.variantName}` : ""}
                  </p>
                  {item.modifiers.map((m) => (
                    <p key={m.modifierId} className="text-[11px] text-pos-text-2">
                      + {m.name}
                    </p>
                  ))}
                  {item.kitchenNote && <p className="text-[11px] italic text-signal-amber">“{item.kitchenNote}”</p>}
                  <p className="mt-0.5 flex flex-wrap gap-1 text-[10px] font-bold">
                    {item.seat && <Chip>Seat {item.seat}</Chip>}
                    {item.course && <Chip>Course {item.course}</Chip>}
                    {item.settled ? (
                      <Chip tone="green">Paid</Chip>
                    ) : item.voidedAt ? (
                      <Chip tone="red">Void · {item.voidReason}</Chip>
                    ) : item.sentAt ? (
                      <Chip>
                        <ChefHat className="inline size-3" aria-hidden /> Sent
                      </Chip>
                    ) : (
                      <Chip tone="amber">Not sent</Chip>
                    )}
                    {item.compedAt && <Chip tone="green">Comp · {item.compReason}</Chip>}
                  </p>
                </div>
                <span className="num shrink-0 text-sm font-semibold text-pos-text">{item.compedAt ? "comp" : amount(lineTotal)}</span>
                {open && payable && (
                  <ItemMenu
                    item={item}
                    onVoid={() =>
                      item.sentAt
                        ? setAction({ kind: "void", item })
                        : // Not sent: a correction, with no reason or approval to ask for.
                          void run(
                            () => tabsApi.changeItem(item.localId, { kind: "void", reason: "Removed before sending" }),
                            `${item.productName} removed.`,
                          )
                    }
                    onComp={() => setAction({ kind: "comp", item })}
                    onMove={() => {
                      setSelected(new Set([item.localId]));
                      setMoving("items");
                    }}
                  />
                )}
              </li>
            );
          })}
        </ul>

        <footer className="border-t border-pos-border p-4">
          {totals && (
            <dl className="mb-3 space-y-1 text-sm">
              <Row label="Subtotal" value={amount(totals.subtotal)} />
              {totals.charges[0] && <Row label="Service charge" value={amount(totals.charges[0].net)} />}
              <Row label="Tax" value={amount(totals.taxAmount)} />
              <Row label="Total owing" value={amount(totals.total)} strong />
            </dl>
          )}
          {seats.length > 1 && open && (
            <div className="mb-2 flex flex-wrap items-center gap-1 text-xs text-pos-text-3">
              Choose seat:
              {seats.map((s) => (
                <button
                  key={s}
                  type="button"
                  className="rounded border border-pos-border px-2 py-1 text-pos-text hover:border-brass/60"
                  onClick={() => setSelected(new Set(owed.filter((i) => i.seat === s).map((i) => i.localId)))}
                >
                  {s}
                </button>
              ))}
              {selected.size > 0 && (
                <button type="button" className="ml-auto underline" onClick={() => setSelected(new Set())}>
                  Clear
                </button>
              )}
            </div>
          )}
          {open && (
            <div className="grid grid-cols-2 gap-2">
              <button type="button" className="btn btn-primary col-span-2" disabled={unsent.length === 0} onClick={() => void send()}>
                <Send className="size-4" aria-hidden /> {unsent.length > 0 ? `Send ${unsent.length} to kitchen` : "All sent"}
              </button>
              <button type="button" className="btn" disabled={owed.length === 0} onClick={() => void printBill()}>
                <Printer className="size-4" aria-hidden /> Print bill
              </button>
              <button type="button" className="btn" disabled={owed.length === 0} onClick={pay}>
                <CreditCard className="size-4" aria-hidden /> {selected.size > 0 ? `Pay ${selected.size} chosen` : "Pay"}
              </button>
              {selected.size > 0 && (
                <button type="button" className="btn col-span-2 text-xs" onClick={() => setMoving("items")}>
                  <ArrowRightLeft className="size-4" aria-hidden /> Move {selected.size} to another bill
                </button>
              )}
            </div>
          )}
        </footer>
      </aside>

      <ModifierPicker
        open={options !== null}
        product={options?.product ?? null}
        groups={options?.groups ?? []}
        onClose={() => setOptions(null)}
        onConfirm={(modifiers, note) => {
          const product = options!.product;
          setOptions(null);
          void addProduct(product, modifiers, note);
        }}
      />

      <ItemActionDialog
        action={action}
        canApprove={(permission) => can(permission)}
        onClose={() => setAction(null)}
        onDone={(text) => {
          setAction(null);
          setMessage({ tone: "ok", text });
          load();
        }}
        onError={(text) => setMessage({ tone: "error", text })}
      />

      <MoveDialog
        mode={moving}
        tab={tab}
        itemIds={[...selected]}
        onClose={() => setMoving(null)}
        onDone={(text, goTo) => {
          setMoving(null);
          setSelected(new Set());
          setMessage({ tone: "ok", text });
          if (goTo) navigate(`/tab/${goTo}`);
          else load();
        }}
        onError={(text) => setMessage({ tone: "error", text })}
      />
    </div>
  );
}

function Chip({ children, tone }: { children: React.ReactNode; tone?: "green" | "red" | "amber" }) {
  const style =
    tone === "green"
      ? "bg-signal-green/10 text-signal-green"
      : tone === "red"
        ? "bg-signal-red/10 text-signal-red"
        : tone === "amber"
          ? "bg-signal-amber/10 text-signal-amber"
          : "bg-pos-raised text-pos-text-3";
  return <span className={`rounded px-1.5 py-0.5 ${style}`}>{children}</span>;
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between ${strong ? "text-base font-bold text-pos-text" : "text-pos-text-2"}`}>
      <dt>{label}</dt>
      <dd className="num">{value}</dd>
    </div>
  );
}

/** Seat or course for what's added next. A choice of a few, not a field: it's tapped between orders. */
function Picker({ label, value, max, onChange }: { label: string; value: number | null; max: number; onChange: (v: number | null) => void }) {
  return (
    <div role="group" aria-label={label} className="flex items-center gap-1 text-xs">
      <span className="eyebrow mr-1">{label}</span>
      {[null, ...Array.from({ length: max }, (_, i) => i + 1)].map((n) => (
        <button
          key={n ?? "none"}
          type="button"
          aria-pressed={value === n}
          onClick={() => onChange(n)}
          className={`num min-w-8 rounded border px-2 py-1.5 ${value === n ? "border-brass bg-brass/12 text-brass" : "border-pos-border text-pos-text-2"}`}
        >
          {n ?? "–"}
        </button>
      ))}
    </div>
  );
}

function ItemMenu({ item, onVoid, onComp, onMove }: { item: PosTabItem; onVoid: () => void; onComp: () => void; onMove: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative shrink-0">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`More for ${item.productName}`}
        onClick={() => setOpen((o) => !o)}
        className="rounded p-1.5 text-pos-text-3 hover:bg-pos-raised hover:text-pos-text"
      >
        <MoreHorizontal className="size-4" />
      </button>
      {open && (
        <ul role="menu" className="absolute right-0 z-10 mt-1 w-44 rounded-lg border border-pos-border bg-pos-panel p-1 shadow-lg" onMouseLeave={() => setOpen(false)}>
          <MenuItem onClick={() => { setOpen(false); onVoid(); }}>{item.sentAt ? "Void…" : "Remove"}</MenuItem>
          {!item.compedAt && <MenuItem onClick={() => { setOpen(false); onComp(); }}><Gift className="inline size-3.5" aria-hidden /> Comp…</MenuItem>}
          <MenuItem onClick={() => { setOpen(false); onMove(); }}>Move to another bill…</MenuItem>
        </ul>
      )}
    </div>
  );
}

function MenuItem({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <li role="none">
      <button type="button" role="menuitem" onClick={onClick} className="w-full rounded px-3 py-2 text-left text-sm text-pos-text hover:bg-pos-raised">
        {children}
      </button>
    </li>
  );
}

/**
 * Void or comp one item. Taking off something the kitchen hasn't seen needs
 * no reason or approval: it's a correction. Otherwise a reason, and a manager
 * if the waiter can't approve it themselves; the server checks the same.
 */
function ItemActionDialog({
  action,
  canApprove,
  onClose,
  onDone,
  onError,
}: {
  action: ItemAction;
  canApprove: (permission: Permission) => boolean;
  onClose: () => void;
  onDone: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [reason, setReason] = useState("");
  const [wasMade, setWasMade] = useState(false);
  const [approving, setApproving] = useState(false);

  useEffect(() => {
    setReason("");
    setWasMade(false);
    setApproving(false);
  }, [action]);

  if (!action) return null;
  const { kind, item } = action;
  const permission: Permission = kind === "void" ? "restaurant:void" : "restaurant:comp";

  async function submit(grant?: string) {
    try {
      const result = await tabsApi.changeItem(
        item.localId,
        kind === "void" ? { kind, reason: reason.trim(), wasMade, ...(grant ? { grant } : {}) } : { kind, reason: reason.trim(), ...(grant ? { grant } : {}) },
      );
      onDone(
        kind === "void"
          ? `${item.productName} voided.${result.tickets > 0 ? " The kitchen has been told." : ""}`
          : `${item.productName} is on the house.`,
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : "That didn't work.");
      onClose();
    }
  }

  const go = () => {
    if (!reason.trim()) return;
    if (canApprove(permission)) void submit();
    else setApproving(true);
  };

  return (
    <>
      <Dialog
        open={!approving}
        onClose={onClose}
        title={kind === "void" ? `Void ${item.productName}` : `Comp ${item.productName}`}
        description={kind === "void" ? "The kitchen already has this. A void prints at its station." : "Given away: it stays on the bill at no charge."}
        width="sm"
        footer={
          <div className="flex gap-2">
            <button type="button" className="btn btn-ghost flex-1" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary flex-1" disabled={!reason.trim()} onClick={go}>
              {canApprove(permission) ? (kind === "void" ? "Void" : "Comp") : "Ask a manager"}
            </button>
          </div>
        }
      >
        <fieldset>
          <legend className="eyebrow mb-2">Reason</legend>
          <div className="mb-2 flex flex-wrap gap-2">
            {(kind === "void" ? VOID_REASONS : COMP_REASONS).map((r) => (
              <button key={r} type="button" aria-pressed={reason === r} onClick={() => setReason(r)} className={`rounded-lg border px-3 py-2 text-xs ${reason === r ? "border-brass bg-brass/12 text-brass" : "border-pos-border text-pos-text-2"}`}>
                {r}
              </button>
            ))}
          </div>
          <input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder="Or type one" className="field" aria-label="Reason" />
        </fieldset>
        {kind === "void" && (
          <label className="mt-3 flex items-center gap-2 text-sm text-pos-text">
            <input type="checkbox" className="size-4" checked={wasMade} onChange={(e) => setWasMade(e.target.checked)} />
            The kitchen had already made it
          </label>
        )}
      </Dialog>
      <ManagerOverrideDialog
        open={approving}
        requiredPermission={permission}
        onClose={() => setApproving(false)}
        onSuccess={(_manager, grant) => {
          setApproving(false);
          void submit(grant);
        }}
      />
    </>
  );
}

/** Move chosen items to another bill, merge this bill into another, or move it to another table. */
function MoveDialog({
  mode,
  tab,
  itemIds,
  onClose,
  onDone,
  onError,
}: {
  mode: "items" | "merge" | "transfer" | null;
  tab: PosTab;
  itemIds: string[];
  onClose: () => void;
  onDone: (message: string, goTo?: string) => void;
  onError: (message: string) => void;
}) {
  const [floor, setFloor] = useState<PosFloor | null>(null);

  useEffect(() => {
    if (mode) void tabsApi.floor().then(setFloor);
  }, [mode]);

  if (!mode) return null;
  const others = (floor?.tabs ?? []).filter((t) => t.localId !== tab.localId);

  const act = async (fn: () => Promise<unknown>, message: string, goTo?: string) => {
    try {
      await fn();
      onDone(message, goTo);
    } catch (err) {
      onError(err instanceof Error ? err.message : "That didn't work.");
      onClose();
    }
  };

  const title = mode === "items" ? `Move ${itemIds.length} item${itemIds.length === 1 ? "" : "s"} to…` : mode === "merge" ? "Merge this bill into…" : "Move to table…";

  return (
    <Dialog open onClose={onClose} title={title} width="sm">
      {mode === "transfer" ? (
        <div className="grid grid-cols-4 gap-2">
          {floor?.tables
            .filter((t) => t.id !== tab.tableId)
            .map((table) => {
              const taken = floor.tabs.some((t) => t.tableId === table.id);
              return (
                <button
                  key={table.id}
                  type="button"
                  className={`rounded-lg border py-3 text-sm font-semibold ${taken ? "border-brass/50 text-pos-text-2" : "border-pos-border text-pos-text"}`}
                  onClick={() => void act(() => tabsApi.change(tab.localId, { kind: "transfer", tableId: table.id }), `Moved to Table ${table.label}.`)}
                >
                  {table.label}
                  {taken && <span className="block text-[10px] font-normal">bill open</span>}
                </button>
              );
            })}
        </div>
      ) : others.length === 0 ? (
        <p className="text-sm text-pos-text-3">No other bill is open.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {others.map((other) => (
            <li key={other.localId}>
              <button
                type="button"
                className="btn w-full justify-between"
                onClick={() =>
                  void act(
                    mode === "merge"
                      ? () => tabsApi.change(tab.localId, { kind: "merge", intoTabLocalId: other.localId })
                      : async () => {
                          for (const id of itemIds) await tabsApi.changeItem(id, { kind: "move", toTabLocalId: other.localId });
                        },
                    mode === "merge" ? `Merged into ${tabTitle(other)}.` : `Moved to ${tabTitle(other)}.`,
                    mode === "merge" ? other.localId : undefined,
                  )
                }
              >
                <span>{tabTitle(other)}</span>
                <span className="text-xs text-pos-text-3">{owedItems(other).length} items</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
