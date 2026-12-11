import { describe, expect, it } from "vitest";
import { ArrangeDiningTablesSchema, CreateDiningTableSchema, UpdateDiningTableSchema } from "./floor-dto.js";
import { AddTabItemPayloadSchema, OpenTabPayloadSchema, TabChangePayloadSchema, TabItemChangePayloadSchema } from "./tabs-dto.js";

const ID = "0b9f1c62-3a51-4d8e-a7c4-5e6f7a8b9c0d";
const AT = "2026-12-11T14:43:36.819Z";

describe("open-bill payloads from a till", () => {
  it("opens a takeaway bill with no table", () => {
    expect(OpenTabPayloadSchema.parse({ orderType: "takeaway", openedAt: AT })).toEqual({
      tableId: null,
      tableLabel: null,
      orderType: "takeaway",
      covers: null,
      label: null,
      customerId: null,
      openedAt: AT,
    });
  });

  it("takes an item with its options, and refuses a zero quantity or a negative price", () => {
    const item = {
      tabLocalId: ID,
      variantId: ID,
      productName: "Burger",
      quantity: 2,
      unitPrice: "30.00",
      modifiers: [{ modifierId: ID, groupId: ID, groupName: "Extras", name: "No pickles", priceDelta: "-1.00" }],
      addedAt: AT,
    };
    expect(AddTabItemPayloadSchema.parse(item).modifiers?.[0]?.priceDelta).toBe("-1.0000");
    expect(AddTabItemPayloadSchema.safeParse({ ...item, quantity: 0 }).success).toBe(false);
    expect(AddTabItemPayloadSchema.safeParse({ ...item, unitPrice: "-5" }).success).toBe(false);
  });

  it("needs a reason for a void or a comp, and knows no other kind of change", () => {
    const change = (c: unknown) => TabItemChangePayloadSchema.safeParse({ itemLocalId: ID, change: c, occurredAt: AT }).success;
    expect(change({ kind: "void", reason: "Cold", grant: "x.y.z" })).toBe(true);
    expect(change({ kind: "void", reason: "  " })).toBe(false);
    expect(change({ kind: "comp" })).toBe(false);
    expect(change({ kind: "refund" })).toBe(false);
    expect(TabChangePayloadSchema.safeParse({ tabLocalId: ID, change: { kind: "merge", intoTabLocalId: "nope" }, occurredAt: AT }).success).toBe(false);
  });
});

describe("floor plan input", () => {
  const branchId = ID;

  it("defaults a new table to a 2×2 square for four at the corner", () => {
    expect(CreateDiningTableSchema.parse({ branchId, label: " 12 " })).toMatchObject({ label: "12", seats: 4, shape: "square", x: 0, y: 0, w: 2, h: 2, areaId: null });
  });

  it("keeps tables on the grid", () => {
    expect(UpdateDiningTableSchema.safeParse({ x: -1 }).success).toBe(false);
    expect(UpdateDiningTableSchema.safeParse({ w: 0 }).success).toBe(false);
    expect(UpdateDiningTableSchema.safeParse({ shape: "hexagon" }).success).toBe(false);
    expect(ArrangeDiningTablesSchema.safeParse({ tables: [] }).success).toBe(false);
  });
});
