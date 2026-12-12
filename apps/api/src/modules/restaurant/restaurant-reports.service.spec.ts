import { describe, expect, it } from "vitest";
import { perEach, shareOf, turnsPerTablePerDay } from "./restaurant-reports.service.js";

describe("table turns", () => {
  it("is seatings per table per day", () => {
    // 12 tables, 7 days, 210 seatings: each table sat 2.5 times a day.
    expect(turnsPerTablePerDay(210, 12, 7)).toBe("2.50");
    expect(turnsPerTablePerDay(3, 3, 41)).toBe("0.02");
  });

  it("is unknown with no tables, rather than infinite", () => {
    expect(turnsPerTablePerDay(5, 0, 7)).toBeNull();
  });
});

describe("food cost percentage", () => {
  it("is cost over revenue, keeping the money scale", () => {
    // 8.60 of ingredients in a 30.00 burger.
    expect(shareOf(86_000n, 300_000n)).toBe("28.67");
  });

  it("is unknown with no revenue, not zero and not a division by zero", () => {
    expect(shareOf(96_000n, 0n)).toBeNull();
  });
});

describe("averages per check and per cover", () => {
  it("divides money by a count", () => {
    expect(perEach(2_500_000n, 7)).toBe("35.71");
  });

  it("is unknown when nothing was counted", () => {
    expect(perEach(0n, 0)).toBeNull();
  });
});
