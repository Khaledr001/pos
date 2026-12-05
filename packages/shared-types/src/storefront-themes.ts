/**
 * Storefront themes: complete designs the platform ships, which a tenant picks
 * and then styles. See docs/THEMES_PLAN.md and DECISIONS D22.
 *
 * A theme is CODE in the one storefront deployment (its header, footer,
 * product card, hero and stylesheet). What a tenant stores is only which theme,
 * which of its styles they started from, and the values of the options the
 * theme declares here. Tenants never supply templates or code: every shop runs
 * on the same deployment, so tenant code would run beside every other shop.
 *
 * Content (sections, pages, menus) belongs to no theme. Switching themes
 * redraws the same content and never loses any of it.
 */

const asConst = <const T extends readonly string[]>(values: T) => values;

export const THEME_IDS = asConst(["foundry", "atelier", "bazaar", "studio", "rail"]);
export type ThemeId = (typeof THEME_IDS)[number];

/** Today's design. A store saved before themes existed resolves to it, unchanged. */
export const DEFAULT_THEME_ID: ThemeId = "foundry";

/**
 * `premium` themes need the plan's `premiumThemes` feature to be PUBLISHED.
 * Previewing one is allowed on any plan: trying it on your own products is the
 * reason to upgrade.
 */
export type ThemeTier = "standard" | "premium";

export type ThemeOptionValue = string | boolean | string[];
export type ThemeOptions = Record<string, ThemeOptionValue>;

/**
 * One setting a theme offers. The same declaration builds the API's validation,
 * the admin form and the defaults, so the three can never disagree.
 */
export type ThemeOptionField =
  | { key: string; type: "boolean"; label: string; hint?: string; default: boolean }
  | {
      key: string;
      type: "select";
      label: string;
      hint?: string;
      default: string;
      choices: readonly { value: string; label: string }[];
    }
  /** Category slugs, chosen from the shop's own categories. A category covers everything under it. */
  | { key: string; type: "categories"; label: string; hint?: string; default: readonly string[]; max: number };

export interface ThemeDefinition {
  id: ThemeId;
  label: string;
  /** One line, for the gallery card. */
  blurb: string;
  /** Who it is built for. */
  bestFor: string;
  tier: ThemeTier;
  /**
   * Whether the header / product-card / footer layout variants apply. Only
   * Foundry has them: every other theme draws its own header, card and footer.
   * Page width and the sticky header apply to every theme.
   */
  usesLayoutVariants: boolean;
  options: readonly ThemeOptionField[];
}

export const THEMES: Record<ThemeId, ThemeDefinition> = {
  foundry: {
    id: "foundry",
    label: "Foundry",
    blurb: "Dense and practical: condensed type, a department bar and a search-first header.",
    bestFor: "Hardware, tools, building supply, trade counters",
    tier: "standard",
    usesLayoutVariants: true,
    options: [],
  },
  atelier: {
    id: "atelier",
    label: "Atelier",
    blurb: "A showroom: serif headings, large photography, quiet product cards and a lot of air.",
    bestFor: "Lighting, tiles, sanitaryware and furniture showrooms",
    tier: "premium",
    usesLayoutVariants: false,
    options: [
      {
        key: "overlayHeader",
        type: "boolean",
        label: "Header over the home page photo",
        hint: "On the home page, when the first section is a photo hero, the header sits on top of it.",
        default: true,
      },
      {
        key: "imageRatio",
        type: "select",
        label: "Product photo shape",
        default: "portrait",
        choices: [
          { value: "portrait", label: "Portrait (4:5)" },
          { value: "square", label: "Square" },
        ],
      },
      { key: "uppercaseNav", type: "boolean", label: "Capitalised menu links", default: true },
    ],
  },
  bazaar: {
    id: "bazaar",
    label: "Bazaar",
    blurb: "Built for big catalogues: a bold search bar, a department menu and a dense product grid.",
    bestFor: "Wholesalers and shops with thousands of products",
    tier: "premium",
    usesLayoutVariants: false,
    options: [
      { key: "denseGrid", type: "boolean", label: "Five products per row on large screens", default: true },
      { key: "serviceStrip", type: "boolean", label: "Delivery and pickup strip above the footer", default: true },
      {
        key: "searchBar",
        type: "select",
        label: "Search bar colour",
        default: "accent",
        choices: [
          { value: "accent", label: "Primary action colour" },
          { value: "ink", label: "Text colour" },
        ],
      },
    ],
  },
  studio: {
    id: "studio",
    label: "Studio",
    blurb: "Minimal and modern: one slim header, big product photos and nothing in the way.",
    bestFor: "Small brands, paint, gifts, curated ranges",
    tier: "standard",
    usesLayoutVariants: false,
    options: [
      {
        key: "cardStyle",
        type: "select",
        label: "Product cards",
        default: "tinted",
        choices: [
          { value: "tinted", label: "Photo on a soft tint" },
          { value: "plain", label: "Photo on the page" },
        ],
      },
      { key: "centeredNav", type: "boolean", label: "Menu links in the middle of the header", default: true },
    ],
  },
  rail: {
    id: "rail",
    label: "Rail",
    blurb: "A fashion floor: a clothing rail you can handle, a shoe wall and big portrait photos.",
    bestFor: "Clothing, footwear and accessories",
    tier: "premium",
    usesLayoutVariants: false,
    options: [
      {
        key: "hanger",
        type: "select",
        label: "Hangers on the clothing rail",
        default: "wood",
        choices: [
          { value: "wood", label: "Wood" },
          { value: "matte", label: "Matte black" },
        ],
      },
      {
        key: "autoplay",
        type: "boolean",
        label: "Turn rail pieces to the front by themselves",
        hint: "Stops as soon as a visitor touches the rail. Never moves for visitors who ask for less motion.",
        default: true,
      },
      {
        key: "imageRatio",
        type: "select",
        label: "Product photo shape",
        default: "portrait",
        choices: [
          { value: "portrait", label: "Portrait (4:5)" },
          { value: "tall", label: "Tall (3:4)" },
        ],
      },
      { key: "uppercaseNav", type: "boolean", label: "Capitalised menu links", default: true },
      {
        key: "footwearCategories",
        type: "categories",
        label: "Footwear categories",
        hint: "Products in these categories, and in any category under them, get the shoe page: colours and sizes beside a large photo of the pair. Leave empty to keep the standard product page.",
        default: [],
        max: 20,
      },
      {
        key: "sneakerQuickView",
        type: "boolean",
        label: "Open shoes from the shoe wall in a quick view",
        hint: "A shopper picks a colour and size and adds to cart without leaving the page.",
        default: true,
      },
    ],
  },
};

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === "string" && (THEME_IDS as readonly string[]).includes(value);
}

/**
 * A theme's options with every default filled in. Unknown keys and values of
 * the wrong type are dropped: a row written by a newer or older build still
 * renders, with defaults where it disagrees.
 */
export function resolveThemeOptions(id: ThemeId, stored: Partial<Record<ThemeId, ThemeOptions>> | undefined): ThemeOptions {
  const saved = stored?.[id] ?? {};
  const out: ThemeOptions = {};
  for (const field of THEMES[id].options) {
    const value = saved[field.key];
    if (field.type === "boolean") out[field.key] = typeof value === "boolean" ? value : field.default;
    else if (field.type === "categories")
      out[field.key] = Array.isArray(value) ? [...new Set(value.filter((v): v is string => typeof v === "string" && v.length > 0))].slice(0, field.max) : [...field.default];
    else out[field.key] = typeof value === "string" && field.choices.some((c) => c.value === value) ? value : field.default;
  }
  return out;
}

// ── preview and the visual editor ────────────────────────────────────────

/**
 * Messages between the admin's visual editor and the storefront it frames.
 * Both sides check the other's origin before acting on one.
 */
export const EDITOR_MESSAGE_SOURCE = "devsfleet-editor";
export const PREVIEW_MESSAGE_SOURCE = "devsfleet-preview";

/** Admin → shop. `theme` repaints colours, font and corners without a reload. */
export type EditorToPreviewMessage =
  | { source: typeof EDITOR_MESSAGE_SOURCE; type: "theme"; theme: unknown }
  | { source: typeof EDITOR_MESSAGE_SOURCE; type: "select"; sectionId: string | null }
  | { source: typeof EDITOR_MESSAGE_SOURCE; type: "refresh" }
  | { source: typeof EDITOR_MESSAGE_SOURCE; type: "navigate"; path: string };

/** Shop → admin. */
export type PreviewToEditorMessage =
  | { source: typeof PREVIEW_MESSAGE_SOURCE; type: "ready"; path: string }
  | { source: typeof PREVIEW_MESSAGE_SOURCE; type: "section-click"; sectionId: string };

/** Versions of the published look kept per store; older ones are pruned on publish. */
export const MAX_SETTINGS_VERSIONS = 30;
