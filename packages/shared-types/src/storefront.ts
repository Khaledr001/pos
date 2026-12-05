/**
 * The online store: a sales channel on the platform, not a second system.
 *
 * Products, prices, stock, customers and orders are the POS's own rows. What
 * lives here is only what a shop window needs on top of them — the domain it
 * answers on, delivery rules, which products are listed, and the shopper's
 * side of an order (contact, address, payment, delivery status).
 */

import {
  DEFAULT_HEADLESS,
  DEFAULT_HOME_SECTIONS,
  DEFAULT_NAVIGATION,
  DEFAULT_REGION,
  DEFAULT_THEME,
  resolveNavigation,
  resolveRegion,
  resolveTheme,
  type HeadlessSettings,
  type HomeSection,
  type PageLayout,
  type PageSection,
  type StorefrontNavigation,
  type StorefrontRegion,
  type StorefrontTheme,
} from "./storefront-appearance.js";
import { DEFAULT_SITE, resolveSite, type SiteSettings } from "./storefront-site.js";
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  resolveNotificationSettings,
  type StorefrontNotificationSettings,
} from "./storefront-notifications.js";

// `const T` keeps the literals, so a status is "placed" | "shipped" | …, not string.
const asConst = <const T extends readonly string[]>(values: T) => values;

export const EMIRATES = asConst([
  "ABU_DHABI",
  "DUBAI",
  "SHARJAH",
  "AJMAN",
  "UMM_AL_QUWAIN",
  "RAS_AL_KHAIMAH",
  "FUJAIRAH",
]);
/**
 * A delivery zone code. The name is historical: the shop launched in the UAE,
 * where zones are emirates. It is now any code from the tenant's region
 * (`StorefrontRegion.zones`); the UAE codes above are just one preset.
 */
export type Emirate = string;

export const PRODUCT_LINK_KINDS = asConst(["related", "alternative", "bought_together"]);
export type ProductLinkKind = (typeof PRODUCT_LINK_KINDS)[number];

export const STOREFRONT_PAGE_KINDS = asConst(["page", "blog"]);
export type StorefrontPageKind = (typeof STOREFRONT_PAGE_KINDS)[number];

export const BANNER_PLACEMENTS = asConst(["home_hero", "home_strip"]);
export type BannerPlacement = (typeof BANNER_PLACEMENTS)[number];

export const CART_STATUSES = asConst(["active", "converted", "abandoned"]);
export type CartStatus = (typeof CART_STATUSES)[number];

export const COUPON_TYPES = asConst(["percent", "fixed", "free_shipping"]);
export type CouponType = (typeof COUPON_TYPES)[number];

export const TRADE_STATUSES = asConst(["none", "pending", "approved", "rejected"]);
export type TradeStatus = (typeof TRADE_STATUSES)[number];

export const DELIVERY_METHODS = asConst(["courier", "pickup"]);
export type DeliveryMethod = (typeof DELIVERY_METHODS)[number];

export const WEB_PAYMENT_METHODS = asConst(["card", "apple_pay", "google_pay", "bkash", "sslcommerz", "cod"]);
export type WebPaymentMethod = (typeof WEB_PAYMENT_METHODS)[number];

export const WEB_PAYMENT_STATUSES = asConst([
  "pending",
  "authorized",
  "paid",
  /** An order whose advance (the delivery charge, by bKash) is paid; the rest is cash on delivery. */
  "partially_paid",
  "failed",
  /** The gateway accepted the refund and is still processing it (SSLCommerz). */
  "refund_pending",
  "refunded",
  "partially_refunded",
]);
export type WebPaymentStatus = (typeof WEB_PAYMENT_STATUSES)[number];

export const COD_ADVANCES = asConst(["off", "delivery"]);
export type CodAdvance = (typeof COD_ADVANCES)[number];
/** The gateways that can take a cash-on-delivery order's delivery charge upfront. */
export const COD_ADVANCE_GATEWAYS = asConst(["bkash", "sslcommerz"]);
export type CodAdvanceGateway = (typeof COD_ADVANCE_GATEWAYS)[number];

/** Online gateways a shop connects its own merchant account for. */
export const PAYMENT_GATEWAYS = asConst(["stripe", "bkash", "sslcommerz"]);
export type PaymentGateway = (typeof PAYMENT_GATEWAYS)[number];

/**
 * What the shopper sees on the tracking page.
 *
 * Finer-grained than `orders.status`, which only knows whether stock is held
 * and whether the goods have left. The mapping is one-way and lives in
 * apps/api/src/modules/storefront/orders: `confirmed`/`packed` are both a
 * `processing` POS order, `ready_for_pickup` is `ready`, and the two terminal
 * hand-overs are the moment the POS order is fulfilled into a sale.
 */
export const WEB_ORDER_STATUSES = asConst([
  "pending_payment",
  "placed",
  "confirmed",
  "packed",
  "shipped",
  "ready_for_pickup",
  "delivered",
  "collected",
  "cancelled",
  "refunded",
]);
export type WebOrderStatus = (typeof WEB_ORDER_STATUSES)[number];

/**
 * A shopper's "tell me when it is back" request. `notified` means the alert
 * fired (the product came back in stock); whether a message actually left is
 * `delivered_at` on the row, which stays null until a transport sends one.
 */
export const STOCK_ALERT_STATUSES = asConst(["pending", "notified", "cancelled"]);
export type StockAlertStatus = (typeof STOCK_ALERT_STATUSES)[number];

/** A review is shown to shoppers only once staff approve it. */
export const REVIEW_STATUSES = asConst(["pending", "approved", "rejected"]);
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

/** How a sized product fitted, from the reviewer. */
export const REVIEW_FITS = asConst(["small", "true", "large"]);
export type ReviewFit = (typeof REVIEW_FITS)[number];

export const REVIEW_SORTS = asConst(["recent", "highest", "lowest"]);
export type ReviewSort = (typeof REVIEW_SORTS)[number];

/** Approved reviews only, summed up. `distribution` is five counts, one-star first. */
export interface ProductRating {
  /** Two decimals, as a string: "4.25". */
  average: string;
  count: number;
  distribution: number[];
  /** Only when someone answered the fit question. */
  fit: Record<ReviewFit, number> | null;
}

/** One approved review, as a shopper sees it. */
export interface PublicReview {
  id: string;
  authorName: string;
  rating: number;
  title: string | null;
  body: string;
  fit: ReviewFit | null;
  /** The size or colour reviewed, e.g. "UK 9 / Black". */
  variantLabel: string | null;
  verifiedPurchase: boolean;
  staffReply: string | null;
  createdAt: string;
}

export interface PublicReviewPage {
  total: number;
  page: number;
  pageSize: number;
  items: PublicReview[];
}

/** The signed-in shopper's own review of a product, whatever its status. */
export interface OwnReview {
  id: string;
  rating: number;
  title: string | null;
  body: string;
  fit: ReviewFit | null;
  variantId: string | null;
  status: ReviewStatus;
  updatedAt: string;
}

/** A review in the staff moderation queue. */
export interface AdminReviewRow extends PublicReview {
  status: ReviewStatus;
  product: { id: string; name: string; slug: string | null; imageUrl: string | null };
  /** Null once the shopper's account is deleted. */
  accountEmail: string | null;
  moderatedAt: string | null;
  updatedAt: string;
}

export interface AdminReviewPage {
  total: number;
  page: number;
  items: AdminReviewRow[];
  counts: Record<ReviewStatus, number>;
}

/**
 * What surrounds the product in a photo, so a page can blend it into its own
 * backdrop or frame it: a transparent cut-out, a plain white background, or
 * a photo with a scene.
 */
export const IMAGE_BACKGROUNDS = asConst(["cutout", "white", "photo"]);
export type ImageBackground = (typeof IMAGE_BACKGROUNDS)[number];

/**
 * A trade buyer's request for a price. `requested` carries list prices as an
 * estimate; staff move it to `quoted` with their own prices and a validity
 * date, and only from `quoted` can the shopper accept or decline.
 */
export const WEB_QUOTE_STATUSES = asConst([
  "requested",
  "quoted",
  "accepted",
  "declined",
  "expired",
  "converted",
]);
export type WebQuoteStatus = (typeof WEB_QUOTE_STATUSES)[number];

/** Courier pricing for one emirate. Amounts are decimal strings, VAT-exclusive. */
export interface ShippingRate {
  emirate: Emirate;
  /** Fee for an order up to `baseWeightKg`. */
  baseFee: string;
  baseWeightKg: number;
  /** Added per kg (or part of one) above `baseWeightKg`. */
  perKgFee: string;
  /** Delivery is free once the net subtotal reaches this. null = never free. */
  freeOver: string | null;
  /** The courier refuses parcels above this. */
  maxWeightKg: number;
  etaDays: number;
  active: boolean;
}

/** How one branch appears on the website. Branches not listed are not shown. */
export interface StorefrontBranch {
  branchId: string;
  emirate: Emirate;
  lat: number | null;
  lng: number | null;
  /** { mon: "08:00-20:00", ... } — free-form, shown as written. */
  openingHours: Record<string, string> | null;
  pickupEnabled: boolean;
}

/**
 * Shape of `storefronts.settings` (JSONB). Read through
 * `resolveStorefrontSettings()` so an older row still yields every field.
 */
export interface StorefrontSettings {
  /** Shown in the header and on emails. Falls back to the tenant's name. */
  displayName?: string;
  /** The line under the name in the header, e.g. "Building Materials". */
  tagline?: string;
  /**
   * The shop's public origin, e.g. "https://shop.al-lahiq.ae". Where a payment
   * gateway sends the shopper back to. Defaults to https:// plus the host the
   * request arrived on; set it when that is wrong (local development, a port).
   */
  siteUrl?: string;
  whatsapp?: string;

  /**
   * Where the storefront's `/api/revalidate` lives, so a price or stock change
   * refreshes cached pages within seconds instead of waiting out the TTL.
   * The secret is NOT stored here — see STOREFRONT_REVALIDATE_SECRET.
   */
  revalidateUrl?: string;

  checkout: {
    cod: {
      enabled: boolean;
      /** VAT-inclusive cap. */
      maxTotal: string;
      /**
       * `"delivery"` asks a cash-on-delivery shopper to pay the delivery
       * charge upfront online (through `advanceVia`), which keeps fake orders
       * away; the courier then collects only the rest.
       */
      advance: CodAdvance;
      advanceVia: CodAdvanceGateway;
    };
    card: { enabled: boolean };
    /** bKash (Bangladesh), direct. */
    bkash: { enabled: boolean };
    /** SSLCommerz (Bangladesh): cards, mobile banking and net banking on its own page. */
    sslcommerz: { enabled: boolean };
    /** Units held back from what the POS shows, so a counter sale cannot oversell online. */
    stockSafetyBuffer: number;
    /** The branch whose stock a courier order ships from. */
    fulfilmentBranchId: string | null;
    /**
     * A non-stock-tracked variant used as the delivery line on an order, so
     * the fee is taxed and invoiced by the same `calculateDocument` call as
     * the goods. Without one, courier delivery is unavailable.
     */
    deliveryVariantId: string | null;
  };

  shipping: { rates: ShippingRate[] };

  pickup: {
    /** Slot length in minutes. */
    slotMinutes: number;
    /** Earliest slot is at least this far from now. */
    leadTimeHours: number;
    /** How many days of slots to offer. */
    daysAhead: number;
    /** Daily window in the tenant's timezone, "HH:MM". */
    opensAt: string;
    closesAt: string;
  };

  branches: StorefrontBranch[];

  search: {
    /** Each group is a set of interchangeable words: ["tap", "faucet", "mixer"]. */
    synonyms: string[][];
  };

  /** Colours, fonts, layout variants, announcement bar, social links. */
  theme: StorefrontTheme;
  /** The home page, as an ordered list. */
  homeSections: HomeSection[];
  navigation: StorefrontNavigation;
  /** Country, language formatting and delivery zones. Currency comes from the tenant. */
  region: StorefrontRegion;
  headless: HeadlessSettings;
  /** Which shopper messages go out, on which channel, with which WhatsApp template. */
  notifications: StorefrontNotificationSettings;
  /** Shop, catalogue or showcase; which parts of the platform this site uses. */
  site: SiteSettings;
}

/**
 * The blocks a draft covers: how the shop looks, not how it operates. Site
 * mode, region, payments, domains and notifications are switches that take
 * effect at once and never go through a draft.
 */
export const DRAFT_SETTINGS_KEYS = ["theme", "homeSections", "navigation"] as const;

/**
 * A custom page's design in a draft: the sections it is built from and its
 * frame. Its title, address, SEO and whether it is published are page
 * details, edited in Pages & banners and saved at once.
 */
export interface PageDraft {
  sections: PageSection[];
  layout: PageLayout;
}

/**
 * Everything a draft holds: the look's settings blocks, plus the custom pages
 * edited since the last publish, keyed by page id. A page not in `pages` is
 * shown as it is live. Pages live in their own table, not in the settings
 * document, so publishing writes them back there.
 */
export type StorefrontDraftSettings = Pick<StorefrontSettings, (typeof DRAFT_SETTINGS_KEYS)[number]> & {
  pages?: Record<string, PageDraft>;
};

/** The draft-covered blocks of a settings document, resolved. Pages are not in it: they have their own rows. */
export function draftBlocks(settings: StorefrontSettings): StorefrontDraftSettings {
  return { theme: settings.theme, homeSections: settings.homeSections, navigation: settings.navigation };
}

/** A stored draft or version, resolved over the defaults like live settings are. */
export function resolveDraftSettings(stored: unknown): StorefrontDraftSettings {
  const pages = resolvePageDrafts((stored as { pages?: unknown } | null | undefined)?.pages);
  return { ...draftBlocks(resolveStorefrontSettings(stored)), ...(Object.keys(pages).length ? { pages } : {}) };
}

/** Stored page drafts, keeping only well-formed entries: a row written by another build must not break the editor. */
export function resolvePageDrafts(stored: unknown): Record<string, PageDraft> {
  if (!stored || typeof stored !== "object") return {};
  const out: Record<string, PageDraft> = {};
  for (const [id, value] of Object.entries(stored as Record<string, unknown>)) {
    const v = value as Partial<PageDraft> | null;
    if (!v || !Array.isArray(v.sections)) continue;
    out[id] = { sections: v.sections, layout: v.layout === "standard" ? "standard" : "full" };
  }
  return out;
}

export const DEFAULT_SHIPPING_RATES: ShippingRate[] = [
  { emirate: "DUBAI", baseFee: "20.00", baseWeightKg: 5, perKgFee: "2.00", freeOver: "300.00", maxWeightKg: 30, etaDays: 1, active: true },
  { emirate: "SHARJAH", baseFee: "20.00", baseWeightKg: 5, perKgFee: "2.00", freeOver: "300.00", maxWeightKg: 30, etaDays: 1, active: true },
  { emirate: "AJMAN", baseFee: "25.00", baseWeightKg: 5, perKgFee: "2.00", freeOver: "350.00", maxWeightKg: 30, etaDays: 2, active: true },
  { emirate: "ABU_DHABI", baseFee: "30.00", baseWeightKg: 5, perKgFee: "2.50", freeOver: "400.00", maxWeightKg: 30, etaDays: 2, active: true },
  { emirate: "UMM_AL_QUWAIN", baseFee: "30.00", baseWeightKg: 5, perKgFee: "2.50", freeOver: "400.00", maxWeightKg: 30, etaDays: 2, active: true },
  { emirate: "RAS_AL_KHAIMAH", baseFee: "35.00", baseWeightKg: 5, perKgFee: "3.00", freeOver: "450.00", maxWeightKg: 30, etaDays: 3, active: true },
  { emirate: "FUJAIRAH", baseFee: "35.00", baseWeightKg: 5, perKgFee: "3.00", freeOver: "450.00", maxWeightKg: 30, etaDays: 3, active: true },
];

export const DEFAULT_STOREFRONT_SETTINGS: StorefrontSettings = {
  checkout: {
    cod: { enabled: true, maxTotal: "2000.00", advance: "off", advanceVia: "bkash" },
    card: { enabled: false },
    bkash: { enabled: false },
    sslcommerz: { enabled: false },
    stockSafetyBuffer: 0,
    fulfilmentBranchId: null,
    deliveryVariantId: null,
  },
  shipping: { rates: DEFAULT_SHIPPING_RATES },
  pickup: { slotMinutes: 120, leadTimeHours: 2, daysAhead: 5, opensAt: "08:00", closesAt: "20:00" },
  branches: [],
  search: { synonyms: [] },
  theme: DEFAULT_THEME,
  homeSections: DEFAULT_HOME_SECTIONS,
  navigation: DEFAULT_NAVIGATION,
  region: DEFAULT_REGION,
  headless: DEFAULT_HEADLESS,
  notifications: DEFAULT_NOTIFICATION_SETTINGS,
  site: DEFAULT_SITE,
};

function legacyBkashAdvance(checkout: unknown): boolean {
  const c = checkout as { bkash?: { codAdvance?: string }; cod?: { advance?: string } } | undefined;
  return c?.bkash?.codAdvance === "delivery" && c.cod?.advance === undefined;
}

/** Merge stored partial settings over the defaults. One level per section. */
export function resolveStorefrontSettings(stored: unknown): StorefrontSettings {
  const s = (stored ?? {}) as Partial<StorefrontSettings>;
  const d = DEFAULT_STOREFRONT_SETTINGS;
  return {
    ...d,
    ...s,
    checkout: {
      ...d.checkout,
      ...s.checkout,
      cod: {
        ...d.checkout.cod,
        // Saved before the advance moved to the COD block, when it was bKash's own setting.
        ...(legacyBkashAdvance(s.checkout) ? { advance: "delivery" as const, advanceVia: "bkash" as const } : {}),
        ...s.checkout?.cod,
      },
      card: { ...d.checkout.card, ...s.checkout?.card },
      bkash: { enabled: s.checkout?.bkash?.enabled ?? d.checkout.bkash.enabled },
      sslcommerz: { ...d.checkout.sslcommerz, ...s.checkout?.sslcommerz },
    },
    shipping: { ...d.shipping, ...s.shipping },
    pickup: { ...d.pickup, ...s.pickup },
    branches: s.branches ?? d.branches,
    search: { ...d.search, ...s.search },
    theme: resolveTheme(s.theme),
    homeSections: s.homeSections ?? d.homeSections,
    navigation: resolveNavigation(s.navigation),
    region: resolveRegion(s.region),
    headless: { ...d.headless, ...s.headless },
    notifications: resolveNotificationSettings(s.notifications),
    site: resolveSite(s.site),
  };
}
