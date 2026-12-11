import Database from "better-sqlite3";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { migrate } from "../sqlite.js";

let db: Database.Database;

vi.mock("../sqlite.js", async () => {
  const actual = await vi.importActual<typeof import("../sqlite.js")>("../sqlite.js");
  return { ...actual, getDatabase: () => db };
});

const { commitSale, findSale, modifierGroupsFor, setState } = await import("../repositories.js");

const CHEESE = { modifierId: "m-cheese", groupId: "g-extras", groupName: "Extras", name: "Cheese", priceDelta: "4.00" };

function dishDraft(overrides: Record<string, unknown> = {}) {
  return {
    localId: "sale-r1",
    customerId: null,
    cashSessionId: null,
    lines: [
      {
        variantId: "burger",
        productName: "Burger",
        productSku: "BRG",
        quantity: "2",
        unitPrice: "30.00",
        discountPercent: "0",
        taxPercent: "5",
        lineSubtotal: "68.00",
        taxAmount: "3.40",
        total: "71.40",
        modifiers: [CHEESE],
        kitchenNote: "no onion",
      },
    ],
    subtotal: "68.00",
    taxAmount: "3.74",
    discountAmount: "0",
    total: "78.54",
    payments: [{ method: "card", amount: "83.54" }],
    occurredAt: "2026-12-11T12:00:00.000Z",
    orderType: "dine_in",
    covers: 2,
    serviceChargePercent: "10",
    serviceChargeAmount: "6.80",
    serviceChargeTax: "0.34",
    tipAmount: "5.00",
    ...overrides,
  };
}

function outboxPayload(localId: string): Record<string, unknown> {
  const row = db.prepare(`SELECT payload FROM outbox WHERE local_id = ?`).get(localId) as { payload: string };
  return JSON.parse(row.payload) as Record<string, unknown>;
}

describe("restaurant sale at the till", () => {
  beforeEach(() => {
    db = new Database(":memory:");
    migrate(db);
    // A dish: no shelf stock and no inventory row at all.
    db.prepare(
      `INSERT INTO variants (id, product_id, sku, product_name, search_key, is_stock_tracked, updated_at)
       VALUES ('burger', 'p-burger', 'BRG', 'Burger', 'burger', 0, datetime('now'))`,
    ).run();
  });

  it("sells an untracked dish with no stock figure and leaves stock alone", () => {
    expect(() => commitSale(dishDraft())).not.toThrow();
    expect(db.prepare(`SELECT COUNT(*) AS n FROM inventory`).get()).toEqual({ n: 0 });
  });

  it("still refuses a tracked item past its stock", () => {
    db.prepare(`UPDATE variants SET is_stock_tracked = 1 WHERE id = 'burger'`).run();
    expect(() => commitSale(dishDraft())).toThrow(/only 0 left/);
  });

  it("stores the charged price locally and sends the dish's own price with its options", () => {
    commitSale(dishDraft());
    const sale = findSale("sale-r1") as { lines: Array<Record<string, unknown>>; tipAmount: string; orderType: string };
    expect(sale.lines[0]?.unitPrice).toBe("34.0000");
    expect(sale.lines[0]?.modifiers).toEqual([CHEESE]);
    expect(sale.lines[0]?.kitchenNote).toBe("no onion");
    expect(sale.tipAmount).toBe("5.00");
    expect(sale.orderType).toBe("dine_in");

    const payload = outboxPayload("sale-r1");
    expect(payload).toMatchObject({
      orderType: "dine_in",
      orderNumber: "001",
      covers: 2,
      serviceChargePercent: 10,
      tipAmount: "5.00",
    });
    expect((payload.lines as Array<Record<string, unknown>>)[0]).toMatchObject({
      unitPrice: "30.00",
      modifiers: [{ modifierId: "m-cheese", priceDelta: "4.00" }],
      kitchenNote: "no onion",
    });
  });

  it("numbers orders per day, with this terminal's prefix", () => {
    setState("order_prefix", "A");
    const first = commitSale(dishDraft({ localId: "s1" }));
    const second = commitSale(dishDraft({ localId: "s2" }));
    const nextDay = commitSale(dishDraft({ localId: "s3", occurredAt: "2026-12-12T12:00:00.000Z" }));
    expect([first.orderNumber, second.orderNumber, nextDay.orderNumber]).toEqual(["A-001", "A-002", "A-001"]);
  });

  it("adds nothing restaurant-shaped to a retail sale", () => {
    const retail = commitSale(
      dishDraft({
        orderType: undefined,
        covers: undefined,
        serviceChargePercent: undefined,
        serviceChargeAmount: undefined,
        serviceChargeTax: undefined,
        tipAmount: undefined,
        lines: [{ ...dishDraft().lines[0], modifiers: undefined, kitchenNote: undefined }],
      }),
    );
    expect(retail.orderNumber).toBeNull();
    const payload = outboxPayload("sale-r1");
    for (const key of ["orderType", "orderNumber", "covers", "serviceChargePercent", "tipAmount"]) {
      expect(payload).not.toHaveProperty(key);
    }
    expect((payload.lines as Array<Record<string, unknown>>)[0]).not.toHaveProperty("modifiers");
  });

  it("offers a dish's option groups in menu order, skipping empty ones", () => {
    const now = "datetime('now')";
    db.exec(`
      INSERT INTO modifier_groups (id, name, min_select, max_select, sort_order, updated_at) VALUES
        ('g-side', 'Choose a side', 1, 1, 0, ${now}),
        ('g-extras', 'Extras', 0, 5, 1, ${now}),
        ('g-empty', 'Sauces', 0, 2, 2, ${now});
      INSERT INTO modifiers (id, group_id, name, price_delta, sort_order, updated_at) VALUES
        ('m-fries', 'g-side', 'Fries', '0', 0, ${now}),
        ('m-salad', 'g-side', 'Salad', '2.00', 1, ${now}),
        ('m-cheese', 'g-extras', 'Cheese', '4.00', 0, ${now});
      INSERT INTO product_modifier_groups (id, product_id, group_id, sort_order, updated_at) VALUES
        ('l2', 'p-burger', 'g-extras', 1, ${now}),
        ('l1', 'p-burger', 'g-side', 0, ${now}),
        ('l3', 'p-burger', 'g-empty', 2, ${now});
    `);
    const groups = modifierGroupsFor("p-burger");
    expect(groups.map((g) => g.name)).toEqual(["Choose a side", "Extras"]);
    expect(groups[0]).toMatchObject({ minSelect: 1, maxSelect: 1 });
    expect(groups[0]?.modifiers.map((m) => m.name)).toEqual(["Fries", "Salad"]);
    expect(modifierGroupsFor("p-other")).toEqual([]);
  });
});

describe("cash rounding at the till", () => {
  beforeEach(() => {
    db = new Database(":memory:");
    migrate(db);
    db.prepare(
      `INSERT INTO variants (id, product_id, sku, product_name, search_key, is_stock_tracked, updated_at)
       VALUES ('burger', 'p-burger', 'BRG', 'Burger', 'burger', 0, datetime('now'))`,
    ).run();
  });

  it("keeps the rounding with the sale and sends it, so the server sees no shortfall", () => {
    commitSale(dishDraft({ localId: "sale-cash", tipAmount: undefined, total: "78.54", cashRounding: "-0.04", payments: [{ method: "cash", amount: "78.50" }] }));
    expect(outboxPayload("sale-cash").cashRounding).toBe("-0.0400");
    expect((findSale("sale-cash") as { cashRounding: string }).cashRounding).toBe("-0.0400");
  });

  it("sends nothing for a sale that wasn't rounded", () => {
    commitSale(dishDraft({ localId: "sale-card", cashRounding: "0" }));
    expect(outboxPayload("sale-card")).not.toHaveProperty("cashRounding");
  });
});
