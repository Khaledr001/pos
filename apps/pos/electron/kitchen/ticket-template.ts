import type { printer as ThermalPrinterInstance } from "node-thermal-printer";
import type { KitchenTicketKind, KitchenTicketPayload } from "./queue.js";

/**
 * A kitchen ticket: what to cook, for whom, and nothing else.
 *
 * No prices, on purpose: a cook reads it from across a hot line, so the
 * quantity and dish are the biggest things on it, the options sit right under
 * the dish, and a note is marked so it can't be missed. A void or a reprint
 * says so in reverse print at the top, because a cook who mistakes a void for
 * a new order cooks it twice.
 *
 * Like the receipt template, this only fills the buffer; the caller executes.
 */

const ORDER_TYPE_LABEL: Record<string, string> = {
  dine_in: "DINE IN",
  takeaway: "TAKEAWAY",
  delivery: "DELIVERY",
};

const BANNER: Record<KitchenTicketKind, string | null> = {
  order: null,
  void: " VOID - DO NOT MAKE ",
  reprint: " REPRINT ",
};

function clock(iso: string, timezone: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  try {
    return d.toLocaleTimeString("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit" });
  } catch {
    // An unknown zone name in the settings shouldn't cost the kitchen its ticket.
    return d.toISOString().slice(11, 16);
  }
}

export function buildKitchenTicket(
  printer: ThermalPrinterInstance,
  ticket: { kind: KitchenTicketKind; payload: KitchenTicketPayload },
  station: { name: string },
  options: { timezone: string; copy?: { index: number; of: number } },
): void {
  const { payload } = ticket;

  printer.alignCenter();
  const banner = BANNER[ticket.kind];
  if (banner) {
    printer.invert(true);
    printer.bold(true);
    printer.setTextDoubleHeight();
    printer.println(banner);
    printer.setTextNormal();
    printer.bold(false);
    printer.invert(false);
  }

  printer.bold(true);
  printer.println(station.name.toUpperCase());
  printer.bold(false);

  // A table is what a runner looks for; it goes as big as an order number.
  if (payload.tableLabel) {
    printer.setTextQuadArea();
    printer.bold(true);
    printer.println(/^\d/.test(payload.tableLabel) ? `TABLE ${payload.tableLabel}` : payload.tableLabel.toUpperCase());
    printer.bold(false);
    printer.setTextNormal();
  }

  if (payload.orderNumber) {
    printer.setTextQuadArea();
    printer.bold(true);
    printer.println(`#${payload.orderNumber}`);
    printer.bold(false);
    printer.setTextNormal();
  }

  const type = payload.orderType ? (ORDER_TYPE_LABEL[payload.orderType] ?? payload.orderType.toUpperCase()) : null;
  const guests = payload.covers ? `${payload.covers} GUEST${payload.covers === 1 ? "" : "S"}` : null;
  printer.println([type, guests, clock(payload.occurredAt, options.timezone)].filter(Boolean).join("  "));
  if (options.copy && options.copy.of > 1) printer.println(`Copy ${options.copy.index} of ${options.copy.of}`);

  printer.alignLeft();
  printer.drawLine();

  const voided = ticket.kind === "void";
  for (const item of payload.items) {
    printer.setTextDoubleHeight();
    printer.bold(true);
    printer.println(`${voided ? "VOID " : ""}${item.quantity} x ${item.name}`);
    printer.bold(false);
    printer.setTextNormal();
    const where = [item.seat ? `Seat ${item.seat}` : null, item.course ? `Course ${item.course}` : null].filter(Boolean);
    if (where.length > 0) printer.println(`    ${where.join("  ")}`);
    if (item.variantName) printer.println(`    ${item.variantName}`);
    for (const modifier of item.modifiers) printer.println(`   + ${modifier}`);
    if (item.note) {
      printer.bold(true);
      printer.println(`   ** ${item.note}`);
      printer.bold(false);
    }
  }

  printer.drawLine();
  if (voided && payload.reason) {
    printer.println(`Reason: ${payload.reason}`);
  }
  printer.newLine();
  printer.cut();
}
