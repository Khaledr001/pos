/**
 * Result<T, E> for operations whose failure is an expected business outcome
 * rather than a bug: "credit limit exceeded", "below floor price", "SKU already
 * exists in the import file".
 *
 * Throwing for those is wrong twice over — it costs a stack unwind on a hot
 * path (the importer runs this 5,000 times), and it lets a caller forget the
 * case entirely. A Result forces the branch to be written.
 *
 * Genuine faults — a dropped database connection, a null where the type said
 * otherwise — should still throw. Those are for the exception filter.
 */

export type Result<T, E = AppError> =
  | { ok: true; value: T }
  | { ok: false; error: E };

export const Ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
export const Err = <E>(error: E): Result<never, E> => ({ ok: false, error });

export const isOk = <T, E>(r: Result<T, E>): r is { ok: true; value: T } => r.ok;
export const isErr = <T, E>(r: Result<T, E>): r is { ok: false; error: E } => !r.ok;

/** Throw on failure. Use at a boundary where the caller genuinely cannot recover. */
export function unwrap<T, E>(result: Result<T, E>): T {
  if (result.ok) return result.value;
  throw result.error instanceof Error
    ? result.error
    : new Error(`Unwrapped a failed Result: ${JSON.stringify(result.error)}`);
}

export function unwrapOr<T, E>(result: Result<T, E>, fallback: T): T {
  return result.ok ? result.value : fallback;
}

export function mapResult<T, U, E>(
  result: Result<T, E>,
  fn: (value: T) => U,
): Result<U, E> {
  return result.ok ? Ok(fn(result.value)) : result;
}

/**
 * A business failure carrying a stable code.
 *
 * `code` is what clients switch on and what gets logged; it must not change
 * once shipped. `message` is for humans and may be reworded freely.
 */
export class AppError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "AppError";
  }
}

/**
 * Canonical error codes. Add here, never inline a string literal at a call
 * site — the admin panel and the POS both map these to localised messages.
 */
export const ERROR_CODES = {
  // saas / tenancy
  DUPLICATE_SLUG: "DUPLICATE_SLUG",
  DUPLICATE_EMAIL: "DUPLICATE_EMAIL",
  PLAN_LIMIT_EXCEEDED: "PLAN_LIMIT_EXCEEDED",
  TRIAL_EXPIRED: "TRIAL_EXPIRED",
  TENANT_SUSPENDED: "TENANT_SUSPENDED",
  ACCOUNT_LOCKED: "ACCOUNT_LOCKED",
  ACCOUNT_DISABLED: "ACCOUNT_DISABLED",

  // auth
  INVALID_CREDENTIALS: "INVALID_CREDENTIALS",
  TOKEN_EXPIRED: "TOKEN_EXPIRED",
  INSUFFICIENT_PERMISSIONS: "INSUFFICIENT_PERMISSIONS",
  TENANT_INACTIVE: "TENANT_INACTIVE",
  DEVICE_NOT_REGISTERED: "DEVICE_NOT_REGISTERED",

  // catalog
  PRODUCT_NOT_FOUND: "PRODUCT_NOT_FOUND",
  SKU_ALREADY_EXISTS: "SKU_ALREADY_EXISTS",
  BARCODE_ALREADY_EXISTS: "BARCODE_ALREADY_EXISTS",
  DUPLICATE_IMAGE: "DUPLICATE_IMAGE",
  /** Object storage (S3/MinIO) did not answer: not running, wrong endpoint or bad credentials. */
  STORAGE_UNAVAILABLE: "STORAGE_UNAVAILABLE",
  /** The remote photo could not be downloaded (DNS, TLS, timeout, non-200, too many redirects). */
  IMAGE_FETCH_FAILED: "IMAGE_FETCH_FAILED",
  /** The remote photo exceeds the download cap. */
  IMAGE_TOO_LARGE: "IMAGE_TOO_LARGE",
  /** The remote file is not a JPEG, PNG or WebP — by header or by magic bytes. */
  IMAGE_TYPE_UNSUPPORTED: "IMAGE_TYPE_UNSUPPORTED",
  /** The URL points somewhere the server must never fetch (non-https, private network, credentials in URL). */
  IMAGE_URL_BLOCKED: "IMAGE_URL_BLOCKED",

  // pricing
  NO_PRICE_FOR_PRODUCT: "NO_PRICE_FOR_PRODUCT",
  BELOW_FLOOR_PRICE: "BELOW_FLOOR_PRICE",
  DISCOUNT_EXCEEDS_LIMIT: "DISCOUNT_EXCEEDS_LIMIT",
  /** ABAC: the sale total is above this user's per-sale ceiling. */
  AMOUNT_EXCEEDS_LIMIT: "AMOUNT_EXCEEDS_LIMIT",

  // inventory
  INSUFFICIENT_STOCK: "INSUFFICIENT_STOCK",
  NEGATIVE_STOCK_BLOCKED: "NEGATIVE_STOCK_BLOCKED",
  TRANSFER_INVALID_STATUS: "TRANSFER_INVALID_STATUS",

  // customers
  CREDIT_LIMIT_EXCEEDED: "CREDIT_LIMIT_EXCEEDED",
  CUSTOMER_NOT_FOUND: "CUSTOMER_NOT_FOUND",

  // sales
  SALE_ALREADY_RETURNED: "SALE_ALREADY_RETURNED",
  SALE_ALREADY_VOIDED: "SALE_ALREADY_VOIDED",
  RETURN_QUANTITY_EXCEEDS_REMAINING: "RETURN_QUANTITY_EXCEEDS_REMAINING",
  CANNOT_RETURN_A_RETURN: "CANNOT_RETURN_A_RETURN",
  CASH_SESSION_NOT_OPEN: "CASH_SESSION_NOT_OPEN",
  CASH_SESSION_ALREADY_OPEN: "CASH_SESSION_ALREADY_OPEN",
  /** The invoice has gone to the e-invoicing network; it can only be corrected with a credit note. */
  EINVOICE_ALREADY_SENT: "EINVOICE_ALREADY_SENT",

  // financial operations
  DAY_ALREADY_OPEN: "DAY_ALREADY_OPEN",
  DAY_ALREADY_CLOSED: "DAY_ALREADY_CLOSED",
  DAY_NOT_OPEN: "DAY_NOT_OPEN",

  // sync
  SYNC_CHECKPOINT_STALE: "SYNC_CHECKPOINT_STALE",
  SYNC_PAYLOAD_INVALID: "SYNC_PAYLOAD_INVALID",

  // ai / llm
  /** The selected provider has no client, or its API key is unset. */
  LLM_NOT_CONFIGURED: "LLM_NOT_CONFIGURED",
  /** The provider was reachable and configured but the call itself failed. */
  LLM_REQUEST_FAILED: "LLM_REQUEST_FAILED",

  // assistant
  /** The plan has no assistant, or the tenant switched it off. */
  ASSISTANT_DISABLED: "ASSISTANT_DISABLED",
  /** The tenant's assistant allowance for this month is spent. Renews on the 1st. */
  ASSISTANT_ALLOWANCE_USED: "ASSISTANT_ALLOWANCE_USED",
  /** The suggested action was already confirmed or cancelled. */
  ASSISTANT_ACTION_DECIDED: "ASSISTANT_ACTION_DECIDED",
  /** The suggested action is too old to confirm; ask the assistant again. */
  ASSISTANT_ACTION_EXPIRED: "ASSISTANT_ACTION_EXPIRED",
  /** A reply is still being written in this chat. */
  ASSISTANT_BUSY: "ASSISTANT_BUSY",

  // invoice scanning
  /** The plan has no invoice scanning, or the tenant switched it off. */
  SCAN_DISABLED: "SCAN_DISABLED",
  /** This month's scans for the plan are used up. Renews on the 1st. */
  SCAN_LIMIT_REACHED: "SCAN_LIMIT_REACHED",
  /** The invoice is still being read, or reading failed and it has no lines yet. */
  SCAN_NOT_READY: "SCAN_NOT_READY",
  /** The scan already became a receipt or a sale. */
  SCAN_ALREADY_COMMITTED: "SCAN_ALREADY_COMMITTED",
  /** Some lines still need a product chosen, a new product, or Skip. */
  SCAN_LINES_UNRESOLVED: "SCAN_LINES_UNRESOLVED",
  /** No model can read pictures right now; lines can still be typed in. */
  SCAN_READER_UNAVAILABLE: "SCAN_READER_UNAVAILABLE",

  // online store
  /** No active storefront answers on this host, or the tenant's plan has none. */
  STOREFRONT_NOT_FOUND: "STOREFRONT_NOT_FOUND",
  /** The site's mode does not offer this (a catalogue site has no cart; a company site has no products). */
  STORE_FEATURE_DISABLED: "STORE_FEATURE_DISABLED",
  /** The route needs a signed-in shopper. Distinct from a staff 401. */
  SHOPPER_AUTH_REQUIRED: "SHOPPER_AUTH_REQUIRED",
  /** A price moved between the cart and checkout. The shopper must see it before paying. */
  PRICE_CHANGED: "PRICE_CHANGED",
  CART_EMPTY: "CART_EMPTY",
  /** Delivery, pickup or payment cannot be offered for this cart as it stands. */
  CHECKOUT_UNAVAILABLE: "CHECKOUT_UNAVAILABLE",
  COUPON_INVALID: "COUPON_INVALID",
  PAYMENT_FAILED: "PAYMENT_FAILED",
  /** A quote action the quote's current status does not allow (accept a declined one, price a converted one). */
  QUOTE_INVALID_STATUS: "QUOTE_INVALID_STATUS",
  /** The quote's validity date has passed; ask for a fresh one. */
  QUOTE_EXPIRED: "QUOTE_EXPIRED",
  /** A shared link (a customer statement) was genuine but its time is up. 410, not 404: ask for a new one. */
  LINK_EXPIRED: "LINK_EXPIRED",

  // couriers
  /** No usable courier account: none connected, switched off, or its credentials unreadable. */
  COURIER_NOT_CONFIGURED: "COURIER_NOT_CONFIGURED",
  /** The courier refused the request as sent (bad address, phone, amount). Staff fix the data. */
  COURIER_REJECTED: "COURIER_REJECTED",
  /** The courier could not be reached or failed; try again later. */
  COURIER_UNAVAILABLE: "COURIER_UNAVAILABLE",
  /** The payment gateway (bKash) could not be reached or is under maintenance; try again shortly. */
  PAYMENT_GATEWAY_UNAVAILABLE: "PAYMENT_GATEWAY_UNAVAILABLE",
  /** This courier needs its own city/zone/area chosen for the address. */
  COURIER_LOCATION_REQUIRED: "COURIER_LOCATION_REQUIRED",
  /** The order already has a live courier booking. */
  SHIPMENT_ALREADY_BOOKED: "SHIPMENT_ALREADY_BOOKED",
  /** The shipment is past the point where it can be withdrawn. */
  SHIPMENT_NOT_CANCELLABLE: "SHIPMENT_NOT_CANCELLABLE",

  // restaurant
  /** The tenant hasn't switched the restaurant module on, or its plan doesn't include it. */
  RESTAURANT_NOT_ENABLED: "RESTAURANT_NOT_ENABLED",
  /** A line's modifiers don't fit the product's groups: a required choice missing, too many, or one not offered. */
  MODIFIER_SELECTION_INVALID: "MODIFIER_SELECTION_INVALID",

  // generic
  VALIDATION_FAILED: "VALIDATION_FAILED",
  NOT_FOUND: "NOT_FOUND",
  CONFLICT: "CONFLICT",
  /** Rate limited. Distinct from INTERNAL_ERROR so a client can back off. */
  TOO_MANY_REQUESTS: "TOO_MANY_REQUESTS",
  INTERNAL_ERROR: "INTERNAL_ERROR",
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];
