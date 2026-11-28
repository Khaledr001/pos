import { HEX_COLOR, type StorefrontTheme } from "@devsfleet/shared-types";

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio of two six-digit hex colours. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Readability warnings for a colour choice, against WCAG AA (4.5:1). Warnings,
 * not refusals: a shop may want a pale brand colour, but it should know its
 * buttons will be hard to read.
 */
export function themeWarnings(theme: StorefrontTheme): string[] {
  const out: string[] = [];
  const { accent, ink, background, surface } = theme.colors;
  if (HEX_COLOR.test(accent) && contrast(accent, "#ffffff") < 4.5)
    out.push(`White text on the primary action colour has a contrast of ${contrast(accent, "#ffffff").toFixed(1)}:1; buttons will be hard to read. Aim for 4.5:1 or more.`);
  if (HEX_COLOR.test(ink) && HEX_COLOR.test(background) && contrast(ink, background) < 4.5)
    out.push(`Text on the page background has a contrast of ${contrast(ink, background).toFixed(1)}:1. Aim for 4.5:1 or more.`);
  if (HEX_COLOR.test(ink) && HEX_COLOR.test(surface) && contrast(ink, surface) < 4.5)
    out.push(`Text on cards and panels has a contrast of ${contrast(ink, surface).toFixed(1)}:1. Aim for 4.5:1 or more.`);
  return out;
}
