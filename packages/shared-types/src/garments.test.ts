import { describe, expect, it } from "vitest";
import { GARMENT_KINDS, suggestGarment } from "./garments.js";
import { HEX_COLOR } from "./storefront-appearance.js";
import { resolveThemeOptions, THEMES } from "./storefront-themes.js";

describe("suggestGarment", () => {
  it("reads the garment from the product name", () => {
    expect(suggestGarment("Heavyweight hoodie").kind).toBe("hoodie");
    expect(suggestGarment("Oxford button-down shirt").kind).toBe("shirt");
    expect(suggestGarment("Piqué polo").kind).toBe("tee");
    expect(suggestGarment("Lambswool cardigan").kind).toBe("knit");
    expect(suggestGarment("Denim jacket").kind).toBe("jacket");
    expect(suggestGarment("Wool overcoat").kind).toBe("coat");
    // "Hooded jacket" is a jacket with a hood, not a hoodie.
    expect(suggestGarment("Hooded rain jacket").kind).toBe("jacket");
  });

  it("finds a colour in the name or the colour word, else a calm neutral", () => {
    expect(suggestGarment("Tee · Olive").color).toBe("#758151");
    expect(suggestGarment("Basic tee", "Navy").color).toBe("#1f2a44");
    const plain = suggestGarment("Basic tee", null, 2);
    expect(HEX_COLOR.test(plain.color)).toBe(true);
    expect(suggestGarment("Basic tee", null, 0).color).not.toBe(suggestGarment("Basic tee", null, 1).color);
  });

  it("falls back to a tee for a name it doesn't know", () => {
    expect(suggestGarment("Item 42").kind).toBe("tee");
    expect(GARMENT_KINDS).toContain(suggestGarment("Anything").kind);
  });
});

describe("Rail theme", () => {
  it("is premium and fills in its options", () => {
    expect(THEMES.rail.tier).toBe("premium");
    expect(resolveThemeOptions("rail", undefined)).toEqual({ hanger: "wood", autoplay: true, imageRatio: "portrait", uppercaseNav: true, footwearCategories: [], sneakerQuickView: true });
    expect(resolveThemeOptions("rail", { rail: { hanger: "matte", autoplay: false, imageRatio: "nope" } })).toMatchObject({ hanger: "matte", autoplay: false, imageRatio: "portrait" });
  });
});
