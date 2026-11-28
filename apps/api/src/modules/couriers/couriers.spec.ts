import { COURIERS, SHIPMENT_STATUSES, type ShipmentStatus } from "@devsfleet/shared-types";
import { Money } from "@devsfleet/shared-utils";
import { describe, expect, it } from "vitest";
import { kindForStatus, type ParcelRequest } from "./adapters/courier-adapter.js";
import { createAdapter, hasAdapter } from "./adapters/registry.js";
import { SandboxAdapter, textPdf } from "./adapters/sandbox.adapter.js";
import { redact } from "./courier-shipments.service.js";
import { backoffDelay, nextPollDelay, transitionFor } from "./shipment-policy.js";

const apply = (from: ShipmentStatus, to: ShipmentStatus | null) => transitionFor(from, to);

describe("transitionFor", () => {
  it("moves a parcel forward through the courier's steps", () => {
    expect(apply("booked", "picked_up")).toEqual({ apply: true, to: "picked_up" });
    expect(apply("picked_up", "out_for_delivery")).toEqual({ apply: true, to: "out_for_delivery" });
    expect(apply("booked", "delivered")).toEqual({ apply: true, to: "delivered" }); // steps may be skipped
  });

  it("never moves backwards, so a late webhook cannot undo a newer poll", () => {
    expect(apply("out_for_delivery", "picked_up")).toEqual({ apply: false });
    expect(apply("in_transit", "booked")).toEqual({ apply: false });
    // Found by the end-to-end run: a late "in transit" after "out for delivery".
    expect(apply("out_for_delivery", "in_transit")).toEqual({ apply: false });
  });

  it("comes off hold forwards, never back to 'picked up'", () => {
    expect(apply("on_hold", "in_transit")).toEqual({ apply: true, to: "in_transit" });
    expect(apply("on_hold", "delivered")).toEqual({ apply: true, to: "delivered" });
    expect(apply("on_hold", "picked_up")).toEqual({ apply: false });
    expect(apply("return_in_transit", "on_hold")).toEqual({ apply: false });
  });

  it("lets a parcel go on hold and come off it again", () => {
    expect(apply("out_for_delivery", "on_hold")).toEqual({ apply: true, to: "on_hold" });
    expect(apply("on_hold", "out_for_delivery")).toEqual({ apply: true, to: "out_for_delivery" });
  });

  it("never moves a delivered parcel on its own, and flags a contradicting report", () => {
    for (const later of ["returned", "return_in_transit", "cancelled"] as const) {
      const t = apply("delivered", later);
      expect(t.apply).toBe(false);
      expect(t.apply === false && t.attention).toBeTruthy();
    }
    expect(apply("delivered", "in_transit")).toEqual({ apply: false });
  });

  it("takes a return from any step before delivery, then only 'returned'", () => {
    expect(apply("out_for_delivery", "return_in_transit")).toEqual({ apply: true, to: "return_in_transit" });
    expect(apply("return_in_transit", "returned")).toEqual({ apply: true, to: "returned" });
    expect(apply("return_in_transit", "delivered")).toEqual({ apply: false });
  });

  it("flags a status the adapter could not read, without changing anything", () => {
    const t = apply("in_transit", null);
    expect(t.apply).toBe(false);
    expect(t.apply === false && t.attention).toBeTruthy();
  });

  it("leaves a booking in progress to the booking itself", () => {
    expect(apply("booking", "picked_up")).toEqual({ apply: false });
  });

  it("settles a lost booking from whatever the courier says", () => {
    expect(apply("booking_unknown", "booked")).toEqual({ apply: true, to: "booked" });
    expect(apply("booking_unknown", "in_transit")).toEqual({ apply: true, to: "in_transit" });
  });

  it("flags news about a failed or cancelled booking instead of reviving it", () => {
    for (const from of ["failed", "cancelled"] as const) {
      const t = apply(from, "picked_up");
      expect(t.apply === false && t.attention).toBeTruthy();
    }
  });

  it("answers every pair of statuses without throwing", () => {
    for (const from of SHIPMENT_STATUSES) for (const to of SHIPMENT_STATUSES) expect(() => transitionFor(from, to)).not.toThrow();
  });
});

describe("polling", () => {
  it("stops polling a finished parcel", () => {
    for (const s of ["delivered", "returned", "cancelled", "failed"] as const) expect(nextPollDelay(s, false)).toBeNull();
  });

  it("polls a courier without webhooks more often, most while out for delivery", () => {
    expect(nextPollDelay("out_for_delivery", false)!).toBeLessThan(nextPollDelay("in_transit", false)!);
    expect(nextPollDelay("in_transit", false)!).toBeLessThan(nextPollDelay("in_transit", true)!);
  });

  it("checks a lost booking soon", () => {
    expect(nextPollDelay("booking_unknown", true)!).toBeLessThanOrEqual(5 * 60_000);
  });

  it("backs off after failures and keeps trying", () => {
    expect(backoffDelay(1)).toBeLessThan(backoffDelay(2));
    expect(backoffDelay(10)).toBe(backoffDelay(50));
  });
});

describe("kindForStatus", () => {
  it.each([
    [200, "ok"],
    [201, "ok"],
    [400, "rejected"],
    [422, "rejected"],
    [401, "permanent"],
    [403, "permanent"],
    [429, "retry"],
    [500, "retry"],
    [503, "retry"],
    [302, "permanent"],
  ] as const)("%s -> %s", (status, kind) => {
    expect(kindForStatus(status)).toBe(kind);
  });
});

const parcel = (note?: string): ParcelRequest => ({
  merchantRef: "WEB-1-1",
  parcel: { recipientName: "Test", phone: "+971500000000", address: "Shop 1", zone: "DUBAI", items: 1, ...(note ? { note } : {}) },
  weightKg: 3.2,
  codAmount: Money.toMinor("150"),
  declaredValue: Money.toMinor("150"),
  currency: "AED",
  pickup: { contactName: "Shop", phone: "+971500000001", address: "Warehouse", zone: "DUBAI" },
  defaults: {},
});

describe("SandboxAdapter", () => {
  const adapter = new SandboxAdapter();

  it("books, with a consignment id derived from our reference so a lost answer can be found", async () => {
    const booked = await adapter.createShipment(parcel());
    expect(booked.ok && booked.value).toMatchObject({ externalId: "SBX-WEB-1-1", status: "booked" });
    const found = await adapter.findByMerchantRef("WEB-1-1");
    expect(found.ok && found.value?.externalId).toBe("SBX-WEB-1-1");
  });

  it("prices by weight: 10 for the first kilo, 2 for each started kilo after", async () => {
    const quote = await adapter.quote(parcel());
    expect(quote.ok && Money.toDecimalString(quote.value.fee, 2)).toBe("16.00"); // 3.2 kg -> 4 started kilos
  });

  it("rehearses a refusal and a lost answer through the delivery note", async () => {
    expect(await adapter.createShipment(parcel("[reject]"))).toMatchObject({ ok: false, kind: "rejected" });
    expect(await adapter.createShipment(parcel("[timeout]"))).toMatchObject({ ok: false, kind: "retry" });
  });

  it("produces a real PDF label", async () => {
    const label = await adapter.label("SBX-WEB-1-1");
    expect(label.ok && label.value.pdf.subarray(0, 8).toString()).toBe("%PDF-1.4");
    expect(textPdf(["a (b) \\ c"]).toString("latin1")).toContain("(a \\(b\\) \\\\ c)");
  });

  it("is the only courier connectable until its adapter lands", () => {
    expect(hasAdapter("sandbox")).toBe(true);
    for (const code of ["steadfast", "pathao", "redx", "paperfly", "aramex", "jeebly", "quiqup", "imile"] as const) {
      expect(hasAdapter(code)).toBe(false);
      expect(createAdapter(code, { mode: "sandbox", credentials: {}, send: async () => ({ status: 200, body: "", bytes: Buffer.alloc(0), contentType: null }) })).toBeNull();
    }
  });
});

describe("courier catalogue", () => {
  it("collects whole taka in Bangladesh", () => {
    for (const c of Object.values(COURIERS)) if (c.country === "BD") expect(c.capabilities.codDecimals).toBe(0);
  });

  it("builds tracking links with the number escaped", () => {
    expect(COURIERS.aramex.trackingUrl!("12 34&x")).toContain("ShipmentNumber=12%2034%26x");
  });
});

describe("redact", () => {
  it("keeps statuses and amounts, removes people and secrets, at any depth", () => {
    const out = redact({
      status: "delivered",
      cod_amount: 500,
      recipient_phone: "01700000000",
      data: { customer_name: "Rahim", token: "abc", consignment_id: 77 },
    });
    expect(out).toEqual({
      status: "delivered",
      cod_amount: 500,
      recipient_phone: "[redacted]",
      data: { customer_name: "[redacted]", token: "[redacted]", consignment_id: 77 },
    });
  });
});
