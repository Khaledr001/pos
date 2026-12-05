/**
 * Response shapes of the platform's storefront API (JSON, so dates are ISO
 * strings). contract/contract.check.ts type-checks the API's storefront
 * services against these, so a change on either side fails the build.
 */

import type { HomeSection, ImageBackground, ProductRating, PageLayout, PageSection, PublicForm, SiteFeatures, SiteSettings, StorefrontNavigation, StorefrontRegion, StorefrontTheme } from '@devsfleet/shared-types';

export type { ProductRating, PublicReview, PublicReviewPage, OwnReview, ReviewFit, ReviewSort, ReviewStatus, ImageBackground, PageSection, PageLayout, PublicForm, FormField, FormSubmission, SiteFeatures, SiteSettings, SiteMode, HomeSection, HomeSectionType, NavLink, FooterColumn, StorefrontNavigation, StorefrontRegion, StorefrontTheme, RegionZone } from '@devsfleet/shared-types';

// ── shared ──

export interface Money {
  /** Decimal string, e.g. "12.50" — the authority. */
  amount: string;
  /** The same figure in whole fils, for comparing and sorting on a page. */
  fils: number;
  formatted: string;
}

/** A delivery zone code from the shop's region (`StoreInfo.region.zones`). */
export type Emirate = string;

export type StockLabel = 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK';
export type PriceListType = 'RETAIL' | 'TRADE' | 'PROMO';
export type OrderStatus =
  | 'PENDING_PAYMENT'
  | 'PLACED'
  | 'CONFIRMED'
  | 'PACKED'
  | 'SHIPPED'
  | 'READY_FOR_PICKUP'
  | 'DELIVERED'
  | 'COLLECTED'
  | 'CANCELLED'
  | 'REFUNDED';
export type PaymentStatus = 'PENDING' | 'AUTHORIZED' | 'PAID' | 'PARTIALLY_PAID' | 'FAILED' | 'REFUND_PENDING' | 'REFUNDED' | 'PARTIALLY_REFUNDED';
export type PaymentMethod = 'CARD' | 'APPLE_PAY' | 'GOOGLE_PAY' | 'BKASH' | 'SSLCOMMERZ' | 'COD' | 'TABBY' | 'TAMARA';
export type DeliveryMethod = 'COURIER' | 'PICKUP';
export type CustomerType = 'RETAIL' | 'TRADE';
export type TradeStatus = 'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED';
export type StaffRole = 'OWNER' | 'MANAGER' | 'ORDER_STAFF' | 'CONTENT_EDITOR';
export type CouponType = 'PERCENT' | 'FIXED' | 'FREE_SHIPPING';
export type ProductLinkKind = 'RELATED' | 'ALTERNATIVE' | 'BOUGHT_TOGETHER';

export interface Paged<T> {
  total: number;
  page: number;
  pageSize?: number;
  items: T[];
}

/** Error envelope returned for every non-2xx response. */
export interface ApiErrorBody {
  code: string;
  message: string;
  details?: unknown;
  path?: string;
}

// ── catalog ──

export interface CategoryNode {
  id: string;
  slug: string;
  name: string;
  imageUrl: string | null;
  /** Published products in this category and everything under it. */
  productCount: number;
  children: CategoryNode[];
}

export interface Crumb {
  slug: string;
  name: string;
}

export interface CategoryDetail {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  seoTitle: string | null;
  seoDescription: string | null;
  breadcrumbs: Crumb[];
  children: { slug: string; name: string; imageUrl: string | null }[];
}

export interface BrandSummary {
  slug: string;
  name: string;
  logoUrl: string | null;
  featured: boolean;
}

export interface BrandDetail {
  slug: string;
  name: string;
  logoUrl: string | null;
  description: string | null;
}

export interface ProductCard {
  id: string;
  slug: string;
  name: string;
  brand: { slug: string; name: string } | null;
  image: { url: string; alt: string } | null;
  fromPrice: Money | null;
  baseUom: string;
  variantCount: number;
  inStock: boolean;
  pickupOnly: boolean;
  /** Approved reviews; absent when there are none or the site doesn't show reviews. */
  rating?: { average: string; count: number };
}

export interface Facets {
  brands: { slug: string; name: string; count: number }[];
  attributes: { code: string; name: string; unit: string | null; values: { value: string; count: number }[] }[];
  price: { min: number | null; max: number | null } | null;
}

export interface ProductList {
  items: ProductCard[];
  total: number;
  page: number;
  pageSize: number;
  facets: Facets;
}

export interface PriceView {
  unit: Money;
  unitNet: Money;
  retailUnit: Money;
  discounted: boolean;
  priceListType: PriceListType;
  tiers: { minQty: number; unit: Money; unitNet: Money }[];
}

export interface VariantUnit {
  uom: string;
  unitId: string;
  factor: number;
  /** Null when the site hides prices (catalogue mode with prices off). */
  price: PriceView | null;
}

export interface ProductVariant {
  id: string;
  sku: string;
  name: string;
  options: Record<string, string>;
  baseUom: string;
  weightGrams: number;
  attributes: { code: string; name: string; value: string; unit: string | null }[];
  units: VariantUnit[];
  availability: {
    label: StockLabel;
    /** Absent when a catalogue site hides stock levels (`site.showStock` off): only the label is sent. */
    available?: number;
    branches?: { code: string; name: string; label: StockLabel }[];
  };
}

export interface ProductImage {
  url: string;
  alt: string;
  /** The variant (usually a colour) this photo shows; null when it shows the product in general. */
  variantId: string | null;
  /** What surrounds the product, so a page can blend it or frame it. Null until detected. */
  background: ImageBackground | null;
}

export interface ProductDetail {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  specs: { label: string; value: string }[];
  seoTitle: string | null;
  seoDescription: string | null;
  pickupOnly: boolean;
  /** The VAT rate the product is sold at, e.g. "5". */
  taxPercent: string;
  vatClass: 'STANDARD_5' | 'ZERO' | 'EXEMPT';
  brand: { slug: string; name: string; logoUrl: string | null } | null;
  category: { slug: string; name: string } | null;
  breadcrumbs: Crumb[];
  images: ProductImage[];
  documents: { title: string; url: string; kind: string }[];
  /** Approved reviews summed up. Null with none, or when the site doesn't show reviews. */
  rating: ProductRating | null;
  optionAxes: { code: string; values: string[] }[];
  variants: ProductVariant[];
  related: ProductCard[];
  alternatives: ProductCard[];
  boughtTogether: ProductCard[];
}

/** GET /catalog/prices: sku → units with the viewer's price. */
export type PriceMap = Record<string, { uom: string; price: PriceView }[]>;

export interface Suggestions {
  products: ProductCard[];
  categories: Crumb[];
  brands: Crumb[];
}

// ── cart & checkout ──

export type CartIssueCode = 'PRICE_CHANGED' | 'OUT_OF_STOCK' | 'UNAVAILABLE' | 'PICKUP_ONLY_ITEMS';

export interface CartIssue {
  code: CartIssueCode;
  sku?: string;
  message: string;
}

export interface CartItem {
  id: string;
  variantId: string;
  sku: string;
  productSlug: string;
  productName: string;
  variantName: string;
  imageUrl: string | null;
  uom: string;
  quantity: number;
  pickupOnly: boolean;
  weightGrams: number;
  available: boolean;
  unitPrice: Money | null;
  retailUnitPrice: Money | null;
  lineTotal: Money | null;
  priceChanged: boolean;
  nextTier: { minQty: number; unitPrice: Money } | null;
}

export interface CartView {
  id: string;
  items: CartItem[];
  itemCount: number;
  couponCode: string | null;
  couponError: string | null;
  freeShipping: boolean;
  totals: { subtotalNet: Money; discountNet: Money; vat: Money; total: Money };
  issues: CartIssue[];
}

export interface PickupSlot {
  start: string;
  end: string;
  label: string;
}

export interface PickupBranch {
  id: string;
  code: string;
  name: string;
  emirate: Emirate;
  address: string;
  phone: string | null;
  slots: PickupSlot[];
}

export interface PaymentMethodOption {
  method: PaymentMethod;
  label: string;
  available: boolean;
  reason?: string;
  /** Cash on delivery that asks for the delivery charge upfront: the amount paid now. */
  payNow?: Money;
  /** How `payNow` is paid: "bKash" or "online". */
  payNowVia?: string;
}

/** Where a shopper's return from bKash landed (`POST /payments/return/:order`). */
export interface PaymentReturnResult {
  state: 'paid' | 'pending' | 'failed' | 'expired';
  trackingToken: string;
  message?: string;
}

export interface CheckoutQuote {
  deliveryMethod: DeliveryMethod;
  itemCount: number;
  weightKg: number;
  courier: {
    available: boolean;
    reason?: 'NO_ADDRESS' | 'EMIRATE_NOT_SERVED' | 'PICKUP_ONLY_ITEMS' | 'OVERWEIGHT' | 'NOT_OFFERED';
    feeNetFils: number;
    etaDays: number;
    freeOverFils: number | null;
    fee: Money;
  };
  pickupBranches: PickupBranch[];
  couponCode: string | null;
  couponError: string | null;
  totals: { subtotalNet: Money; discountNet: Money; shippingNet: Money; vat: Money; total: Money };
  paymentMethods: PaymentMethodOption[];
  issues: CartIssue[];
  canPlace: boolean;
}

export interface PlaceOrderResult {
  orderId: string;
  orderNumber: string;
  trackingToken: string;
  total: Money;
  next: { type: 'confirmation' } | { type: 'redirect'; url: string };
}

export interface AddressInput {
  label?: string;
  fullName: string;
  phone: string;
  emirate: Emirate;
  area: string;
  street: string;
  building?: string;
  landmark?: string;
  lat?: number;
  lng?: number;
}

export interface PlaceOrderInput {
  /** Minted once per checkout attempt; a retry with the same key returns the same order. */
  idempotencyKey?: string;
  deliveryMethod: DeliveryMethod;
  contact: { fullName: string; email: string; phone: string };
  address?: AddressInput;
  addressId?: string;
  saveAddress?: boolean;
  pickupBranchId?: string;
  pickupSlotStart?: string;
  paymentMethod: PaymentMethod;
  companyName?: string;
  trn?: string;
  notes?: string;
  expectedTotalFils?: number;
  /** The shopper ticked "send order updates on WhatsApp". Without it no WhatsApp message is sent for the order. */
  whatsappUpdates?: boolean;
}

// ── orders ──

export interface OrderLineView {
  id: string;
  variantId: string | null;
  sku: string;
  name: string;
  uom: string;
  quantity: number;
  unitPrice: Money;
  unitNet: Money;
  lineTotal: Money;
  productSlug: string | null;
  imageUrl: string | null;
}

export interface OrderView {
  id: string;
  orderNumber: string;
  trackingToken: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  paymentMethod: PaymentMethod;
  /** Paid online so far: the whole order, or a bKash delivery-charge advance. */
  amountPaid?: Money;
  /** Still to pay on delivery or at pickup. */
  amountDue?: Money;
  deliveryMethod: DeliveryMethod;
  placedAt: string | null;
  createdAt: string;
  contact: { fullName: string; email: string; phone: string };
  companyName: string | null;
  trn: string | null;
  shippingAddress: Record<string, string> | null;
  pickup: {
    branch: { name: string; address: string; phone: string | null };
    slotStart: string | null;
    slotEnd: string | null;
  } | null;
  lines: OrderLineView[];
  totals: { subtotalNet: Money; discountNet: Money; shippingNet: Money; vat: Money; total: Money };
  couponCode: string | null;
  notes: string | null;
  shipments: {
    courier: string;
    trackingNumber: string | null;
    trackingUrl: string | null;
    /** The shared courier status (booked, picked_up, out_for_delivery…). */
    status: string;
    /** That status in words, for display. Absent from APIs that predate courier integrations. */
    statusLabel?: string;
    statusAt?: string;
    createdAt: string;
  }[];
  timeline: { status: OrderStatus; note: string | null; at: string }[];
  invoice: { number: string; issuedAt: string } | null;
}

export interface OrderSummary {
  id: string;
  orderNumber: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  deliveryMethod: DeliveryMethod;
  placedAt: string | null;
  itemCount: number;
  total: Money;
}

// ── account ──

export interface Customer {
  id: string;
  email: string;
  phone: string | null;
  firstName: string;
  lastName: string;
  companyName: string | null;
  trn: string | null;
  type: CustomerType;
  tradeStatus: TradeStatus;
}

export interface Address {
  id: string;
  customerId: string;
  label: string | null;
  fullName: string;
  phone: string;
  emirate: Emirate;
  area: string;
  street: string;
  building: string | null;
  landmark: string | null;
  lat: number | null;
  lng: number | null;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectListSummary {
  id: string;
  name: string;
  isWishlist: boolean;
  itemCount: number;
  updatedAt: string;
}

export interface ProjectListDetail {
  id: string;
  name: string;
  isWishlist: boolean;
  /** Every available item at today's price, totalled by the server. */
  total: Money;
  items: {
    id: string;
    variantId: string;
    sku: string;
    productSlug: string;
    productName: string;
    variantName: string;
    imageUrl: string | null;
    uom: string;
    quantity: number;
    available: boolean;
    unitPrice: Money | null;
    lineTotal: Money | null;
  }[];
}

export interface AddedToCart {
  added: string[];
  skipped: string[];
}

// ── content ──

export interface Banner {
  id: string;
  title: string;
  subtitle: string | null;
  imageUrl: string | null;
  linkUrl: string | null;
  ctaLabel: string | null;
}

export interface HomeData {
  hero: Banner[];
  strip: Banner[];
  categories: { slug: string; name: string; imageUrl: string | null; productCount: number; children: Crumb[] }[];
  featuredBrands: BrandSummary[];
  bestSellers: ProductCard[];
  newArrivals: ProductCard[];
  /** Enabled sections only, in the order the shop wants them. */
  sections: HomeSection[];
  /** Products picked in fashion sections (clothing rail, shoe wall), by product id. Unpublished ones are absent. */
  sectionProducts: Record<string, ProductCard>;
}

export interface Page {
  id: string;
  slug: string;
  title: string;
  body: string;
  kind: string;
  excerpt: string | null;
  coverImageUrl: string | null;
  published: boolean;
  publishedAt: string | null;
  seoTitle: string | null;
  seoDescription: string | null;
  createdAt: string;
  updatedAt: string;
  /** Enabled sections in order; null = a plain text page rendered from `body`. */
  sections: PageSection[] | null;
  /** Products picked in fashion sections on this page, by product id. */
  sectionProducts: Record<string, ProductCard>;
  layout: PageLayout;
}

export interface PageListItem {
  slug: string;
  title: string;
  updatedAt: string;
}

export interface FormSubmitResult {
  ok: true;
  message: string;
}

export interface BlogList {
  total: number;
  page: number;
  items: { slug: string; title: string; excerpt: string | null; coverImageUrl: string | null; publishedAt: string | null }[];
}

export interface Branch {
  id: string;
  code: string;
  name: string;
  emirate: Emirate;
  address: string;
  phone: string | null;
  lat: number | null;
  lng: number | null;
  openingHours: unknown;
  pickupEnabled: boolean;
}

export interface StoreInfo {
  name: string;
  tagline: string | null;
  /** The tenant's own logo, when it has uploaded one. */
  logoUrl: string | null;
  legalName: string;
  trn: string;
  address: string;
  phone: string;
  email: string;
  whatsapp: string;
  currency: string;
  cod: { enabled: boolean; max: string; maxFils: number };
  theme: StorefrontTheme;
  navigation: StorefrontNavigation;
  region: StorefrontRegion;
  /** Timezone of the shop, e.g. "Asia/Dubai". */
  timezone: string;
  /** Shop, catalogue or showcase, and the enquiry options for catalogue mode. */
  site: SiteSettings;
  /** What the site can do, derived from `site`. Navigation follows it; the API enforces it. */
  features: SiteFeatures;
  /**
   * Present when this response was rendered for a verified preview: `theme`,
   * `navigation` and the home sections are the store's unpublished draft.
   */
  preview?: { expiresAt: string } | null;
}

// ── back-in-stock alerts ──

export interface StockAlertInput {
  variantId: string;
  email: string;
  /** UAE number, optional. */
  phone?: string;
  /** Honeypot: a real form leaves it empty. */
  website?: string;
}

// ── quotes ──

export type QuoteStatus = 'REQUESTED' | 'QUOTED' | 'ACCEPTED' | 'DECLINED' | 'EXPIRED' | 'CONVERTED';

export interface QuoteLine {
  id: string;
  variantId: string;
  sku: string;
  name: string;
  variantName: string | null;
  uom: string;
  quantity: number;
  /** VAT-inclusive. A list-price estimate until `priced`, staff's price after. */
  unitPrice: Money;
  lineTotal: Money;
  priced: boolean;
}

export interface QuoteSummary {
  id: string;
  number: string;
  status: QuoteStatus;
  /** True while staff have not priced it: every figure is a list-price estimate. */
  estimate: boolean;
  requestedAt: string;
  validUntil: string | null;
  itemCount: number;
  total: Money;
}

export interface QuoteView {
  id: string;
  number: string;
  status: QuoteStatus;
  estimate: boolean;
  requestedAt: string;
  quotedAt: string | null;
  validUntil: string | null;
  respondedAt: string | null;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  companyName: string | null;
  notes: string | null;
  itemCount: number;
  lines: QuoteLine[];
  totals: { subtotalNet: Money; discountNet: Money; vat: Money; total: Money };
}

export interface CreateQuoteInput {
  /** Minted once per submission and resent on retry. */
  clientId: string;
  contact: { fullName: string; email: string; phone: string };
  companyName?: string;
  notes?: string;
  /** Omit to quote the current cart. Prices are never sent. */
  lines?: { variantId: string; uom?: string; quantity: number }[];
}
