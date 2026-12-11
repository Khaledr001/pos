import type Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { enqueueOrderTickets, enqueueStationTicket } from "../kitchen/queue.js";
import { enqueue, getState, setState } from "./repositories.js";
import { getDatabase } from "./sqlite.js";

/**
 * Open bills (tabs), on this till.
 *
 * Every till at a branch shares the branch's bills through the server, and
 * any of them may be offline when it changes one. So a bill is never edited
 * in place: it is opened once, an item is added once, and everything after
 * (sent, voided, comped, moved, merged, billed) is a change pushed as its own
 * outbox item and applied on the server in the order the tills sent them.
 *
 * Locally the change is applied at once, so the screen shows it. A pull then
 * overwrites the bill with the server's view, which doesn't include changes
 * still in this till's outbox: `replayPendingTabChanges` puts them back on
 * top, in the same transaction, so the screen never flickers back to a state
 * the waiter already changed.
 */

export type TabStatus = "open" | "billed" | "closed" | "voided";

export type TabChange =
  | { kind: "transfer"; tableId: string | null; tableLabel?: string | null }
  | { kind: "covers"; covers: number }
  | { kind: "label"; label: string | null }
  | { kind: "billed" }
  | { kind: "merge"; intoTabLocalId: string }
  | { kind: "void"; reason: string };

export type TabItemChange =
  | { kind: "sent" }
  | { kind: "void"; reason: string; wasMade?: boolean; grant?: string }
  | { kind: "comp"; reason: string; grant?: string }
  | { kind: "move"; toTabLocalId: string };

export interface TabModifier {
  modifierId: string;
  groupId: string;
  groupName: string;
  name: string;
  priceDelta: string;
}

export interface BridgeTabItem {
  localId: string;
  tabLocalId: string;
  variantId: string;
  productName: string;
  variantName: string | null;
  sku: string | null;
  quantity: string;
  /** The dish's own price; its options carry theirs. */
  unitPrice: string;
  taxPercent: string | null;
  modifiers: TabModifier[];
  kitchenNote: string | null;
  seat: number | null;
  course: number | null;
  addedBy: string | null;
  addedAt: string;
  sentAt: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  compedAt: string | null;
  compReason: string | null;
  settled: boolean;
}

export interface BridgeTab {
  localId: string;
  tableId: string | null;
  tableLabel: string | null;
  orderType: string;
  covers: number | null;
  label: string | null;
  customerId: string | null;
  waiterId: string | null;
  waiterName: string | null;
  status: TabStatus;
  openedAt: string;
  billedAt: string | null;
  closedAt: string | null;
  mergedIntoLocalId: string | null;
  items: BridgeTabItem[];
}

export interface BridgeFloor {
  areas: Array<{ id: string; name: string; sortOrder: number }>;
  tables: Array<{
    id: string;
    areaId: string | null;
    label: string;
    seats: number;
    shape: string;
    x: number;
    y: number;
    w: number;
    h: number;
  }>;
  /** Every bill still open or printed, with its items. */
  tabs: BridgeTab[];
}

export interface OpenTabInput {
  tableId: string | null;
  orderType: string;
  covers: number | null;
  label: string | null;
  customerId: string | null;
  /** The signed-in waiter, shown on the floor until the server says otherwise. */
  userId: string | null;
}

export interface TabItemInput {
  variantId: string;
  productName: string;
  variantName?: string | null;
  sku?: string | null;
  quantity: string;
  unitPrice: string;
  taxPercent?: string | null;
  modifiers?: TabModifier[];
  kitchenNote?: string | null;
  seat?: number | null;
  course?: number | null;
}

const nowIso = () => new Date().toISOString();
const isOpen = (status: string) => status === "open" || status === "billed";

// -----------------------------------------------------------------------------
// Reads
// -----------------------------------------------------------------------------

export function floorPlan(): BridgeFloor {
  const db = getDatabase();
  const areas = db
    .prepare(`SELECT id, name, sort_order AS sortOrder FROM dining_areas ORDER BY sort_order, name`)
    .all() as BridgeFloor["areas"];
  const tables = db
    .prepare(
      `SELECT id, area_id AS areaId, label, seats, shape, x, y, w, h FROM dining_tables
       ORDER BY label COLLATE NOCASE`,
    )
    .all() as BridgeFloor["tables"];
  const tabRows = db
    .prepare(`SELECT local_id FROM dining_tabs WHERE status IN ('open', 'billed') ORDER BY opened_at`)
    .all() as Array<{ local_id: string }>;
  return { areas, tables, tabs: tabRows.map((r) => readTab(db, r.local_id)!).filter(Boolean) };
}

/** A bill by the id a till named it with, followed through any merge to where it is now. */
export function getTab(localId: string): BridgeTab | null {
  const db = getDatabase();
  const resolved = resolveTab(db, localId);
  return resolved ? readTab(db, resolved.local_id) : null;
}

function readTab(db: Database.Database, localId: string): BridgeTab | null {
  const row = db
    .prepare(
      `SELECT t.local_id AS localId, t.table_id AS tableId, t.table_label AS tableLabel,
              t.order_type AS orderType, t.covers, t.label, t.customer_id AS customerId,
              t.waiter_id AS waiterId, s.name AS waiterName, t.status, t.opened_at AS openedAt,
              t.billed_at AS billedAt, t.closed_at AS closedAt, t.merged_into_local_id AS mergedIntoLocalId
       FROM dining_tabs t LEFT JOIN staff s ON s.id = t.waiter_id
       WHERE t.local_id = ?`,
    )
    .get(localId) as Omit<BridgeTab, "items"> | undefined;
  if (!row) return null;

  const items = db
    .prepare(
      `SELECT local_id AS localId, tab_local_id AS tabLocalId, variant_id AS variantId,
              product_name AS productName, variant_name AS variantName, sku, quantity,
              unit_price AS unitPrice, tax_percent AS taxPercent, modifiers,
              kitchen_note AS kitchenNote, seat, course, added_by AS addedBy, added_at AS addedAt,
              sent_at AS sentAt, voided_at AS voidedAt, void_reason AS voidReason,
              comped_at AS compedAt, comp_reason AS compReason, settled
       FROM dining_tab_items WHERE tab_local_id = ? ORDER BY added_at, rowid`,
    )
    .all(localId) as Array<Omit<BridgeTabItem, "modifiers" | "settled"> & { modifiers: string | null; settled: number }>;

  return {
    ...row,
    items: items.map((item) => ({
      ...item,
      modifiers: item.modifiers ? (JSON.parse(item.modifiers) as TabModifier[]) : [],
      settled: item.settled === 1,
    })),
  };
}

function resolveTab(db: Database.Database, localId: string): { local_id: string; status: string } | null {
  const find = db.prepare(`SELECT local_id, status, merged_into_local_id FROM dining_tabs WHERE local_id = ?`);
  let row = find.get(localId) as { local_id: string; status: string; merged_into_local_id: string | null } | undefined;
  for (let hops = 0; row?.merged_into_local_id && hops < 20; hops++) {
    const next = find.get(row.merged_into_local_id) as typeof row;
    // A merge into a bill this till hasn't pulled yet: stay where we are.
    if (!next) break;
    row = next;
  }
  return row ? { local_id: row.local_id, status: row.status } : null;
}

// -----------------------------------------------------------------------------
// Writes, from the waiter
// -----------------------------------------------------------------------------

export function openTab(input: OpenTabInput): BridgeTab {
  const db = getDatabase();
  const localId = randomUUID();
  const openedAt = nowIso();

  db.transaction(() => {
    const table = input.tableId
      ? (db.prepare(`SELECT label FROM dining_tables WHERE id = ?`).get(input.tableId) as { label: string } | undefined)
      : undefined;
    if (input.tableId && !table) throw new Error("That table is no longer on the floor plan.");

    db.prepare(
      `INSERT INTO dining_tabs
         (local_id, table_id, table_label, order_type, covers, label, customer_id, waiter_id, status, opened_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
    ).run(
      localId,
      input.tableId,
      table?.label ?? null,
      input.orderType,
      input.covers,
      input.label?.trim() || null,
      input.customerId,
      input.userId,
      openedAt,
      openedAt,
    );

    enqueue(db, {
      localId,
      entity: "dining_tab",
      occurredAt: openedAt,
      payload: {
        tableId: input.tableId,
        tableLabel: table?.label ?? null,
        orderType: input.orderType,
        covers: input.covers,
        label: input.label?.trim() || null,
        customerId: input.customerId,
        openedAt,
      },
    });
  })();

  return readTab(db, localId)!;
}

/** Onto the bill, not yet to the kitchen: "Send" does that, for everything unsent at once. */
export function addTabItems(tabLocalId: string, items: TabItemInput[], userId: string | null): BridgeTab {
  const db = getDatabase();

  db.transaction(() => {
    const tab = resolveTab(db, tabLocalId);
    if (!tab) throw new Error("This bill isn't on this till.");
    if (!isOpen(tab.status)) throw new Error("This bill has been paid. Open a new one for anything else.");

    const addedAt = nowIso();
    const insert = db.prepare(
      `INSERT INTO dining_tab_items
         (local_id, tab_local_id, variant_id, product_name, variant_name, sku, quantity, unit_price,
          tax_percent, modifiers, kitchen_note, seat, course, added_by, added_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    for (const item of items) {
      const localId = randomUUID();
      const modifiers = item.modifiers?.length ? item.modifiers : null;
      insert.run(
        localId,
        tab.local_id,
        item.variantId,
        item.productName,
        item.variantName && item.variantName !== "Default" ? item.variantName : null,
        item.sku ?? null,
        item.quantity,
        item.unitPrice,
        item.taxPercent ?? null,
        modifiers ? JSON.stringify(modifiers) : null,
        item.kitchenNote?.trim() || null,
        item.seat ?? null,
        item.course ?? null,
        userId,
        addedAt,
        addedAt,
      );
      enqueue(db, {
        localId,
        entity: "dining_tab_item",
        occurredAt: addedAt,
        payload: {
          tabLocalId: tab.local_id,
          variantId: item.variantId,
          productName: item.productName,
          variantName: item.variantName && item.variantName !== "Default" ? item.variantName : null,
          sku: item.sku ?? null,
          quantity: Number(item.quantity),
          unitPrice: item.unitPrice,
          taxPercent: item.taxPercent ?? null,
          modifiers,
          kitchenNote: item.kitchenNote?.trim() || null,
          seat: item.seat ?? null,
          course: item.course ?? null,
          addedAt,
        },
      });
    }

    // The printed bill no longer covers everything on it.
    if (tab.status === "billed") {
      db.prepare(`UPDATE dining_tabs SET status = 'open', billed_at = NULL, updated_at = ? WHERE local_id = ?`).run(addedAt, tab.local_id);
    }
  })();

  return getTab(tabLocalId)!;
}

/**
 * Everything on the bill the kitchen hasn't seen, to the kitchen: one ticket
 * per station, printed from this till over the shop's network.
 */
export function sendTab(tabLocalId: string): { sent: number; tickets: number } {
  const db = getDatabase();
  let sent = 0;
  let tickets = 0;

  db.transaction(() => {
    const tab = getTab(tabLocalId);
    if (!tab) throw new Error("This bill isn't on this till.");
    const unsent = tab.items.filter((i) => !i.sentAt && !i.voidedAt && !i.settled);
    if (unsent.length === 0) return;

    const at = nowIso();
    for (const item of unsent) {
      const change: TabItemChange = { kind: "sent" };
      applyItemChange(db, item.localId, change, at);
      enqueue(db, { localId: randomUUID(), entity: "dining_tab_item_change", occurredAt: at, payload: { itemLocalId: item.localId, change, occurredAt: at } });
    }
    sent = unsent.length;

    tickets = enqueueOrderTickets(db, {
      // One send is one batch of tickets; a reprint names it.
      saleLocalId: randomUUID(),
      orderNumber: null,
      orderType: tab.orderType,
      covers: tab.covers,
      tableLabel: tab.tableLabel ?? tab.label,
      occurredAt: at,
      lines: unsent.map((item) => ({
        variantId: item.variantId,
        productName: item.productName,
        variantName: item.variantName,
        quantity: item.quantity,
        modifiers: item.modifiers,
        kitchenNote: item.kitchenNote,
        seat: item.seat,
        course: item.course,
      })),
    });
  })();

  return { sent, tickets };
}

export function changeTab(tabLocalId: string, change: TabChange): BridgeTab {
  const db = getDatabase();
  db.transaction(() => {
    const tab = resolveTab(db, tabLocalId);
    if (!tab) throw new Error("This bill isn't on this till.");
    if (!isOpen(tab.status)) throw new Error("This bill has already been paid.");

    if (change.kind === "merge") {
      const target = resolveTab(db, change.intoTabLocalId);
      if (!target || !isOpen(target.status)) throw new Error("That bill has already been paid.");
      if (target.local_id === tab.local_id) throw new Error("That's the same bill.");
    }
    if (change.kind === "void" && owing(db, tab.local_id) > 0) {
      throw new Error("This bill still has items on it. Void them first.");
    }
    if (change.kind === "transfer" && change.tableId) {
      const table = db.prepare(`SELECT label FROM dining_tables WHERE id = ?`).get(change.tableId) as { label: string } | undefined;
      if (!table) throw new Error("That table is no longer on the floor plan.");
      change = { ...change, tableLabel: table.label };
    }

    const at = nowIso();
    applyTabChange(db, tab.local_id, change, at);
    enqueue(db, { localId: randomUUID(), entity: "dining_tab_change", occurredAt: at, payload: { tabLocalId: tab.local_id, change, occurredAt: at } });
  })();

  const after = resolveTab(db, tabLocalId);
  return readTab(db, after?.local_id ?? tabLocalId)!;
}

/**
 * Void, give away or move one item. Returns how many kitchen tickets it
 * queued: a void of something the kitchen already has prints VOID there.
 */
/**
 * The permissions of whoever last signed in at this till, written at PIN
 * sign-in (online or off). A void of something the kitchen already has prints
 * "DO NOT MAKE" at its station before the server has seen it, so the till
 * checks here, in the main process, as well as on screen. The server still
 * decides the bill (rule 9); this keeps the kitchen from acting on a void the
 * server is going to refuse.
 */
export function rememberSignedIn(permissions: string[] | null): void {
  setState("signed_in_permissions", permissions ? JSON.stringify(permissions) : null);
}

function signedInHolds(permission: string): boolean {
  const raw = getState("signed_in_permissions");
  if (!raw) return false;
  const held = JSON.parse(raw) as string[];
  return held.includes("*") || held.includes(permission);
}

export function changeTabItem(itemLocalId: string, change: TabItemChange): { tickets: number } {
  const db = getDatabase();
  let tickets = 0;

  db.transaction(() => {
    const item = readItem(db, itemLocalId);
    if (!item) throw new Error("That item isn't on this till.");
    if (item.settled) throw new Error(`${item.product_name} has already been paid for.`);
    if (item.voided_at && change.kind !== "sent") throw new Error(`${item.product_name} has already been voided.`);
    const needs = change.kind === "comp" ? "restaurant:comp" : change.kind === "void" && item.sent_at ? "restaurant:void" : null;
    if (needs && !("grant" in change && change.grant) && !signedInHolds(needs)) {
      throw new Error(
        needs === "restaurant:comp"
          ? "A comp needs a manager's approval."
          : `The kitchen already has ${item.product_name}: voiding it needs a manager's approval.`,
      );
    }
    if (change.kind === "move") {
      const target = resolveTab(db, change.toTabLocalId);
      if (!target || !isOpen(target.status)) throw new Error("That bill has already been paid.");
    }

    const at = nowIso();
    applyItemChange(db, itemLocalId, change, at);
    enqueue(db, { localId: randomUUID(), entity: "dining_tab_item_change", occurredAt: at, payload: { itemLocalId, change, occurredAt: at } });

    if (change.kind === "void" && item.sent_at) {
      const tab = db.prepare(`SELECT order_type, covers, table_label, label FROM dining_tabs WHERE local_id = ?`).get(item.tab_local_id) as
        | { order_type: string; covers: number | null; table_label: string | null; label: string | null }
        | undefined;
      tickets = enqueueStationTicket(db, {
        kind: "void",
        variantId: item.variant_id,
        payload: {
          saleLocalId: item.tab_local_id,
          orderNumber: null,
          orderType: tab?.order_type ?? null,
          covers: tab?.covers ?? null,
          tableLabel: tab?.table_label ?? tab?.label ?? null,
          occurredAt: at,
          reason: change.reason,
          items: [
            {
              name: item.product_name,
              variantName: item.variant_name,
              quantity: item.quantity,
              modifiers: item.modifiers ? (JSON.parse(item.modifiers) as TabModifier[]).map((m) => m.name) : [],
              note: item.kitchen_note,
            },
          ],
        },
      });
    }
  })();

  return { tickets };
}

// -----------------------------------------------------------------------------
// Applying a change: shared by the waiter's action and the replay after a pull
// -----------------------------------------------------------------------------

interface ItemRow {
  local_id: string;
  tab_local_id: string;
  variant_id: string;
  product_name: string;
  variant_name: string | null;
  quantity: string;
  modifiers: string | null;
  kitchen_note: string | null;
  sent_at: string | null;
  voided_at: string | null;
  comped_at: string | null;
  settled: number;
}

function readItem(db: Database.Database, localId: string): ItemRow | null {
  return (
    (db
      .prepare(
        `SELECT local_id, tab_local_id, variant_id, product_name, variant_name, quantity, modifiers,
                kitchen_note, sent_at, voided_at, comped_at, settled
         FROM dining_tab_items WHERE local_id = ?`,
      )
      .get(localId) as ItemRow | undefined) ?? null
  );
}

/** Items still to pay for: not paid, not voided. */
function owing(db: Database.Database, tabLocalId: string): number {
  return (
    db
      .prepare(`SELECT COUNT(*) AS n FROM dining_tab_items WHERE tab_local_id = ? AND settled = 0 AND voided_at IS NULL`)
      .get(tabLocalId) as { n: number }
  ).n;
}

/** Paid in full: something was paid and nothing is left. An empty bill stays open. */
function closeIfSettled(db: Database.Database, tabLocalId: string, at: string): void {
  const paid = (db.prepare(`SELECT COUNT(*) AS n FROM dining_tab_items WHERE tab_local_id = ? AND settled = 1`).get(tabLocalId) as { n: number }).n;
  if (paid > 0 && owing(db, tabLocalId) === 0) {
    db.prepare(`UPDATE dining_tabs SET status = 'closed', closed_at = ?, updated_at = ? WHERE local_id = ? AND status IN ('open', 'billed')`).run(at, at, tabLocalId);
  }
}

export function applyTabChange(db: Database.Database, tabLocalId: string, change: TabChange, at: string): void {
  const tab = resolveTab(db, tabLocalId);
  if (!tab || !isOpen(tab.status)) return;
  const id = tab.local_id;

  switch (change.kind) {
    case "transfer":
      db.prepare(`UPDATE dining_tabs SET table_id = ?, table_label = ?, updated_at = ? WHERE local_id = ?`).run(
        change.tableId,
        change.tableLabel ?? null,
        at,
        id,
      );
      return;
    case "covers":
      db.prepare(`UPDATE dining_tabs SET covers = ?, updated_at = ? WHERE local_id = ?`).run(change.covers, at, id);
      return;
    case "label":
      db.prepare(`UPDATE dining_tabs SET label = ?, updated_at = ? WHERE local_id = ?`).run(change.label, at, id);
      return;
    case "billed":
      db.prepare(`UPDATE dining_tabs SET status = 'billed', billed_at = ?, updated_at = ? WHERE local_id = ?`).run(at, at, id);
      return;
    case "merge": {
      const target = resolveTab(db, change.intoTabLocalId);
      if (!target || !isOpen(target.status) || target.local_id === id) return;
      db.prepare(`UPDATE dining_tab_items SET tab_local_id = ?, updated_at = ? WHERE tab_local_id = ? AND settled = 0`).run(target.local_id, at, id);
      const covers = db.prepare(`SELECT covers FROM dining_tabs WHERE local_id = ?`);
      const a = (covers.get(id) as { covers: number | null }).covers;
      const b = (covers.get(target.local_id) as { covers: number | null }).covers;
      db.prepare(
        `UPDATE dining_tabs SET status = 'closed', closed_at = ?, merged_into_local_id = ?, updated_at = ? WHERE local_id = ?`,
      ).run(at, target.local_id, at, id);
      db.prepare(`UPDATE dining_tabs SET status = 'open', billed_at = NULL, covers = ?, updated_at = ? WHERE local_id = ?`).run(
        a || b ? (a ?? 0) + (b ?? 0) : null,
        at,
        target.local_id,
      );
      return;
    }
    case "void": {
      if (owing(db, id) > 0) return;
      const paid = (db.prepare(`SELECT COUNT(*) AS n FROM dining_tab_items WHERE tab_local_id = ? AND settled = 1`).get(id) as { n: number }).n;
      db.prepare(`UPDATE dining_tabs SET status = ?, closed_at = ?, updated_at = ? WHERE local_id = ?`).run(paid > 0 ? "closed" : "voided", at, at, id);
      return;
    }
  }
}

export function applyItemChange(db: Database.Database, itemLocalId: string, change: TabItemChange, at: string): void {
  const item = readItem(db, itemLocalId);
  if (!item) return;

  switch (change.kind) {
    case "sent":
      db.prepare(`UPDATE dining_tab_items SET sent_at = COALESCE(sent_at, ?), updated_at = ? WHERE local_id = ?`).run(at, at, itemLocalId);
      return;
    case "void":
      if (item.voided_at || item.settled) return;
      db.prepare(`UPDATE dining_tab_items SET voided_at = ?, void_reason = ?, updated_at = ? WHERE local_id = ?`).run(at, change.reason, at, itemLocalId);
      closeIfSettled(db, item.tab_local_id, at);
      return;
    case "comp":
      if (item.comped_at || item.voided_at || item.settled) return;
      db.prepare(`UPDATE dining_tab_items SET comped_at = ?, comp_reason = ?, updated_at = ? WHERE local_id = ?`).run(at, change.reason, at, itemLocalId);
      return;
    case "move": {
      const target = resolveTab(db, change.toTabLocalId);
      if (!target || !isOpen(target.status) || item.settled || item.voided_at || target.local_id === item.tab_local_id) return;
      db.prepare(`UPDATE dining_tab_items SET tab_local_id = ?, updated_at = ? WHERE local_id = ?`).run(target.local_id, at, itemLocalId);
      if (target.status === "billed") {
        db.prepare(`UPDATE dining_tabs SET status = 'open', billed_at = NULL, updated_at = ? WHERE local_id = ?`).run(at, target.local_id);
      }
      closeIfSettled(db, item.tab_local_id, at);
      return;
    }
  }
}

/** A sale on this till paid for these items: off the bill, and the bill closes if that was all. */
export function settleTabItems(db: Database.Database, saleLocalId: string, itemLocalIds: string[], at: string): void {
  if (itemLocalIds.length === 0) return;
  const mark = db.prepare(`UPDATE dining_tab_items SET settled = 1, settled_sale_local_id = ?, updated_at = ? WHERE local_id = ? AND settled = 0`);
  const tabs = new Set<string>();
  for (const localId of itemLocalIds) {
    mark.run(saleLocalId, at, localId);
    const item = readItem(db, localId);
    if (item) tabs.add(item.tab_local_id);
  }
  for (const tab of tabs) closeIfSettled(db, tab, at);
}

/**
 * Put this till's unsent changes back on top of what a pull just wrote.
 * Call inside the pull's transaction. Every change is idempotent, so one the
 * server already has makes no difference.
 */
export function replayPendingTabChanges(db: Database.Database): void {
  const pending = db
    .prepare(
      `SELECT entity, local_id AS localId, payload FROM outbox
       WHERE status = 'pending' AND entity IN ('dining_tab_change', 'dining_tab_item_change', 'sale')
       ORDER BY sequence`,
    )
    .all() as Array<{ entity: string; localId: string; payload: string }>;

  for (const row of pending) {
    const payload = JSON.parse(row.payload) as Record<string, unknown>;
    if (row.entity === "dining_tab_change") {
      applyTabChange(db, String(payload.tabLocalId), payload.change as TabChange, String(payload.occurredAt));
    } else if (row.entity === "dining_tab_item_change") {
      applyItemChange(db, String(payload.itemLocalId), payload.change as TabItemChange, String(payload.occurredAt));
    } else if (payload.tabLocalId) {
      const lines = (payload.lines as Array<{ tabItemLocalId?: string }> | undefined) ?? [];
      settleTabItems(
        db,
        row.localId,
        lines.map((l) => l.tabItemLocalId).filter((id): id is string => typeof id === "string"),
        nowIso(),
      );
    }
  }
}

// -----------------------------------------------------------------------------
// Pulled from the server
// -----------------------------------------------------------------------------

const text = (value: unknown): string | null => (value === null || value === undefined ? null : String(value));
const int = (value: unknown): number | null => (value === null || value === undefined || value === "" ? null : Number(value));

export function applyPulledDiningRecord(db: Database.Database, entity: string, id: string, record: Record<string, unknown>): boolean {
  switch (entity) {
    case "dining_area":
      db.prepare(
        `INSERT INTO dining_areas (id, name, sort_order, updated_at) VALUES (?, ?, ?, datetime('now'))
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, sort_order = excluded.sort_order, updated_at = datetime('now')`,
      ).run(id, text(record.name) ?? "", Number(record.sortOrder ?? 0));
      return true;

    case "dining_table":
      db.prepare(
        `INSERT INTO dining_tables (id, area_id, label, seats, shape, x, y, w, h, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(id) DO UPDATE SET
           area_id = excluded.area_id, label = excluded.label, seats = excluded.seats, shape = excluded.shape,
           x = excluded.x, y = excluded.y, w = excluded.w, h = excluded.h, updated_at = datetime('now')`,
      ).run(
        id,
        text(record.areaId),
        text(record.label) ?? "?",
        Number(record.seats ?? 4),
        text(record.shape) ?? "square",
        Number(record.x ?? 0),
        Number(record.y ?? 0),
        Number(record.w ?? 2),
        Number(record.h ?? 2),
      );
      return true;

    case "dining_tab": {
      const localId = text(record.localId);
      if (!localId) return true;
      db.prepare(
        `INSERT INTO dining_tabs
           (local_id, server_id, table_id, table_label, order_type, covers, label, customer_id, waiter_id,
            status, opened_at, billed_at, closed_at, merged_into_local_id, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(local_id) DO UPDATE SET
           server_id = excluded.server_id, table_id = excluded.table_id, table_label = excluded.table_label,
           order_type = excluded.order_type, covers = excluded.covers, label = excluded.label,
           customer_id = excluded.customer_id, waiter_id = excluded.waiter_id, status = excluded.status,
           opened_at = excluded.opened_at, billed_at = excluded.billed_at, closed_at = excluded.closed_at,
           merged_into_local_id = excluded.merged_into_local_id, updated_at = datetime('now')`,
      ).run(
        localId,
        id,
        text(record.tableId),
        text(record.tableLabel),
        text(record.orderType) ?? "dine_in",
        int(record.covers),
        text(record.label),
        text(record.customerId),
        text(record.waiterId),
        text(record.status) ?? "open",
        text(record.openedAt) ?? nowIso(),
        text(record.billedAt),
        text(record.closedAt),
        text(record.mergedIntoLocalId),
      );
      return true;
    }

    case "dining_tab_item": {
      const localId = text(record.localId);
      const tabLocalId = text(record.tabLocalId);
      if (!localId || !tabLocalId) return true;
      const settled = record.settledSaleId ? 1 : 0;
      db.prepare(
        `INSERT INTO dining_tab_items
           (local_id, server_id, tab_local_id, variant_id, product_name, variant_name, sku, quantity, unit_price,
            tax_percent, modifiers, kitchen_note, seat, course, added_by, added_at, sent_at, voided_at,
            void_reason, comped_at, comp_reason, settled, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(local_id) DO UPDATE SET
           server_id = excluded.server_id, tab_local_id = excluded.tab_local_id, sent_at = excluded.sent_at,
           voided_at = excluded.voided_at, void_reason = excluded.void_reason, comped_at = excluded.comped_at,
           comp_reason = excluded.comp_reason, settled = excluded.settled,
           settled_sale_local_id = CASE WHEN excluded.settled = 1 THEN settled_sale_local_id ELSE NULL END,
           updated_at = datetime('now')`,
      ).run(
        localId,
        id,
        tabLocalId,
        text(record.variantId) ?? "",
        text(record.productName) ?? "",
        text(record.variantName),
        text(record.sku),
        text(record.quantity) ?? "1",
        text(record.unitPrice) ?? "0",
        text(record.taxPercent),
        record.modifiers ? JSON.stringify(record.modifiers) : null,
        text(record.kitchenNote),
        int(record.seat),
        int(record.course),
        text(record.addedBy),
        text(record.addedAt) ?? nowIso(),
        text(record.sentAt),
        text(record.voidedAt),
        text(record.voidReason),
        text(record.compedAt),
        text(record.compReason),
        settled,
      );
      return true;
    }

    default:
      return false;
  }
}

/** A floor-plan row removed or hidden on the server. Bills are never tombstoned: they close. */
export function applyDiningTombstone(db: Database.Database, entity: string, id: string): boolean {
  if (entity === "dining_area") {
    db.prepare(`DELETE FROM dining_areas WHERE id = ?`).run(id);
    db.prepare(`UPDATE dining_tables SET area_id = NULL WHERE area_id = ?`).run(id);
    return true;
  }
  if (entity === "dining_table") {
    db.prepare(`DELETE FROM dining_tables WHERE id = ?`).run(id);
    return true;
  }
  return false;
}

