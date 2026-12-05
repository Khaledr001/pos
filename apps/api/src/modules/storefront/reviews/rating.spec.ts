import { describe, expect, it } from "vitest";
import { publicAuthorName, summariseRatings, variantLabel } from "./rating.js";

describe("summariseRatings", () => {
  it("is null with nothing approved: no reviews is no rating, not zero stars", () => {
    expect(summariseRatings([], [])).toBeNull();
  });

  it("averages to two decimals, exactly, with the per-star distribution", () => {
    const r = summariseRatings(
      [
        { rating: 5, n: 2 },
        { rating: 4, n: 1 },
        { rating: 3, n: 1 },
      ],
      [],
    );
    expect(r).toEqual({ average: "4.25", count: 4, distribution: [0, 0, 1, 1, 2], fit: null });
  });

  it("rounds half up like Postgres round(), so cards and the product page agree", () => {
    // 14 / 3 = 4.666… → 4.67
    expect(summariseRatings([{ rating: 5, n: 2 }, { rating: 4, n: 1 }], [])!.average).toBe("4.67");
    // 9 / 8 = 1.125 → 1.13
    expect(summariseRatings([{ rating: 1, n: 7 }, { rating: 2, n: 1 }], [])!.average).toBe("1.13");
    expect(summariseRatings([{ rating: 5, n: 1 }], [])!.average).toBe("5.00");
  });

  it("counts fit answers and ignores reviews that skipped the question", () => {
    const r = summariseRatings([{ rating: 4, n: 5 }], [
      { fit: "true", n: 3 },
      { fit: "small", n: 1 },
      { fit: null, n: 1 },
    ]);
    expect(r!.fit).toEqual({ small: 1, true: 3, large: 0 });
  });

  it("ignores out-of-range ratings rather than miscounting them", () => {
    expect(summariseRatings([{ rating: 0, n: 3 }, { rating: 6, n: 1 }], [])).toBeNull();
  });
});

describe("publicAuthorName", () => {
  it("shows the first name and an initial, never the full surname", () => {
    expect(publicAuthorName("Rahim", "khan")).toBe("Rahim K.");
    expect(publicAuthorName("  Sara ", "")).toBe("Sara");
    expect(publicAuthorName("", "Ali")).toBe("A.");
    expect(publicAuthorName("", "")).toBe("A shopper");
  });
});

describe("variantLabel", () => {
  it("describes the variant by its options, else its name", () => {
    expect(variantLabel({ size: "UK 9", colour: "Black" })).toBe("UK 9 / Black");
    expect(variantLabel({}, "Large")).toBe("Large");
    expect(variantLabel(null, null)).toBeNull();
  });
});
