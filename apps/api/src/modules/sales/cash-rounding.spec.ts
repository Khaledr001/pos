import { Money } from "@devsfleet/shared-utils";
import { describe, expect, it } from "vitest";
import { cashRoundingFor } from "./cash-rounding.js";

describe("cashRoundingFor", () => {
  it("is zero when the till sent none", () => {
    expect(cashRoundingFor(undefined, [{ method: "card" }])).toBe(0n);
    expect(cashRoundingFor("0", [])).toBe(0n);
  });

  it("accepts a 25-fils rounding either way on a cash bill", () => {
    expect(cashRoundingFor("-0.08", [{ method: "cash" }])).toBe(Money.toMinor("-0.08"));
    expect(cashRoundingFor("0.12", [{ method: "card" }, { method: "cash" }])).toBe(Money.toMinor("0.12"));
  });

  it("refuses more than half a coin", () => {
    expect(() => cashRoundingFor("-0.20", [{ method: "cash" }])).toThrow(/at most 0.125/);
  });

  it("refuses rounding on a bill with no cash in it", () => {
    expect(() => cashRoundingFor("-0.08", [{ method: "card" }])).toThrow(/paid in cash/);
  });
});
