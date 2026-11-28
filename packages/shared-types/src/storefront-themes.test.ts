import { describe, expect, it } from "vitest";
import {
  DEFAULT_THEME,
  FONT_PAIR_IDS,
  HEX_COLOR,
  THEME_PRESETS,
  THEME_PRESET_IDS,
  presetsForTheme,
  resolveTheme,
  switchTheme,
} from "./storefront-appearance.js";
import { THEMES, THEME_IDS, resolveThemeOptions } from "./storefront-themes.js";

describe("themes", () => {
  it("a store saved before themes existed draws as Foundry, exactly as before", () => {
    const legacy = { preset: "ocean", colors: { ink: "#10243e" } } as never;
    const theme = resolveTheme(legacy);
    expect(theme.id).toBe("foundry");
    expect(theme.options).toEqual({});
    expect(theme.colors.ink).toBe("#10243e");
  });

  it("a theme this build does not ship falls back to the default instead of crashing", () => {
    expect(resolveTheme({ id: "neon" } as never).id).toBe("foundry");
  });

  it("every theme offers at least one style, and every style is valid", () => {
    for (const id of THEME_IDS) expect(presetsForTheme(id).length).toBeGreaterThan(0);
    for (const id of THEME_PRESET_IDS) {
      const p = THEME_PRESETS[id];
      expect(THEME_IDS).toContain(p.theme);
      expect(FONT_PAIR_IDS).toContain(p.font);
      for (const c of Object.values(p.colors)) expect(c).toMatch(HEX_COLOR);
    }
  });

  it("Foundry's styles keep the ids they had before themes", () => {
    expect(presetsForTheme("foundry")).toEqual(["workshop", "ocean", "boutique", "fresh", "midnight"]);
  });

  it("switching theme takes the new theme's first style but keeps the shop's own assets and options", () => {
    const current = {
      ...DEFAULT_THEME,
      faviconUrl: "https://cdn.example/fav.png",
      social: { instagram: "https://instagram.com/shop" },
      options: { atelier: { imageRatio: "square" } },
    };
    const next = switchTheme(current, "atelier");
    expect(next.id).toBe("atelier");
    expect(next.preset).toBe(presetsForTheme("atelier")[0]);
    expect(next.faviconUrl).toBe(current.faviconUrl);
    expect(next.social).toEqual(current.social);
    expect(next.options).toEqual(current.options);
  });

  it("options fill defaults and drop unknown keys and wrong types", () => {
    const options = resolveThemeOptions("atelier", {
      atelier: { imageRatio: "square", overlayHeader: "yes", made_up: true } as never,
    });
    expect(options).toEqual({ overlayHeader: true, imageRatio: "square", uppercaseNav: true });
  });

  it("a select option outside its choices falls back to its default", () => {
    expect(resolveThemeOptions("bazaar", { bazaar: { searchBar: "rainbow" } }).searchBar).toBe("accent");
  });

  it("option keys are unique within a theme and every default is one of its choices", () => {
    for (const id of THEME_IDS) {
      const keys = THEMES[id].options.map((o) => o.key);
      expect(new Set(keys).size).toBe(keys.length);
      for (const o of THEMES[id].options) {
        if (o.type === "select") expect(o.choices.map((c) => c.value)).toContain(o.default);
      }
    }
  });
});
