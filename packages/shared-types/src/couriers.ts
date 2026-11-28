/**
 * Courier integrations: one shared vocabulary for every courier the platform
 * can book, in Bangladesh and the UAE. See the plan in docs/COURIERS.md.
 *
 * Each courier speaks its own status words ("in_review", "Hub Received",
 * "SH005"…). Adapters translate them into SHIPMENT_STATUSES, and everything
 * outside the adapters (order desk, shopper notifications, tracking page,
 * remittance) only ever sees the shared ones.
 */

const asConst = <const T extends readonly string[]>(values: T) => values;

/** `sandbox` is the platform's built-in pretend courier, for trying the flow before a real account exists. */
export const COURIER_CODES = asConst(["sandbox", "steadfast", "pathao", "redx", "paperfly", "aramex", "jeebly", "quiqup", "imile"]);
export type CourierCode = (typeof COURIER_CODES)[number];

/**
 * What a shipment is doing, in the platform's words.
 *
 *  booking          the platform is asking the courier right now
 *  booking_unknown  the request may or may not have reached the courier (a timeout); resolved by asking it
 *  booked           the courier has the parcel on its books, not yet collected
 *  picked_up … out_for_delivery   on its way
 *  on_hold          stopped (customer unreachable, address problem); may resume
 *  delivered / partially_delivered   the courier says it handed over (all / some)
 *  return_in_transit / returned      coming back to the shop
 *  cancelled        withdrawn before pickup
 *  failed           the courier refused the booking; nothing is on its books
 */
export const SHIPMENT_STATUSES = asConst([
  "booking",
  "booking_unknown",
  "booked",
  "picked_up",
  "in_transit",
  "out_for_delivery",
  "on_hold",
  "delivered",
  "partially_delivered",
  "return_in_transit",
  "returned",
  "cancelled",
  "failed",
]);
export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

/** Statuses a shipment never leaves on its own. */
export const TERMINAL_SHIPMENT_STATUSES: readonly ShipmentStatus[] = ["delivered", "partially_delivered", "returned", "cancelled", "failed"];

/** The parcel has left the shop: the order is "shipped" from here on. */
export const DISPATCHED_SHIPMENT_STATUSES: readonly ShipmentStatus[] = ["picked_up", "in_transit", "out_for_delivery", "on_hold", "delivered", "partially_delivered", "return_in_transit", "returned"];

export const SHIPMENT_STATUS_LABELS: Record<ShipmentStatus, string> = {
  booking: "Booking",
  booking_unknown: "Booking (checking)",
  booked: "Booked",
  picked_up: "Picked up",
  in_transit: "In transit",
  out_for_delivery: "Out for delivery",
  on_hold: "On hold",
  delivered: "Delivered",
  partially_delivered: "Partly delivered",
  return_in_transit: "Returning",
  returned: "Returned",
  cancelled: "Cancelled",
  failed: "Booking failed",
};

/** Where a courier status came from. */
export const SHIPMENT_EVENT_SOURCES = asConst(["webhook", "poll", "staff", "system"]);
export type ShipmentEventSource = (typeof SHIPMENT_EVENT_SOURCES)[number];

/** After a courier reports delivery: staff confirm it, which creates the sale. */
export const HANDOVER_STATES = asConst(["none", "awaiting", "done"]);
export type HandoverState = (typeof HANDOVER_STATES)[number];

export type CourierCountry = "BD" | "AE";

/**
 * How a courier wants to be told where the parcel goes:
 *  none            free-text address (Steadfast, Aramex)
 *  city_zone_area  pick from its own city → zone → area lists (Pathao)
 *  area            one area list (RedX)
 *  district_thana  district → thana (Paperfly)
 */
export type CourierLocationScheme = "none" | "city_zone_area" | "area" | "district_thana";

export interface CourierCapabilities {
  /** The courier calls us when a status changes. Without it, the platform polls. */
  webhooks: boolean;
  /** It can price a parcel before booking. */
  quote: boolean;
  /** A booking can be withdrawn through the API before pickup. */
  cancel: boolean;
  /** It produces a printable label (PDF). */
  label: boolean;
  locations: CourierLocationScheme;
  /** It reports the moment it collects the parcel. If not, booking itself counts as dispatch. */
  reportsPickup: boolean;
  /** Smallest COD unit it accepts, in the currency's decimals: 0 = whole units only (taka). */
  codDecimals: 0 | 2;
}

export interface CourierCredentialField {
  key: string;
  label: string;
  /** Write-only; never shown again after saving. */
  secret: boolean;
  hint?: string;
}

export interface CourierDefinition {
  code: CourierCode;
  name: string;
  /** Where it delivers; the settings page shows the couriers of the shop's own country. */
  country: CourierCountry | "any";
  currency: "BDT" | "AED" | "any";
  /** Phase the adapter lands in; a courier whose adapter is not built yet can't be connected. */
  available: boolean;
  credentials: readonly CourierCredentialField[];
  capabilities: CourierCapabilities;
  /** A page where anyone can follow the parcel by its tracking number, if the courier has one. */
  trackingUrl?: (trackingNumber: string) => string;
  /** Where staff find the API keys and set the webhook. */
  setupHint: string;
}

const enc = encodeURIComponent;

export const COURIERS: Record<CourierCode, CourierDefinition> = {
  sandbox: {
    code: "sandbox",
    name: "Test courier",
    country: "any",
    currency: "any",
    available: true,
    credentials: [],
    capabilities: { webhooks: false, quote: true, cancel: true, label: true, locations: "none", reportsPickup: true, codDecimals: 2 },
    setupHint: "A pretend courier built into the platform. Book, move and deliver parcels by hand to try the whole flow; nothing is sent anywhere.",
  },
  steadfast: {
    code: "steadfast",
    name: "Steadfast",
    country: "BD",
    currency: "BDT",
    available: false,
    credentials: [
      { key: "apiKey", label: "API key", secret: false },
      { key: "secretKey", label: "Secret key", secret: true },
    ],
    capabilities: { webhooks: true, quote: false, cancel: false, label: false, locations: "none", reportsPickup: false, codDecimals: 0 },
    trackingUrl: (n) => `https://steadfast.com.bd/t/${enc(n)}`,
    setupHint: "Steadfast merchant panel → API: copy the API key and secret key. Paste the webhook URL and secret shown here into the panel's webhook settings.",
  },
  pathao: {
    code: "pathao",
    name: "Pathao Courier",
    country: "BD",
    currency: "BDT",
    available: false,
    credentials: [
      { key: "clientId", label: "Client ID", secret: false },
      { key: "clientSecret", label: "Client secret", secret: true },
      { key: "username", label: "Merchant email", secret: false },
      { key: "password", label: "Merchant password", secret: true },
    ],
    capabilities: { webhooks: true, quote: true, cancel: false, label: false, locations: "city_zone_area", reportsPickup: true, codDecimals: 0 },
    setupHint: "Pathao merchant panel → Developer API: create credentials. Register a pickup store here after connecting.",
  },
  redx: {
    code: "redx",
    name: "RedX",
    country: "BD",
    currency: "BDT",
    available: false,
    credentials: [{ key: "token", label: "API access token", secret: true }],
    capabilities: { webhooks: true, quote: true, cancel: false, label: false, locations: "area", reportsPickup: true, codDecimals: 0 },
    setupHint: "RedX merchant panel → Developer API: generate an access token.",
  },
  paperfly: {
    code: "paperfly",
    name: "Paperfly",
    country: "BD",
    currency: "BDT",
    available: false,
    credentials: [
      { key: "apiKey", label: "Paperfly key", secret: true },
      { key: "username", label: "Username", secret: false },
      { key: "password", label: "Password", secret: true },
    ],
    capabilities: { webhooks: false, quote: false, cancel: false, label: false, locations: "district_thana", reportsPickup: true, codDecimals: 0 },
    setupHint: "Ask your Paperfly account manager for API access (key, username, password).",
  },
  aramex: {
    code: "aramex",
    name: "Aramex",
    country: "AE",
    currency: "AED",
    available: false,
    credentials: [
      { key: "username", label: "Username (email)", secret: false },
      { key: "password", label: "Password", secret: true },
      { key: "accountNumber", label: "Account number", secret: false },
      { key: "accountPin", label: "Account PIN", secret: true },
      { key: "accountEntity", label: "Account entity", secret: false, hint: "e.g. DXB" },
      { key: "accountCountryCode", label: "Account country code", secret: false, hint: "e.g. AE" },
    ],
    capabilities: { webhooks: false, quote: true, cancel: false, label: true, locations: "none", reportsPickup: true, codDecimals: 2 },
    trackingUrl: (n) => `https://www.aramex.com/ae/en/track/results?ShipmentNumber=${enc(n)}`,
    setupHint: "Your Aramex account manager issues API access: username, password, account number, PIN, entity and country code.",
  },
  jeebly: {
    code: "jeebly",
    name: "Jeebly",
    country: "AE",
    currency: "AED",
    available: false,
    credentials: [{ key: "apiKey", label: "API key", secret: true }],
    capabilities: { webhooks: true, quote: false, cancel: true, label: true, locations: "none", reportsPickup: true, codDecimals: 2 },
    setupHint: "Jeebly merchant portal → Integrations: generate an API key.",
  },
  quiqup: {
    code: "quiqup",
    name: "Quiqup",
    country: "AE",
    currency: "AED",
    available: false,
    credentials: [
      { key: "clientId", label: "Client ID", secret: false },
      { key: "clientSecret", label: "Client secret", secret: true },
    ],
    capabilities: { webhooks: true, quote: true, cancel: true, label: true, locations: "none", reportsPickup: true, codDecimals: 2 },
    setupHint: "Quiqup merchant dashboard → API: create client credentials.",
  },
  imile: {
    code: "imile",
    name: "iMile",
    country: "AE",
    currency: "AED",
    available: false,
    credentials: [
      { key: "customerId", label: "Customer ID", secret: false },
      { key: "secretKey", label: "Secret key", secret: true },
    ],
    capabilities: { webhooks: true, quote: false, cancel: true, label: true, locations: "none", reportsPickup: true, codDecimals: 2 },
    setupHint: "Ask iMile for Open API access (customer ID and secret key).",
  },
};

export function isCourierCode(value: unknown): value is CourierCode {
  return typeof value === "string" && (COURIER_CODES as readonly string[]).includes(value);
}

/** Where a courier picks parcels up from. Kept on the courier account: couriers hold their own copy. */
export interface CourierPickup {
  contactName: string;
  phone: string;
  address: string;
  /** The shop's region zone code (emirate, division). */
  zone: string;
  area?: string;
  city?: string;
  lat?: number | null;
  lng?: number | null;
}

/** A shipment's address and recipient as booked, frozen (rule 5): later edits to the order do not change what the courier was told. */
export interface ShipmentParcel {
  recipientName: string;
  phone: string;
  address: string;
  zone: string;
  area?: string;
  /** Courier location ids chosen at booking, for couriers that need them. */
  location?: { cityId?: string; zoneId?: string; areaId?: string; districtId?: string; thanaId?: string; label?: string };
  items: number;
  /** The goods' value (order total), for couriers that declare or insure it. Decimal string. */
  value?: string;
  description?: string;
  note?: string;
}

/** A courier account as the admin sees it. Never carries a credential. */
export interface CourierAccountView {
  id: string;
  courier: CourierCode;
  label: string;
  mode: "sandbox" | "live";
  branchId: string | null;
  isDefault: boolean;
  isActive: boolean;
  pickup: CourierPickup | null;
  externalStoreId: string | null;
  /** Which credential fields are stored (the values never leave the server). */
  credentialsSet: string[];
  /** Path (after /api/v1) the courier calls with status updates, for couriers with webhooks. */
  webhookPath: string | null;
  hasWebhookSecret: boolean;
  lastTestAt: string | null;
  lastTestOk: boolean | null;
  lastTestMessage: string | null;
}
