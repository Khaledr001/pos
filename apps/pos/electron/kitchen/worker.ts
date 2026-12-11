import { DEFAULT_TENANT_SETTINGS } from "@devsfleet/shared-types";
import { characterSet as CharacterSet, printer as ThermalPrinter, types as PrinterTypes } from "node-thermal-printer";
import type Database from "better-sqlite3";
import { getDatabase } from "../db/sqlite.js";
import { getState } from "../db/repositories.js";
import { dueTickets, markFailed, markPrinted, stationByCode, type KitchenStationRow, type KitchenTicketRow } from "./queue.js";
import { buildKitchenTicket } from "./ticket-template.js";

/**
 * Prints the kitchen queue, one ticket at a time, oldest first.
 *
 * Runs in the main process on a short timer and right after a sale queues
 * tickets. Talks to each station's printer directly: `tcp://ip:9100` for a
 * network printer (the usual kitchen setup: one printer per station, on the
 * shop's network) or a device path for one plugged into this till.
 */

const COLUMNS = { 58: 32, 80: 48 } as const;
const TICK_MS = 3000;

export type PrintTicket = (station: KitchenStationRow, ticket: KitchenTicketRow, timezone: string) => Promise<void>;

/** Every copy into one buffer and one connection: a station gets its copies together or not at all. */
export const printToStation: PrintTicket = async (station, ticket, timezone) => {
  if (!station.printerAddress) throw new Error(`${station.name} has no printer set up. Add one in the admin panel.`);
  const printer = new ThermalPrinter({
    type: PrinterTypes.EPSON,
    interface: station.printerAddress,
    width: COLUMNS[station.paperWidth] ?? COLUMNS[80],
    characterSet: CharacterSet.WPC1252,
    // A kitchen printer on the LAN answers in milliseconds; waiting longer
    // only delays the next station's ticket behind a dead one.
    options: { timeout: 4000 },
  });
  const copies = Math.min(Math.max(station.copies || 1, 1), 5);
  for (let i = 1; i <= copies; i++) {
    buildKitchenTicket(printer, ticket, station, { timezone, copy: { index: i, of: copies } });
  }
  await printer.execute();
};

export function timezone(): string {
  try {
    const raw = getState("business_info");
    return (raw ? (JSON.parse(raw) as { timezone?: string }).timezone : undefined) ?? DEFAULT_TENANT_SETTINGS.locale.timezone;
  } catch {
    return DEFAULT_TENANT_SETTINGS.locale.timezone;
  }
}

/**
 * One pass over what's due. Each ticket either prints or is put back with its
 * error and a later time; one station's dead printer never holds up another's.
 */
export async function processKitchenQueue(
  db: Database.Database,
  deps: { print: PrintTicket; now?: () => Date; timezone?: string } = { print: printToStation },
): Promise<{ printed: number; failed: number }> {
  const now = deps.now ?? (() => new Date());
  const zone = deps.timezone ?? timezone();
  const deadStations = new Set<string>();
  let printed = 0;
  let failed = 0;

  for (const ticket of dueTickets(db, now())) {
    // A station that just failed fails its next ticket too; don't wait out
    // another timeout per ticket to find that out.
    if (deadStations.has(ticket.stationCode)) {
      markFailed(db, ticket.id, "Waiting behind an earlier ticket for this station.", now());
      failed++;
      continue;
    }
    const station = stationByCode(db, ticket.stationCode);
    try {
      if (!station) throw new Error(`No "${ticket.stationCode}" kitchen station is set up at this branch.`);
      await deps.print(station, ticket, zone);
      markPrinted(db, ticket.id, now());
      printed++;
    } catch (error) {
      deadStations.add(ticket.stationCode);
      markFailed(db, ticket.id, describe(error, station), now());
      failed++;
    }
  }
  return { printed, failed };
}

/** What a cook-facing banner can say: "Grill printer not responding", not a socket error code. */
function describe(error: unknown, station: KitchenStationRow | null): string {
  const message = error instanceof Error ? error.message : String(error);
  if (!station) return message;
  if (/ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|timed? ?out|ENOENT|EACCES/i.test(message)) {
    return `${station.name} printer not responding (${station.printerAddress}).`;
  }
  return message;
}

let timer: ReturnType<typeof setInterval> | null = null;
let running = false;

/** Single-flight: a tick that finds the last one still printing skips, so no ticket prints twice. */
export function kickKitchenQueue(): void {
  if (running) return;
  running = true;
  processKitchenQueue(getDatabase())
    .catch((error) => console.warn("Kitchen queue:", error))
    .finally(() => {
      running = false;
    });
}

export function startKitchenQueue(): void {
  if (timer) return;
  timer = setInterval(kickKitchenQueue, TICK_MS);
  kickKitchenQueue();
}

export function stopKitchenQueue(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
