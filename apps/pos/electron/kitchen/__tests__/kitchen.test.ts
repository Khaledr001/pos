import Database from "better-sqlite3";
import { createServer, type Server } from "node:net";
import { characterSet as CharacterSet, printer as ThermalPrinter, types as PrinterTypes } from "node-thermal-printer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BridgeModifierChoice } from "../../db/repositories.js";
import { migrate } from "../../db/sqlite.js";

let db: Database.Database;

vi.mock("../../db/sqlite.js", async () => {
  const actual = await vi.importActual<typeof import("../../db/sqlite.js")>("../../db/sqlite.js");
  return { ...actual, getDatabase: () => db };
});

const { commitSale } = await import("../../db/repositories.js");
const { enqueueFollowUpTickets, queueStatus, reroute, retryDelayMs, ticketsForSale } = await import("../queue.js");
const { processKitchenQueue, printToStation } = await import("../worker.js");
const { buildKitchenTicket } = await import("../ticket-template.js");

type Line = { variantId: string; productName: string; quantity: string; modifiers?: BridgeModifierChoice[]; kitchenNote?: string };

function line(variantId: string, productName: string, extra: Partial<Line> = {}) {
  return {
    variantId,
    productName,
    productSku: variantId.toUpperCase(),
    quantity: "1",
    unitPrice: "10.00",
    discountPercent: "0",
    taxPercent: "5",
    lineSubtotal: "10.00",
    taxAmount: "0.50",
    total: "10.50",
    ...extra,
  };
}

function sale(localId: string, lines: ReturnType<typeof line>[], restaurant = true) {
  return {
    localId,
    customerId: null,
    cashSessionId: null,
    lines,
    subtotal: "10.00",
    taxAmount: "0.50",
    discountAmount: "0",
    total: "10.50",
    payments: [{ method: "card", amount: "10.50" }],
    occurredAt: "2026-12-11T12:05:00.000Z",
    ...(restaurant ? { orderType: "dine_in", covers: 2 } : {}),
  };
}

function tickets() {
  return db
    .prepare(`SELECT station_code AS station, kind, status, attempts, last_error AS error, payload FROM kitchen_tickets ORDER BY created_at, rowid`)
    .all() as Array<{ station: string; kind: string; status: string; attempts: number; error: string | null; payload: string }>;
}

/** Just after "now": tickets are queued due immediately, by the real clock. */
let T0: Date;

beforeEach(() => {
  T0 = new Date(Date.now() + 2000);
  db = new Database(":memory:");
  migrate(db);
  const variant = db.prepare(
    `INSERT INTO variants (id, product_id, sku, product_name, search_key, is_stock_tracked, kitchen_station, updated_at)
     VALUES (?, ?, ?, ?, '', 0, ?, datetime('now'))`,
  );
  variant.run("burger", "p-burger", "BRG", "Burger", "grill");
  variant.run("steak", "p-steak", "STK", "Steak", "grill");
  variant.run("mojito", "p-mojito", "MOJ", "Mojito", "bar");
  variant.run("water", "p-water", "WTR", "Water", null);
  const station = db.prepare(
    `INSERT INTO kitchen_stations (id, code, name, printer_address, paper_width, copies, sort_order, updated_at)
     VALUES (?, ?, ?, ?, 80, 1, 0, datetime('now'))`,
  );
  station.run("s-grill", "grill", "Grill", "tcp://10.0.0.5:9100");
  station.run("s-bar", "bar", "Bar", "tcp://10.0.0.6:9100");
});

describe("routing a sale to the kitchen", () => {
  it("queues one ticket per station, in the order rung up, and skips what goes nowhere", () => {
    const receipt = commitSale(
      sale("s1", [
        line("burger", "Burger", { quantity: "2", modifiers: [{ modifierId: "m", groupId: "g", groupName: "Side", name: "Salad", priceDelta: "2.00" }], kitchenNote: "no onion" }),
        line("water", "Water"),
        line("mojito", "Mojito"),
        line("steak", "Steak"),
      ]),
    );
    expect(receipt.kitchenTickets).toBe(2);

    const rows = tickets();
    expect(rows.map((r) => [r.station, r.kind, r.status])).toEqual([
      ["grill", "order", "pending"],
      ["bar", "order", "pending"],
    ]);
    const grill = JSON.parse(rows[0]!.payload);
    expect(grill).toMatchObject({ orderNumber: "001", orderType: "dine_in", covers: 2 });
    expect(grill.items).toEqual([
      { name: "Burger", variantName: null, quantity: "2", modifiers: ["Salad"], note: "no onion" },
      { name: "Steak", variantName: null, quantity: "1", modifiers: [], note: null },
    ]);
  });

  it("sends nothing for a retail sale, even of a routed item", () => {
    const receipt = commitSale(sale("s2", [line("burger", "Burger")], false));
    expect(receipt.kitchenTickets).toBe(0);
    expect(tickets()).toEqual([]);
  });
});

describe("printing the queue", () => {
  it("prints each ticket and marks it done", async () => {
    commitSale(sale("s1", [line("burger", "Burger"), line("mojito", "Mojito")]));
    const printed: string[] = [];
    const result = await processKitchenQueue(db, {
      print: async (station, ticket) => void printed.push(`${station.code}:${ticket.payload.items[0]!.name}`),
      now: () => T0,
      timezone: "Asia/Dubai",
    });
    expect(result).toEqual({ printed: 2, failed: 0 });
    expect(printed).toEqual(["grill:Burger", "bar:Mojito"]);
    expect(tickets().every((t) => t.status === "printed")).toBe(true);
    expect(queueStatus(db).waiting).toEqual([]);
  });

  it("keeps a failed ticket, says why, tries again later, and doesn't hold up another station", async () => {
    commitSale(sale("s1", [line("burger", "Burger"), line("mojito", "Mojito")]));
    commitSale(sale("s2", [line("steak", "Steak")]));
    const tried: string[] = [];
    const result = await processKitchenQueue(db, {
      print: async (station) => {
        tried.push(station.code);
        if (station.code === "grill") throw new Error("connect ECONNREFUSED 10.0.0.5:9100");
      },
      now: () => T0,
      timezone: "UTC",
    });
    // The second grill ticket isn't tried against a printer that just refused.
    expect(tried).toEqual(["grill", "bar"]);
    expect(result).toEqual({ printed: 1, failed: 2 });
    expect(queueStatus(db).waiting).toEqual([
      { stationCode: "grill", stationName: "Grill", count: 2, failing: true, lastError: expect.stringMatching(/Grill printer not responding/) },
    ]);

    // Not due again until the back-off has passed.
    const again = await processKitchenQueue(db, { print: async () => {}, now: () => T0, timezone: "UTC" });
    expect(again).toEqual({ printed: 0, failed: 0 });
    const later = await processKitchenQueue(db, { print: async () => {}, now: () => new Date(T0.getTime() + 60_000), timezone: "UTC" });
    expect(later.printed).toBe(2);
  });

  it("holds a ticket for a station this branch doesn't have, saying so", async () => {
    db.prepare(`DELETE FROM kitchen_stations WHERE code = 'bar'`).run();
    commitSale(sale("s1", [line("mojito", "Mojito")]));
    await processKitchenQueue(db, { print: async () => {}, now: () => T0, timezone: "UTC" });
    expect(queueStatus(db).waiting[0]).toMatchObject({ stationCode: "bar", stationName: null, failing: true, lastError: expect.stringMatching(/No "bar" kitchen station/) });
  });

  it("backs off 5 s, 10, 20, 40, then every minute", () => {
    expect([1, 2, 3, 4, 5, 9].map(retryDelayMs)).toEqual([5000, 10000, 20000, 40000, 60000, 60000]);
  });

  it("reroutes a dead station's waiting tickets to another", async () => {
    commitSale(sale("s1", [line("burger", "Burger")]));
    expect(reroute(db, "grill", "bar")).toBe(1);
    expect(() => reroute(db, "bar", "pizza")).toThrow(/no "pizza" station/);
    const printed: string[] = [];
    await processKitchenQueue(db, { print: async (station) => void printed.push(station.code), now: () => T0, timezone: "UTC" });
    expect(printed).toEqual(["bar"]);
  });
});

describe("void and reprint", () => {
  it("sends a VOID with the reason, and a REPRINT, to every station that got the order", () => {
    commitSale(sale("s1", [line("burger", "Burger"), line("mojito", "Mojito"), line("water", "Water")]));
    expect(ticketsForSale(db, "s1")).toBe(2);
    expect(enqueueFollowUpTickets(db, "s1", "void", "Customer left")).toBe(2);
    expect(enqueueFollowUpTickets(db, "s1", "reprint")).toBe(2);
    const rows = tickets();
    expect(rows.map((r) => `${r.station}:${r.kind}`)).toEqual(["grill:order", "bar:order", "grill:void", "bar:void", "grill:reprint", "bar:reprint"]);
    expect(JSON.parse(rows[2]!.payload).reason).toBe("Customer left");
    expect(enqueueFollowUpTickets(db, "never-sent", "void")).toBe(0);
  });
});

describe("the ticket", () => {
  function render(kind: "order" | "void" | "reprint", width = 48) {
    const printer = new ThermalPrinter({ type: PrinterTypes.EPSON, interface: "/dev/null", width, characterSet: CharacterSet.WPC1252 });
    buildKitchenTicket(
      printer,
      {
        kind,
        payload: {
          saleLocalId: "s1",
          orderNumber: "A-042",
          orderType: "takeaway",
          covers: null,
          occurredAt: "2026-12-11T12:05:00.000Z",
          items: [{ name: "Burger", variantName: "Double", quantity: "2", modifiers: ["Salad", "Cheese"], note: "no onion" }],
          reason: kind === "void" ? "Customer left" : null,
        },
      },
      { name: "Grill" },
      { timezone: "Asia/Dubai" },
    );
    return printer.getText();
  }

  it("shows the station, order number, type, shop time, dish, options and note, and no prices", () => {
    const text = render("order");
    for (const part of ["GRILL", "#A-042", "TAKEAWAY", "16:05", "2 x Burger", "Double", "+ Salad", "+ Cheese", "** no onion"]) {
      expect(text).toContain(part);
    }
    expect(text).not.toMatch(/\d+\.\d{2}/);
    expect(text).not.toContain("VOID");
  });

  it("marks a void unmistakably, on every line, with the reason", () => {
    const text = render("void");
    expect(text).toContain("VOID - DO NOT MAKE");
    expect(text).toContain("VOID 2 x Burger");
    expect(text).toContain("Reason: Customer left");
  });

  it("marks a reprint", () => {
    expect(render("reprint")).toContain("REPRINT");
  });
});

describe("a network printer", () => {
  let server: Server;
  let received: Buffer;
  let port: number;

  beforeEach(async () => {
    received = Buffer.alloc(0);
    server = createServer((socket) => {
      socket.on("data", (chunk) => (received = Buffer.concat([received, chunk])));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as { port: number }).port;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const ticket = {
    id: "t1",
    saleLocalId: "s1",
    stationCode: "grill",
    kind: "order" as const,
    attempts: 0,
    payload: { saleLocalId: "s1", orderNumber: "007", orderType: "dine_in", covers: 2, occurredAt: "2026-12-11T12:05:00.000Z", items: [{ name: "Burger", variantName: null, quantity: "1", modifiers: [], note: null }] },
  };

  it("gets the ticket's bytes over TCP, one set per copy", async () => {
    await printToStation({ id: "s", code: "grill", name: "Grill", printerAddress: `tcp://127.0.0.1:${port}`, paperWidth: 80, copies: 2 }, ticket, "UTC");
    await vi.waitFor(() => expect(received.toString("latin1").split("Burger").length - 1).toBe(2));
    expect(received.toString("latin1")).toContain("Copy 2 of 2");
  });

  it("fails clearly when nothing is listening, and when no printer is set", async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    server = createServer();
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    await expect(
      printToStation({ id: "s", code: "grill", name: "Grill", printerAddress: "tcp://127.0.0.1:1", paperWidth: 80, copies: 1 }, ticket, "UTC"),
    ).rejects.toThrow();
    await expect(
      printToStation({ id: "s", code: "grill", name: "Grill", printerAddress: null, paperWidth: 80, copies: 1 }, ticket, "UTC"),
    ).rejects.toThrow(/no printer set up/);
  });
});
