import type { HexColor } from "./storefront-appearance.js";

/** The garments the clothing rail can draw. */
export const GARMENT_KINDS = ["tee", "knit", "hoodie", "shirt", "jacket", "coat"] as const;
export type GarmentKind = (typeof GARMENT_KINDS)[number];

export const GARMENT_KIND_LABELS: Record<GarmentKind, string> = {
  tee: "T-shirt / polo",
  knit: "Knit / sweatshirt",
  hoodie: "Hoodie",
  shirt: "Shirt",
  jacket: "Jacket",
  coat: "Coat",
};

/** Words in a product name that say which garment it is. Checked in order: "hooded jacket" is a jacket. */
const KIND_WORDS: [GarmentKind, RegExp][] = [
  ["coat", /\b(coat|overcoat|trench|parka|mac)\b/i],
  ["jacket", /\b(jacket|blazer|bomber|windbreaker|gilet|vest|denim jacket|puffer)\b/i],
  ["hoodie", /\b(hoodie|hoody|hooded|zip[- ]?up)\b/i],
  ["shirt", /\b(shirt|oxford|button[- ]?down|flannel|blouse|overshirt|kurta|panjabi)\b/i],
  ["knit", /\b(knit|sweater|jumper|cardigan|sweatshirt|crewneck|henley|pullover|long[- ]?sleeve|turtleneck)\b/i],
  ["tee", /\b(t[- ]?shirt|tee|polo|tank|top|jersey)\b/i],
];

/** Common colour words, as a fabric would show them. */
const COLOUR_WORDS: [RegExp, HexColor][] = [
  [/\b(black|jet|onyx)\b/i, "#1b1c1e"],
  [/\b(white|optic)\b/i, "#f4f3ef"],
  [/\b(bone|ecru|cream|ivory|off[- ]?white|natural)\b/i, "#ece6da"],
  [/\b(grey|gray|heather|charcoal|ash)\b/i, "#9fa4aa"],
  [/\b(navy|ink|midnight)\b/i, "#1f2a44"],
  [/\b(blue|denim|indigo|cobalt)\b/i, "#3a5a8c"],
  [/\b(sky|light blue|powder)\b/i, "#a3d3eb"],
  [/\b(olive|khaki|army)\b/i, "#758151"],
  [/\b(green|forest|bottle)\b/i, "#185b37"],
  [/\b(sage|mint)\b/i, "#a8b9a0"],
  [/\b(brown|chocolate|mocha|coffee)\b/i, "#5b4031"],
  [/\b(tan|camel|sand|beige|stone|taupe)\b/i, "#c8ad88"],
  [/\b(red|crimson|scarlet)\b/i, "#b0302c"],
  [/\b(brick|rust|terracotta)\b/i, "#b05139"],
  [/\b(burgundy|maroon|wine|oxblood)\b/i, "#6b1f2a"],
  [/\b(pink|rose|blush)\b/i, "#e7b3bd"],
  [/\b(lilac|lavender|purple|violet)\b/i, "#ccb2e0"],
  [/\b(yellow|mustard|ochre|gold)\b/i, "#de9c31"],
  [/\b(orange|tangerine)\b/i, "#e2733a"],
];

/** Calm colours for pieces whose name says nothing, so a rail of them still looks deliberate. */
const NEUTRALS: HexColor[] = ["#ece6da", "#1b1c1e", "#9fa4aa", "#758151", "#1f2a44", "#c8ad88"];

/**
 * A first guess at how to draw a product on the clothing rail, from its name
 * (and a colour word, e.g. a variant's colour). Staff can change both in the
 * editor; the rail uses it as-is when nothing was picked.
 */
export function suggestGarment(name: string, colour?: string | null, index = 0): { kind: GarmentKind; color: HexColor } {
  const text = `${name} ${colour ?? ""}`;
  const kind = KIND_WORDS.find(([, re]) => re.test(name))?.[0] ?? "tee";
  const color = COLOUR_WORDS.find(([re]) => re.test(text))?.[1] ?? NEUTRALS[index % NEUTRALS.length]!;
  return { kind, color };
}
