import { describe, expect, it } from "vitest";
import { isFootwear } from "./footwear";

const trainer = { breadcrumbs: [{ slug: "men", name: "Men" }, { slug: "shoes", name: "Shoes" }, { slug: "trainers", name: "Trainers" }], category: { slug: "trainers", name: "Trainers" } };

describe("isFootwear", () => {
  it("matches a product in a chosen category or anywhere under it", () => {
    expect(isFootwear(trainer, { footwearCategories: ["trainers"] })).toBe(true);
    expect(isFootwear(trainer, { footwearCategories: ["shoes"] })).toBe(true);
  });

  it("leaves everything else, and everything when nothing is chosen, on the standard page", () => {
    expect(isFootwear(trainer, { footwearCategories: ["bags"] })).toBe(false);
    expect(isFootwear(trainer, { footwearCategories: [] })).toBe(false);
    expect(isFootwear(trainer, {})).toBe(false);
    expect(isFootwear({ breadcrumbs: [], category: null }, { footwearCategories: ["shoes"] })).toBe(false);
  });
});
