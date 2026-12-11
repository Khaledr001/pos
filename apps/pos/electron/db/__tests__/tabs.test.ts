import Database from "better-sqlite3";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { migrate } from "../sqlite.js";

let db: Database.Database;

vi.mock("../sqlite.js", async () => {
  const actual = await vi.importActual<typeof import("../sqlite.js")>("../sqlite.js");
  return { ...actual, getDatabase: () => db };
});

const { commitSale } = await import("../repositories.js");
const tabs = await import("../tabs.js");

const BURGER = { variantId: "burger", productName: "Burger", sku: "BRG", quantity: "1", unitPrice: "30.00", taxPercent: "5" };
const COLA = { variantId: "cola", productName: "Cola", sku: "COL", quantity: "2", unitPrice: "6.00", taxPercent: "5" };

function outbox() {
  return db.prepare(`SELECT entity, local_id AS localId, payload, status FROM outbox ORDER BY sequence`).all() as Array<{
    entity: string;
    localId: string;
    payload: string;
    status: string;
  }>;
}

function tickets() {
  return db.prepare(`SELECT station_code AS station, kind, payload FROM kitchen_tickets ORDER BY created_at, rowid`).all() as Array<{
    station: string;
    kind: string;
    payload: string;
  }>;
}

function openTable4() {
  return tabs.openTab({ tableId: "t4", orderType: "dine_in", covers: 2, label: null, customerId: null, userId: "u-waiter" });
}

beforeEach(() => {
  db = new Database(":memory:");
  migrate(db);
  const variant = db.prepare(
    `INSERT INTO variants (id, product_id, sku, product_name, search_key, is_stock_tracked, kitchen_station, updated_at)
     VALUES (?, ?, ?, ?, '', 0, ?, datetime('now'))`,
  );
  variant.run("burger", "p-burger", "BRG", "Burger", "grill");
  variant.run("cola", "p-cola", "COL", "Cola", null);
  db.prepare(
    `INSERT INTO kitchen_stations (id, code, name, printer_address, paper_width, copies, sort_order, updated_at)
     VALUES ('s-grill', 'grill', 'Grill', 'tcp://10.0.0.5:9100', 80, 1, 0, datetime('now'))`,
  ).run();
  db.prepare(`INSERT INTO dining_tables (id, label, updated_at) VALUES ('t4', '4', datetime('now')), ('t5', '5', datetime('now'))`).run();
});

describe("an open bill on this till", () => {
  it("opens on a table and queues the bill and each item for the server", () => {
    const tab = openTable4();
    tabs.addTabItems(tab.localId, [BURGER, COLA], "u-waiter");

    const queued = outbox();
    expect(queued.map((q) => q.entity)).toEqual(["dining_tab", "dining_tab_item", "dining_tab_item"]);
    expect(JSON.parse(queued[0]!.payload)).toMatchObject({ tableId: "t4", tableLabel: "4", orderType: "dine_in", covers: 2 });
    expect(JSON.parse(queued[1]!.payload)).toMatchObject({ tabLocalId: tab.localId, variantId: "burger", quantity: 1, unitPrice: "30.00" });

    const floor = tabs.floorPlan();
    expect(floor.tabs).toHaveLength(1);
    expect(floor.tabs[0]!.items.map((i) => i.productName)).toEqual(["Burger", "Cola"]);
  });

  it("sends only what the kitchen hasn't seen, with the table on the ticket", () => {
    const tab = openTable4();
    tabs.addTabItems(tab.localId, [BURGER, COLA], "u-waiter");
    expect(tabs.sendTab(tab.localId)).toEqual({ sent: 2, tickets: 1 });

    const [ticket] = tickets();
    expect(ticket).toMatchObject({ station: "grill", kind: "order" });
    expect(JSON.parse(ticket!.payload)).toMatchObject({ tableLabel: "4", covers: 2, items: [{ name: "Burger", quantity: "1" }] });

    // A second send with nothing new does nothing.
    expect(tabs.sendTab(tab.localId)).toEqual({ sent: 0, tickets: 0 });
    tabs.addTabItems(tab.localId, [BURGER], "u-waiter");
    expect(tabs.sendTab(tab.localId)).toEqual({ sent: 1, tickets: 1 });
    expect(outbox().filter((q) => q.entity === "dining_tab_item_change")).toHaveLength(3);
  });

  it("prints VOID at the kitchen only for something it already had", () => {
    const tab = openTable4();
    tabs.addTabItems(tab.localId, [BURGER], "u-waiter");
    const [unsent] = tabs.getTab(tab.localId)!.items;
    expect(tabs.changeTabItem(unsent!.localId, { kind: "void", reason: "Changed mind" })).toEqual({ tickets: 0 });

    tabs.addTabItems(tab.localId, [BURGER], "u-waiter");
    tabs.sendTab(tab.localId);
    const sent = tabs.getTab(tab.localId)!.items.find((i) => !i.voidedAt)!;
    // A waiter without the permission, and no manager's grant: nothing reaches the kitchen.
    tabs.rememberSignedIn(["restaurant:order"]);
    const before = tickets().length;
    expect(() => tabs.changeTabItem(sent.localId, { kind: "void", reason: "Cold" })).toThrow(/manager's approval/);
    expect(() => tabs.changeTabItem(sent.localId, { kind: "comp", reason: "Birthday" })).toThrow(/manager's approval/);
    expect(tickets()).toHaveLength(before);
    expect(tabs.getTab(tab.localId)!.items.find((i) => i.localId === sent.localId)!.voidedAt).toBeNull();
    expect(tabs.changeTabItem(sent.localId, { kind: "void", reason: "Cold", grant: "signed" })).toEqual({ tickets: 1 });

    const voidTicket = tickets().at(-1)!;
    expect(voidTicket.kind).toBe("void");
    expect(JSON.parse(voidTicket.payload)).toMatchObject({ tableLabel: "4", reason: "Cold", items: [{ name: "Burger" }] });
    // The grant travels to the server, which is what decides.
    expect(JSON.parse(outbox().at(-1)!.payload)).toMatchObject({ itemLocalId: sent.localId, change: { kind: "void", grant: "signed" } });
  });

  it("settles items through a sale, closes the bill when all are paid, and doesn't cook them twice", () => {
    const tab = openTable4();
    tabs.addTabItems(tab.localId, [BURGER, COLA], "u-waiter");
    tabs.sendTab(tab.localId);
    const [burger, cola] = tabs.getTab(tab.localId)!.items;
    const before = tickets().length;

    const line = (item: typeof burger) => ({
      variantId: item!.variantId,
      productName: item!.productName,
      productSku: item!.sku ?? "",
      quantity: item!.quantity,
      unitPrice: item!.unitPrice,
      discountPercent: "0",
      taxPercent: "5",
      lineSubtotal: "0",
      taxAmount: "0",
      total: "0",
      tabItemLocalId: item!.localId,
    });
    const draft = (localId: string, items: Array<typeof burger>) => ({
      localId,
      customerId: null,
      cashSessionId: null,
      lines: items.map(line),
      subtotal: "0",
      taxAmount: "0",
      discountAmount: "0",
      total: "0",
      payments: [],
      occurredAt: "2026-12-11T13:00:00.000Z",
      orderType: "dine_in",
      tabLocalId: tab.localId,
    });

    // Split: the burger first.
    commitSale(draft("sale-1", [burger]));
    expect(tabs.getTab(tab.localId)!.status).toBe("open");
    commitSale(draft("sale-2", [cola]));
    expect(tabs.getTab(tab.localId)!.status).toBe("closed");
    expect(tabs.floorPlan().tabs).toHaveLength(0);

    expect(tickets()).toHaveLength(before);
    const pushed = JSON.parse(outbox().find((q) => q.localId === "sale-1")!.payload);
    expect(pushed).toMatchObject({ tabLocalId: tab.localId, lines: [{ variantId: "burger", tabItemLocalId: burger!.localId }] });
  });

  it("merges one bill into another and follows the merge when the old one is named", () => {
    const a = openTable4();
    tabs.addTabItems(a.localId, [BURGER], "u-waiter");
    const b = tabs.openTab({ tableId: "t5", orderType: "dine_in", covers: 3, label: null, customerId: null, userId: "u-waiter" });
    tabs.addTabItems(b.localId, [COLA], "u-waiter");

    const merged = tabs.changeTab(a.localId, { kind: "merge", intoTabLocalId: b.localId });
    expect(merged.localId).toBe(b.localId);
    expect(merged.covers).toBe(5);
    expect(merged.items.map((i) => i.productName).sort()).toEqual(["Burger", "Cola"]);
    expect(tabs.getTab(a.localId)!.localId).toBe(b.localId);
  });

  it("refuses to void a bill with food still on it", () => {
    const tab = openTable4();
    tabs.addTabItems(tab.localId, [BURGER], "u-waiter");
    expect(() => tabs.changeTab(tab.localId, { kind: "void", reason: "Walked out" })).toThrow(/Void them first/);
  });
});

describe("a pull of a bill this till has changed but not yet pushed", () => {
  it("keeps the till's own changes on top of the server's older view", () => {
    const tab = openTable4();
    tabs.addTabItems(tab.localId, [BURGER, COLA], "u-waiter");
    const [burger, cola] = tabs.getTab(tab.localId)!.items;
    tabs.changeTabItem(burger!.localId, { kind: "void", reason: "Wrong table" });
    tabs.changeTab(tab.localId, { kind: "billed" });

    // The server hasn't seen either change yet.
    const serverTab = { localId: tab.localId, tableId: "t4", tableLabel: "4", orderType: "dine_in", covers: 2, status: "open", openedAt: tab.openedAt };
    const serverItem = (item: typeof burger) => ({
      localId: item!.localId,
      tabLocalId: tab.localId,
      variantId: item!.variantId,
      productName: item!.productName,
      quantity: item!.quantity,
      unitPrice: item!.unitPrice,
      addedAt: item!.addedAt,
      sentAt: null,
      voidedAt: null,
      settledSaleId: null,
    });
    db.transaction(() => {
      tabs.applyPulledDiningRecord(db, "dining_tab", "srv-tab", serverTab);
      tabs.applyPulledDiningRecord(db, "dining_tab_item", "srv-1", serverItem(burger));
      tabs.applyPulledDiningRecord(db, "dining_tab_item", "srv-2", serverItem(cola));
      tabs.replayPendingTabChanges(db);
    })();

    const after = tabs.getTab(tab.localId)!;
    expect(after.status).toBe("billed");
    expect(after.items.find((i) => i.localId === burger!.localId)!.voidedAt).not.toBeNull();
    expect(after.items.find((i) => i.localId === cola!.localId)!.voidedAt).toBeNull();
  });

  it("takes the server's word once nothing is pending, including an item moved to a new bill", () => {
    const tab = openTable4();
    tabs.addTabItems(tab.localId, [BURGER], "u-waiter");
    const [burger] = tabs.getTab(tab.localId)!.items;
    db.prepare(`UPDATE outbox SET status = 'synced'`).run();

    db.transaction(() => {
      tabs.applyPulledDiningRecord(db, "dining_tab", "srv-tab", { localId: tab.localId, orderType: "dine_in", status: "closed", openedAt: tab.openedAt });
      tabs.applyPulledDiningRecord(db, "dining_tab", "srv-new", { localId: "new-tab", tableId: "t4", tableLabel: "4", orderType: "dine_in", status: "open", openedAt: tab.openedAt });
      tabs.applyPulledDiningRecord(db, "dining_tab_item", "srv-1", {
        localId: burger!.localId,
        tabLocalId: "new-tab",
        variantId: "burger",
        productName: "Burger",
        quantity: "1",
        unitPrice: "30.00",
        addedAt: burger!.addedAt,
        settledSaleId: null,
      });
      tabs.replayPendingTabChanges(db);
    })();

    expect(tabs.getTab(tab.localId)!.status).toBe("closed");
    expect(tabs.getTab("new-tab")!.items.map((i) => i.localId)).toEqual([burger!.localId]);
  });
});
