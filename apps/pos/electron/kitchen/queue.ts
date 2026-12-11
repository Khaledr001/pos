import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";

/**
 * The kitchen ticket queue, in the till's own database.
 *
 * A ticket is written in the same transaction as the sale it belongs to, then
 * printed by the worker (./worker.ts) straight to the station's printer over
 * the shop's network. Nothing here needs the internet: a kitchen keeps
 * getting orders with the line down.
 *
 * A ticket that won't print stays `pending` with its error and a time to try
 * again, and the till shows it. It is never dropped: an order the kitchen
 * never saw is a customer who never gets their food.
 */

export type KitchenTicketKind = "order" | "void" | "reprint";

export interface KitchenTicketItem {
  name: string;
  /** Null for a product with no variant of its own. */
  variantName: string | null;
  quantity: string;
  modifiers: string[];
  note: string | null;
  /** Restaurant table service: which guest, and which course, so it reaches the right plate at the right time. */
  seat?: number | null;
  course?: number | null;
}

/** Everything a ticket prints. The station's name is read when it prints, so a rename shows. */
export interface KitchenTicketPayload {
  saleLocalId: string;
  orderNumber: string | null;
  orderType: string | null;
  covers: number | null;
  /** The table (or the bill's name, for one without a table): what a runner carries it to. */
  tableLabel?: string | null;
  occurredAt: string;
  items: KitchenTicketItem[];
  /** A void's reason, so the kitchen knows why the burger stopped. */
  reason?: string | null;
}

export interface KitchenTicketRow {
  id: string;
  saleLocalId: string;
  stationCode: string;
  kind: KitchenTicketKind;
  payload: KitchenTicketPayload;
  attempts: number;
}

export interface KitchenStationRow {
  id: string;
  code: string;
  name: string;
  printerAddress: string | null;
  paperWidth: 58 | 80;
  copies: number;
}

export interface SaleForKitchen {
  saleLocalId: string;
  orderNumber: string | null;
  orderType: string | null;
  covers: number | null;
  tableLabel?: string | null;
  occurredAt: string;
  lines: Array<{
    variantId: string;
    productName: string;
    variantName?: string | null;
    quantity: string;
    modifiers?: Array<{ name: string }>;
    kitchenNote?: string | null;
    seat?: number | null;
    course?: number | null;
  }>;
}

const nowIso = () => new Date().toISOString();

/**
 * One ticket per station the sale's dishes go to, in the order the dishes
 * were rung up. A dish routed nowhere (bottled water, a retail item) isn't
 * sent. Returns how many tickets were queued.
 *
 * Call inside the sale's own transaction.
 */
export function enqueueOrderTickets(db: Database.Database, sale: SaleForKitchen): number {
  const stationOf = db.prepare(`SELECT kitchen_station AS station FROM variants WHERE id = ?`);
  const byStation = new Map<string, KitchenTicketItem[]>();

  for (const line of sale.lines) {
    const station = (stationOf.get(line.variantId) as { station: string | null } | undefined)?.station;
    if (!station) continue;
    const items = byStation.get(station) ?? [];
    items.push({
      name: line.productName,
      variantName: line.variantName && line.variantName !== "Default" ? line.variantName : null,
      quantity: line.quantity,
      modifiers: (line.modifiers ?? []).map((m) => m.name),
      note: line.kitchenNote?.trim() || null,
      ...(line.seat ? { seat: line.seat } : {}),
      ...(line.course ? { course: line.course } : {}),
    });
    byStation.set(station, items);
  }

  const insert = insertTicket(db);
  for (const [stationCode, items] of byStation) {
    insert(sale.saleLocalId, stationCode, "order", {
      saleLocalId: sale.saleLocalId,
      orderNumber: sale.orderNumber,
      orderType: sale.orderType,
      covers: sale.covers,
      ...(sale.tableLabel ? { tableLabel: sale.tableLabel } : {}),
      occurredAt: sale.occurredAt,
      items,
    });
  }
  return byStation.size;
}

/**
 * One ticket to the station a dish prints at, for a single item: a void of
 * something already sent from an open bill. 0 when the dish goes to no
 * station, which means the kitchen never had it.
 */
export function enqueueStationTicket(
  db: Database.Database,
  ticket: { kind: KitchenTicketKind; variantId: string; payload: KitchenTicketPayload },
): number {
  const station = (db.prepare(`SELECT kitchen_station AS station FROM variants WHERE id = ?`).get(ticket.variantId) as
    | { station: string | null }
    | undefined)?.station;
  if (!station) return 0;
  insertTicket(db)(ticket.payload.saleLocalId, station, ticket.kind, ticket.payload);
  return 1;
}

/**
 * A copy of every order ticket the sale sent, to the same stations: VOID when
 * the sale was voided (so the kitchen stops cooking), REPRINT when a ticket
 * was lost or smudged. Returns how many were queued; 0 when the sale sent
 * nothing to the kitchen.
 */
export function enqueueFollowUpTickets(
  db: Database.Database,
  saleLocalId: string,
  kind: "void" | "reprint",
  reason?: string,
): number {
  const originals = db
    .prepare(`SELECT station_code AS stationCode, payload FROM kitchen_tickets WHERE sale_local_id = ? AND kind = 'order' ORDER BY created_at`)
    .all(saleLocalId) as Array<{ stationCode: string; payload: string }>;

  const insert = insertTicket(db);
  for (const original of originals) {
    const payload = JSON.parse(original.payload) as KitchenTicketPayload;
    insert(saleLocalId, original.stationCode, kind, kind === "void" ? { ...payload, reason: reason ?? null } : payload);
  }
  return originals.length;
}

function insertTicket(db: Database.Database) {
  const statement = db.prepare(
    `INSERT INTO kitchen_tickets (id, sale_local_id, station_code, kind, payload, next_attempt_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  return (saleLocalId: string, stationCode: string, kind: KitchenTicketKind, payload: KitchenTicketPayload) =>
    statement.run(randomUUID(), saleLocalId, stationCode, kind, JSON.stringify(payload), nowIso());
}

/** Tickets whose turn it is, oldest first, so the kitchen gets orders in the order they were taken. */
export function dueTickets(db: Database.Database, now: Date): KitchenTicketRow[] {
  const rows = db
    .prepare(
      `SELECT id, sale_local_id AS saleLocalId, station_code AS stationCode, kind, payload, attempts
       FROM kitchen_tickets
       WHERE status = 'pending' AND next_attempt_at <= ?
       ORDER BY created_at, rowid`,
    )
    .all(now.toISOString()) as Array<Omit<KitchenTicketRow, "payload"> & { payload: string }>;
  return rows.map((r) => ({ ...r, payload: JSON.parse(r.payload) as KitchenTicketPayload }));
}

export function stationByCode(db: Database.Database, code: string): KitchenStationRow | null {
  const row = db
    .prepare(
      `SELECT id, code, name, printer_address AS printerAddress, paper_width AS paperWidth, copies
       FROM kitchen_stations WHERE code = ?`,
    )
    .get(code) as KitchenStationRow | undefined;
  return row ?? null;
}

export function listStations(db: Database.Database): KitchenStationRow[] {
  return db
    .prepare(
      `SELECT id, code, name, printer_address AS printerAddress, paper_width AS paperWidth, copies
       FROM kitchen_stations ORDER BY sort_order, name`,
    )
    .all() as KitchenStationRow[];
}

export function markPrinted(db: Database.Database, id: string, at: Date): void {
  db.prepare(`UPDATE kitchen_tickets SET status = 'printed', printed_at = ?, last_error = NULL WHERE id = ?`).run(at.toISOString(), id);
}

/**
 * Try again after 5 s, then 10, 20, 40, and every minute from then on: quick
 * enough that a printer switched back on picks up within seconds, slow
 * enough not to hammer one that's out of paper.
 */
export function retryDelayMs(attempts: number): number {
  return Math.min(5000 * 2 ** Math.max(attempts - 1, 0), 60_000);
}

export function markFailed(db: Database.Database, id: string, error: string, now: Date): void {
  const row = db.prepare(`SELECT attempts FROM kitchen_tickets WHERE id = ?`).get(id) as { attempts: number } | undefined;
  const attempts = (row?.attempts ?? 0) + 1;
  db.prepare(`UPDATE kitchen_tickets SET attempts = ?, last_error = ?, next_attempt_at = ? WHERE id = ?`).run(
    attempts,
    error.slice(0, 300),
    new Date(now.getTime() + retryDelayMs(attempts)).toISOString(),
    id,
  );
}

export interface KitchenQueueStatus {
  /** Waiting tickets per station; `failing` once a print has been tried and refused. */
  waiting: Array<{ stationCode: string; stationName: string | null; count: number; failing: boolean; lastError: string | null }>;
}

export function queueStatus(db: Database.Database): KitchenQueueStatus {
  const rows = db
    .prepare(
      `SELECT t.station_code AS stationCode, s.name AS stationName, COUNT(*) AS count,
              MAX(t.attempts) AS attempts,
              -- The oldest waiting ticket's error: it's the one that actually met the
              -- printer; the ones behind it only say they're queued behind it.
              (SELECT last_error FROM kitchen_tickets x
                WHERE x.station_code = t.station_code AND x.status = 'pending' AND x.last_error IS NOT NULL
                ORDER BY x.created_at, x.rowid LIMIT 1) AS lastError
       FROM kitchen_tickets t
       LEFT JOIN kitchen_stations s ON s.code = t.station_code
       WHERE t.status = 'pending'
       GROUP BY t.station_code
       ORDER BY t.station_code`,
    )
    .all() as Array<{ stationCode: string; stationName: string | null; count: number; attempts: number; lastError: string | null }>;
  return {
    waiting: rows.map((r) => ({
      stationCode: r.stationCode,
      stationName: r.stationName,
      count: r.count,
      failing: r.attempts > 0,
      lastError: r.lastError,
    })),
  };
}

/** "Retry now": every waiting ticket is due immediately. */
export function retryNow(db: Database.Database): void {
  db.prepare(`UPDATE kitchen_tickets SET next_attempt_at = ? WHERE status = 'pending'`).run(nowIso());
}

/**
 * Send a station's waiting tickets to another one: the grill printer is dead,
 * so the bar prints them and someone walks them over. Only the queue moves;
 * the dishes' routing stays as the admin set it.
 */
export function reroute(db: Database.Database, fromCode: string, toCode: string): number {
  if (!stationByCode(db, toCode)) throw new Error(`There's no "${toCode}" station at this branch.`);
  return db
    .prepare(
      `UPDATE kitchen_tickets SET station_code = ?, attempts = 0, last_error = NULL, next_attempt_at = ?
       WHERE status = 'pending' AND station_code = ?`,
    )
    .run(toCode, nowIso(), fromCode).changes;
}

/** How many order tickets a sale sent: the completion screen offers a reprint only when it sent some. */
export function ticketsForSale(db: Database.Database, saleLocalId: string): number {
  const row = db
    .prepare(`SELECT COUNT(*) AS n FROM kitchen_tickets WHERE sale_local_id = ? AND kind = 'order'`)
    .get(saleLocalId) as { n: number };
  return row.n;
}
