import { describe, expect, it } from "vitest";
import { formatDateValue, timeOptions } from "./date-picker";

describe("timeOptions", () => {
  it("covers the whole day in steps", () => {
    const quarters = timeOptions(15);
    expect(quarters).toHaveLength(96);
    expect(quarters[0]).toBe("00:00");
    expect(quarters.at(-1)).toBe("23:45");
    expect(timeOptions(30)).toHaveLength(48);
  });

  it("keeps a stored time that falls between steps, in order", () => {
    const times = timeOptions(30, "09:10");
    expect(times).toContain("09:10");
    expect(times.indexOf("09:10")).toBe(times.indexOf("09:00") + 1);
  });

  it("ignores a value that is not HH:mm", () => {
    expect(timeOptions(30, "9am")).toHaveLength(48);
  });
});

describe("formatDateValue", () => {
  it("is empty for no date or a malformed one", () => {
    expect(formatDateValue("")).toBe("");
    expect(formatDateValue("2026-13")).toBe("");
  });

  it("reads the stored date on the local calendar, never shifted by a timezone", () => {
    expect(formatDateValue("2026-12-01")).toContain("2026");
    expect(formatDateValue("2026-12-01")).toMatch(/\b1\b/);
  });
});
