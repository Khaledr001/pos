import { describe, expect, it } from "vitest";
import { perEach, reportWindow, shareOf, turnsPerTablePerDay } from "./restaurant-reports.service.js";

describe("the days a restaurant report covers", () => {
  it("defaults to the last 30 days ending today at the business, not on the server", () => {
    // 22:30 UTC on the 10th is already 02:30 on the 11th in Dubai.
    const now = new Date("2026-12-10T22:30:00Z");
    expect(reportWindow({}, "Asia/Dubai", now)).toEqual({ from: "2026-11-12", to: "2026-12-11", days: 30 });
    expect(reportWindow({}, "UTC", now).to).toBe("2026-12-10");
  });

  it("counts both ends", () => {
    expect(reportWindow({ from: "2026-12-01", to: "2026-12-01" }, "Asia/Dubai").days).toBe(1);
    expect(reportWindow({ from: "2026-02-01", to: "2026-03-01" }, "Asia/Dubai").days).toBe(29);
  });

  it("refuses a window that runs backwards or past a year", () => {
    expect(() => reportWindow({ from: "2026-12-02", to: "2026-12-01" }, "UTC")).toThrow(/start date/);
    expect(() => reportWindow({ from: "2025-01-01", to: "2026-12-31" }, "UTC")).toThrow(/366 days/);
  });
});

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
