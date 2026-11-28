import type { Transaction } from "@devsfleet/db";
import { THEMES, resolvePlan, type PageDraft, type StorefrontDraftSettings, type ThemeId } from "@devsfleet/shared-types";
import { AppError, ERROR_CODES } from "@devsfleet/shared-utils";
import type { HomeSectionsSchema, NavigationDto, ThemeDto } from "./appearance.dto.js";
import type { z } from "zod";

export interface AppearancePatch {
  theme?: ThemeDto;
  homeSections?: z.infer<typeof HomeSectionsSchema>;
  navigation?: NavigationDto;
  /** Draft saves only: custom pages, each replaced whole. A live settings save has no pages. */
  pages?: Record<string, PageDraft>;
}

/**
 * Apply a PATCH to the look of a store. The ONE merge used by a live save and
 * a draft save, so a field behaves the same whichever screen sent it:
 * colours, layout and the announcement merge field by field, social links and
 * the section list are replaced wholesale, and theme options merge one theme
 * at a time so saving Atelier's never touches Bazaar's.
 */
export function mergeAppearance(current: StorefrontDraftSettings, patch: AppearancePatch): StorefrontDraftSettings {
  const { theme, homeSections, navigation } = patch;
  return {
    theme: theme
      ? {
          ...current.theme,
          ...theme,
          colors: { ...current.theme.colors, ...theme.colors },
          layout: { ...current.theme.layout, ...theme.layout },
          announcement: { ...current.theme.announcement, ...theme.announcement },
          social: theme.social ?? current.theme.social,
          options: mergeThemeOptions(current.theme.options, theme.options),
        }
      : current.theme,
    homeSections: homeSections ?? current.homeSections,
    navigation: { ...current.navigation, ...navigation },
  };
}

function mergeThemeOptions(
  current: StorefrontDraftSettings["theme"]["options"],
  patch: ThemeDto["options"],
): StorefrontDraftSettings["theme"]["options"] {
  if (!patch) return current;
  const out = { ...current };
  for (const [id, values] of Object.entries(patch) as [ThemeId, Record<string, string | boolean> | undefined][]) {
    if (values) out[id] = { ...current[id], ...values };
  }
  return out;
}

/**
 * A premium theme goes LIVE only on a plan that includes it. Called wherever a
 * theme reaches shoppers: a publish, and a direct settings save. Previewing a
 * draft never calls it — trying the theme on your own products is the upsell.
 *
 * Only a change to the THEME is checked. A tenant who drops to a plan without
 * premium themes keeps the one already live (the shop does not change under
 * their customers) and can still publish home-page content and menus; what
 * they cannot do is restyle it, or switch to another premium theme.
 */
export async function assertThemeChangeAllowed(
  tx: Transaction,
  before: StorefrontDraftSettings["theme"],
  after: StorefrontDraftSettings["theme"],
): Promise<void> {
  if (THEMES[after.id].tier !== "premium") return;
  if (sameValue(before, after)) return;
  const tenant = await tx.query.tenants.findFirst({ columns: { planId: true } });
  if (!resolvePlan(tenant?.planId).features.premiumThemes) {
    throw new AppError(
      ERROR_CODES.PLAN_LIMIT_EXCEEDED,
      `${THEMES[after.id].label} is a premium theme and your plan does not include it. Preview it as much as you like; upgrade to publish it.`,
    );
  }
}

/** Deep equality that ignores key order: a stored row and a freshly merged one list their keys differently. */
export function sameValue(a: unknown, b: unknown): boolean {
  return stable(a) === stable(b);
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "undefined";
}
