import { describe, expect, it } from "vitest";
import { localDate, reportWindow } from "./report-window.js";

describe("the days a report covers", () => {
  it("defaults to the last 30 days ending today at the business, not on the server", () => {
    // 22:30 UTC on the 10th is already 02:30 on the 11th in Dubai.
    const now = new Date("2026-12-10T22:30:00Z");
    expect(reportWindow({}, "Asia/Dubai", { now })).toEqual({ from: "2026-11-12", to: "2026-12-11", days: 30 });
    expect(reportWindow({}, "UTC", { now }).to).toBe("2026-12-10");
  });

  it("counts both ends", () => {
    expect(reportWindow({ from: "2026-12-01", to: "2026-12-01" }, "Asia/Dubai").days).toBe(1);
    expect(reportWindow({ from: "2026-02-01", to: "2026-03-01" }, "Asia/Dubai").days).toBe(29);
  });

  it("refuses a window that runs backwards", () => {
    expect(() => reportWindow({ from: "2026-12-02", to: "2026-12-01" }, "UTC")).toThrow(/start date/);
  });

  it("caps the length only when the caller sets a cap", () => {
    const twoYears = { from: "2025-01-01", to: "2026-12-31" };
    expect(() => reportWindow(twoYears, "UTC", { maxDays: 366 })).toThrow(/366 days/);
    expect(reportWindow(twoYears, "UTC").days).toBe(730);
  });
});

describe("the business's calendar date", () => {
  it("has already turned over in Dubai while it is still yesterday in UTC", () => {
    const lateEvening = new Date("2026-12-11T21:30:00Z");
    expect(localDate(lateEvening, "Asia/Dubai")).toBe("2026-12-12");
    expect(localDate(lateEvening, "UTC")).toBe("2026-12-11");
  });
});
