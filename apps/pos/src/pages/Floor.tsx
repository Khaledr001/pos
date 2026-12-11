import type { OrderType } from "@devsfleet/shared-types";
import { Money } from "@devsfleet/shared-utils";
import { AlertTriangle, Bike, Clock, Plus, ShoppingBag, Users } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Dialog } from "../components/Dialog.js";
import { amount } from "../lib/money.js";
import { hasBridge } from "../lib/pos-data.js";
import {
  tabTotals,
  minutesOpen,
  owedItems,
  tabsApi,
  tabTitle,
  type PosDiningTable,
  type PosFloor,
  type PosTab,
} from "../lib/tabs.js";
import { useAuth } from "../store/auth.js";
import { useRestaurant, useTerminalConfig } from "../store/terminal-config.js";

/** Pixels per grid cell. The plan is laid out in cells so it draws the same on any screen. */
const CELL = 44;
const REFRESH_MS = 3000;

type TableState = "free" | "open" | "billed";

interface Notice {
  localId: string;
  kind: "rejected" | "warning";
  reason: string;
}

/**
 * What the server said about this till's bills that a person has to read: an
 * item that went onto a new bill because the old one was already paid, a bill
 * paid twice (a refund is owed), a void it refused. Sales warnings come too:
 * on a restaurant till they're usually about a bill. A rejected sale is left
 * to Settings, where it can be retried; a rejected bill change has already
 * been undone by the next pull, so there's nothing to do but read it.
 */
async function readNotices(): Promise<Notice[]> {
  if (!hasBridge()) return [];
  const items = await window.devsfleet.outbox.attentionItems();
  return items.filter((i) => i.entity.startsWith("dining_") || (i.entity === "sale" && i.kind === "warning"));
}

/**
 * The restaurant's home screen: every table at this branch, coloured by
 * whether it's free, has a bill open, or has had its bill printed, with how
 * long it's been sat and what it's run up. Bills with no table (takeaway,
 * delivery, a name at the bar) are listed alongside.
 *
 * Bills come from this till's own database, which every till at the branch
 * keeps in step through the server, so the floor works offline too: it then
 * shows what this till knows.
 */
export function Floor() {
  const navigate = useNavigate();
  const restaurant = useRestaurant();
  const config = useTerminalConfig();
  const cashier = useAuth((s) => s.cashier);
  const [floor, setFloor] = useState<PosFloor | null>(null);
  const [area, setArea] = useState<string | "all">("all");
  const [now, setNow] = useState(Date.now());
  const [opening, setOpening] = useState<{ table: PosDiningTable | null; orderType: OrderType } | null>(null);
  const [choosing, setChoosing] = useState<{ table: PosDiningTable; tabs: PosTab[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notices, setNotices] = useState<Notice[]>([]);

  const load = useCallback(() => {
    void readNotices().then(setNotices).catch(() => {});
    void tabsApi
      .floor()
      .then((next) => {
        setFloor(next);
        setNow(Date.now());
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "Couldn't read the floor."));
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  const tabsByTable = useMemo(() => {
    const map = new Map<string, PosTab[]>();
    for (const tab of floor?.tabs ?? []) {
      if (!tab.tableId) continue;
      map.set(tab.tableId, [...(map.get(tab.tableId) ?? []), tab]);
    }
    return map;
  }, [floor]);

  const loose = (floor?.tabs ?? []).filter((t) => !t.tableId || !floor?.tables.some((table) => table.id === t.tableId));
  const tables = (floor?.tables ?? []).filter((t) => area === "all" || t.areaId === area);
  const width = Math.max(12, ...tables.map((t) => t.x + t.w)) * CELL;
  const height = Math.max(8, ...tables.map((t) => t.y + t.h)) * CELL;

  const offered = restaurant?.orderTypes ?? [];
  const pickTable = (table: PosDiningTable) => {
    const open = tabsByTable.get(table.id) ?? [];
    if (open.length === 0) setOpening({ table, orderType: "dine_in" });
    else if (open.length === 1) navigate(`/tab/${open[0]!.localId}`);
    else setChoosing({ table, tabs: open });
  };

  async function openBill(table: PosDiningTable | null, orderType: OrderType, covers: number | null, label: string | null) {
    try {
      const tab = await tabsApi.open({ tableId: table?.id ?? null, orderType, covers, label, customerId: null, userId: cashier?.id ?? null });
      setOpening(null);
      navigate(`/tab/${tab.localId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't open the bill.");
    }
  }

  const totalOf = (tab: PosTab) => tabTotals(tab, owedItems(tab), config).total;

  return (
    <div className="flex min-h-0 flex-1">
      <section className="flex min-w-0 flex-1 flex-col gap-3 p-4">
        <header className="flex flex-wrap items-center gap-2">
          <h1 className="mr-2 text-lg font-bold text-pos-text">Tables</h1>
          {(floor?.areas.length ?? 0) > 0 && (
            <div role="tablist" aria-label="Areas" className="flex flex-wrap gap-1">
              {[{ id: "all", name: "All" }, ...(floor?.areas ?? [])].map((a) => (
                <button
                  key={a.id}
                  role="tab"
                  aria-selected={area === a.id}
                  onClick={() => setArea(a.id)}
                  className={`rounded-lg px-3 py-2 text-sm font-medium ${area === a.id ? "bg-brass/12 text-brass" : "text-pos-text-3 hover:bg-pos-raised hover:text-pos-text"}`}
                >
                  {a.name}
                </button>
              ))}
            </div>
          )}
          <Legend />
        </header>

        {error && (
          <p role="alert" className="rounded-lg border border-signal-red/40 bg-signal-red/10 px-4 py-2 text-sm text-signal-red">
            {error}
          </p>
        )}

        {floor && floor.tables.length === 0 ? (
          <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-pos-border p-8 text-center text-sm text-pos-text-3">
            No tables yet. A manager adds them in the admin panel under Restaurant → Floor plan; they appear here on the next sync.
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-pos-border bg-pos-panel">
            <div className="relative" style={{ width, height }}>
              {tables.map((table) => {
                const open = tabsByTable.get(table.id) ?? [];
                const state: TableState = open.length === 0 ? "free" : open.every((t) => t.status === "billed") ? "billed" : "open";
                const first = open[0];
                const total = open.reduce((sum, t) => Money.add(sum, totalOf(t)), 0n);
                const guests = open.reduce((sum, t) => sum + (t.covers ?? 0), 0);
                return (
                  <button
                    key={table.id}
                    type="button"
                    onClick={() => pickTable(table)}
                    aria-label={`Table ${table.label}, ${STATE_LABEL[state]}${open.length > 1 ? `, ${open.length} bills` : ""}`}
                    className={[
                      "absolute flex flex-col items-center justify-center gap-0.5 border-2 p-1 text-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brass",
                      table.shape === "round" ? "rounded-full" : "rounded-xl",
                      STATE_STYLE[state],
                    ].join(" ")}
                    style={{ left: table.x * CELL + 4, top: table.y * CELL + 4, width: table.w * CELL - 8, height: table.h * CELL - 8 }}
                  >
                    <span className="text-base font-bold leading-none">{table.label}</span>
                    {first ? (
                      <>
                        <span className="num flex items-center gap-1.5 whitespace-nowrap text-[11px]">
                          <span className="inline-flex items-center gap-0.5">
                            <Clock className="size-3" aria-hidden />
                            {minutesOpen(first.openedAt, now)}m
                          </span>
                          {guests > 0 && (
                            <span className="inline-flex items-center gap-0.5">
                              <Users className="size-3" aria-hidden />
                              {guests}
                            </span>
                          )}
                        </span>
                        <span className="num text-[11px] font-semibold">{amount(total)}</span>
                        {open.length > 1 && <span className="text-[10px]">{open.length} bills</span>}
                      </>
                    ) : (
                      <span className="text-[11px]">{table.seats} seats</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>

      <aside className="flex w-80 shrink-0 flex-col gap-3 border-l border-pos-border bg-pos-panel p-4">
        <div className="flex flex-wrap gap-2">
          {offered.includes("takeaway") && (
            <button type="button" className="btn flex-1" onClick={() => setOpening({ table: null, orderType: "takeaway" })}>
              <ShoppingBag className="size-4" aria-hidden /> Takeaway
            </button>
          )}
          {offered.includes("delivery") && (
            <button type="button" className="btn flex-1" onClick={() => setOpening({ table: null, orderType: "delivery" })}>
              <Bike className="size-4" aria-hidden /> Delivery
            </button>
          )}
          {offered.includes("dine_in") && (
            <button type="button" className="btn flex-1" onClick={() => setOpening({ table: null, orderType: "dine_in" })}>
              <Plus className="size-4" aria-hidden /> Named bill
            </button>
          )}
        </div>

        {notices.length > 0 && (
          <section aria-label="Needs a look" className="flex max-h-72 flex-col gap-2 overflow-auto">
            <h2 className="eyebrow flex items-center gap-1 text-signal-amber">
              <AlertTriangle className="size-3.5" aria-hidden /> Needs a look
            </h2>
            {notices.map((notice) => (
              <div
                key={notice.localId}
                role="status"
                className={`flex items-start gap-2 rounded-lg border p-2.5 text-xs ${notice.kind === "rejected" ? "border-signal-red/30 bg-signal-red/5" : "border-signal-amber/30 bg-signal-amber/5"}`}
              >
                <p className="flex-1 text-pos-text">
                  {notice.kind === "rejected" && <strong>Not done: </strong>}
                  {notice.reason}
                </p>
                <button
                  type="button"
                  className="btn btn-ghost shrink-0 px-2 py-1 text-xs"
                  onClick={() =>
                    void (notice.kind === "rejected"
                      ? window.devsfleet.outbox.discard(notice.localId)
                      : window.devsfleet.outbox.acknowledgeWarning(notice.localId)
                    ).then(load)
                  }
                >
                  OK
                </button>
              </div>
            ))}
          </section>
        )}

        <h2 className="eyebrow">Bills without a table</h2>
        {loose.length === 0 ? (
          <p className="text-sm text-pos-text-3">None open.</p>
        ) : (
          <ul className="flex min-h-0 flex-col gap-2 overflow-auto">
            {loose.map((tab) => (
              <li key={tab.localId}>
                <button
                  type="button"
                  onClick={() => navigate(`/tab/${tab.localId}`)}
                  className="flex w-full items-center justify-between gap-2 rounded-lg border border-pos-border bg-pos-raised px-3 py-2 text-left hover:border-brass/50"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-pos-text">{tabTitle(tab)}</span>
                    <span className="text-[11px] text-pos-text-3">
                      {minutesOpen(tab.openedAt, now)} min · {itemCount(owedItems(tab).length)}{tab.status === "billed" ? " · bill printed" : ""}
                    </span>
                  </span>
                  <span className="num shrink-0 text-sm font-semibold text-pos-text">{amount(totalOf(tab))}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </aside>

      <OpenBillDialog
        request={opening}
        orderTypes={offered}
        onClose={() => setOpening(null)}
        onOpen={(covers, label, orderType) => void openBill(opening?.table ?? null, orderType, covers, label)}
      />

      <Dialog
        open={choosing !== null}
        onClose={() => setChoosing(null)}
        title={choosing ? `Table ${choosing.table.label}` : ""}
        description="More than one bill is open here."
        width="sm"
      >
        <ul className="flex flex-col gap-2">
          {choosing?.tabs.map((tab, index) => (
            <li key={tab.localId}>
              <button type="button" className="btn w-full justify-between" onClick={() => navigate(`/tab/${tab.localId}`)}>
                <span>
                  Bill {index + 1}
                  {tab.label ? ` · ${tab.label}` : ""} · {itemCount(owedItems(tab).length)}
                </span>
                <span className="num">{amount(totalOf(tab))}</span>
              </button>
            </li>
          ))}
          <li>
            <button
              type="button"
              className="btn btn-ghost w-full"
              onClick={() => {
                const table = choosing!.table;
                setChoosing(null);
                setOpening({ table, orderType: "dine_in" });
              }}
            >
              <Plus className="size-4" aria-hidden /> Another bill on this table
            </button>
          </li>
        </ul>
      </Dialog>
    </div>
  );
}

const STATE_LABEL: Record<TableState, string> = { free: "free", open: "bill open", billed: "bill printed" };

const STATE_STYLE: Record<TableState, string> = {
  free: "border-pos-border bg-pos-raised text-pos-text-2 hover:border-brass/60",
  open: "border-brass bg-brass/12 text-pos-text hover:bg-brass/20",
  billed: "border-signal-green bg-signal-green/10 text-pos-text hover:bg-signal-green/20",
};

/** Colour and words both: a table's state can't depend on telling amber from green. */
function Legend() {
  return (
    <ul className="ml-auto flex gap-3 text-[11px] text-pos-text-3" aria-label="Table colours">
      {(["free", "open", "billed"] as const).map((state) => (
        <li key={state} className="flex items-center gap-1.5">
          <span className={`inline-block size-3 rounded border-2 ${STATE_STYLE[state].split(" ").slice(0, 2).join(" ")}`} aria-hidden />
          {state === "free" ? "Free" : state === "open" ? "Bill open" : "Bill printed"}
        </li>
      ))}
    </ul>
  );
}

function OpenBillDialog({
  request,
  orderTypes,
  onClose,
  onOpen,
}: {
  request: { table: PosDiningTable | null; orderType: OrderType } | null;
  orderTypes: readonly OrderType[];
  onClose: () => void;
  onOpen: (covers: number | null, label: string | null, orderType: OrderType) => void;
}) {
  const [covers, setCovers] = useState<number | null>(null);
  const [label, setLabel] = useState("");

  useEffect(() => {
    setCovers(request?.table ? Math.min(request.table.seats, 2) : null);
    setLabel("");
  }, [request]);

  if (!request) return null;
  const { table, orderType } = request;
  const named = !table;
  const title = table ? `Open Table ${table.label}` : orderType === "takeaway" ? "New takeaway" : orderType === "delivery" ? "New delivery" : "New named bill";
  const allowed = orderTypes.includes(orderType);

  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      width="sm"
      footer={
        <div className="flex gap-2">
          <button type="button" className="btn btn-ghost flex-1" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary flex-1"
            disabled={!allowed || (named && orderType === "dine_in" && !label.trim())}
            onClick={() => onOpen(covers, label.trim() || null, orderType)}
          >
            Open bill
          </button>
        </div>
      }
    >
      {!allowed && <p className="mb-3 text-sm text-signal-amber">This order type is switched off in the restaurant settings.</p>}
      {orderType === "dine_in" && (
        <fieldset className="mb-4">
          <legend className="eyebrow mb-2">Guests</legend>
          <div className="grid grid-cols-6 gap-2">
            {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={covers === n}
                onClick={() => setCovers(n)}
                className={`num rounded-lg border py-3 text-base font-semibold ${covers === n ? "border-brass bg-brass/12 text-brass" : "border-pos-border bg-pos-raised text-pos-text"}`}
              >
                {n}
              </button>
            ))}
          </div>
        </fieldset>
      )}
      {named && (
        <label className="block">
          <span className="eyebrow mb-1 block">{orderType === "dine_in" ? "Name on the bill" : "Name (optional)"}</span>
          <input
            autoFocus
            value={label}
            maxLength={60}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={orderType === "delivery" ? "e.g. Ahmed, Al Nahda" : "e.g. Sara, bar"}
            className="field"
          />
        </label>
      )}
    </Dialog>
  );
}

const itemCount = (n: number) => `${n} ${n === 1 ? "item" : "items"}`;
