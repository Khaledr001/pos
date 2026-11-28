import type { CourierCapabilities, CourierCode, ShipmentParcel, ShipmentStatus } from "@devsfleet/shared-types";

/**
 * The one shape every courier is driven through. An adapter translates the
 * platform's parcel into the courier's request, and the courier's answer back
 * into these types; nothing outside `adapters/` knows any courier's wire format.
 *
 * Every call answers with a CourierResult instead of throwing, so the caller
 * always knows what kind of failure it was (the e-invoicing provider contract,
 * providers/asp-provider.ts, works the same way):
 *
 *   rejected   the courier read the request and refused it: staff fix the data
 *   retry      the courier could not be reached or failed: try again later
 *   permanent  credentials refused, or the request could never work: fix the setup
 */
export type CourierResult<T> =
  | { ok: true; value: T }
  | { ok: false; kind: "rejected"; errors: { message: string; field?: string }[] }
  | { ok: false; kind: "retry"; message: string }
  | { ok: false; kind: "permanent"; message: string };

/** What the platform asks a courier to carry. Money in minor units of 10^4 (shared-utils Money), as everywhere. */
export interface ParcelRequest {
  /** Our reference ("WEB-1042-1"). Sent as the courier's invoice/merchant order id, so a lost booking can be found again. */
  merchantRef: string;
  parcel: ShipmentParcel;
  weightKg: number;
  /** Cash to collect; 0n for a prepaid order. */
  codAmount: bigint;
  /** The order's value, for couriers that insure or declare it. */
  declaredValue: bigint;
  currency: string;
  pickup: {
    contactName: string;
    phone: string;
    address: string;
    zone: string;
    area?: string;
    city?: string;
    storeId?: string | null;
  };
  /** Account-level booking defaults (Aramex product type, Pathao item type…). */
  defaults: Record<string, string | number | boolean>;
}

export interface BookedShipment {
  externalId: string;
  trackingNumber: string;
  trackingUrl?: string;
  courierFee?: bigint;
  status: ShipmentStatus;
  rawStatus?: string;
}

/** One thing a courier said happened to a parcel. */
export interface StatusReport {
  externalId: string;
  rawStatus: string;
  /** The shared status it means, or null when the courier's word is not one the adapter knows. */
  status: ShipmentStatus | null;
  occurredAt: Date;
  codCollected?: bigint;
  courierFee?: bigint;
  note?: string;
  /** Identifies this report so a webhook redelivery or a repeated poll is recorded once. */
  dedupeKey: string;
  /** What the courier sent, for the event log (the caller redacts it). */
  payload?: Record<string, unknown>;
}

export interface LocationRow {
  externalId: string;
  parentExternalId?: string | null;
  name: string;
  nameLocal?: string | null;
  postcode?: string | null;
}

/** What a webhook's authentication check concluded. */
export type WebhookVerdict =
  | { kind: "ok" }
  /** The courier is checking the endpoint exists (Pathao's handshake): answer exactly this and record nothing. */
  | { kind: "handshake"; status: number; headers: Record<string, string>; body?: unknown }
  | { kind: "refuse" };

export interface WebhookRequest {
  headers: Record<string, string | string[] | undefined>;
  rawBody: Buffer;
}

export interface CourierAdapter {
  readonly code: CourierCode;
  readonly capabilities: CourierCapabilities;

  /** A harmless authenticated call, to tell staff whether the credentials work. */
  testConnection(): Promise<{ ok: boolean; message: string }>;
  createShipment(request: ParcelRequest): Promise<CourierResult<BookedShipment>>;
  cancelShipment?(externalId: string): Promise<CourierResult<void>>;
  /** Current status of each parcel; ids the courier does not know are left out of the answer. */
  track(externalIds: string[]): Promise<CourierResult<StatusReport[]>>;
  /** Finds a booking by our reference, for a booking whose answer never arrived. null = the courier has no such booking. */
  findByMerchantRef?(merchantRef: string): Promise<CourierResult<(BookedShipment & { report?: StatusReport }) | null>>;
  quote?(request: ParcelRequest): Promise<CourierResult<{ fee: bigint }>>;
  listLocations?(level: "city" | "zone" | "area" | "district" | "thana", parentExternalId?: string): Promise<CourierResult<LocationRow[]>>;
  label?(externalId: string): Promise<CourierResult<{ pdf: Buffer }>>;
  /** Decides whether a webhook call really comes from this courier, for this account. */
  verifyWebhook?(request: WebhookRequest, secret: string | null): WebhookVerdict;
  parseWebhook?(rawBody: Buffer): StatusReport[];
}

/** HTTP status → result kind, shared by the HTTP adapters (the e-invoicing gateway's table). */
export function kindForStatus(status: number): "ok" | "rejected" | "retry" | "permanent" {
  if (status >= 200 && status < 300) return "ok";
  if (status === 401 || status === 403) return "permanent";
  if (status === 408 || status === 425 || status === 429 || status >= 500) return "retry";
  if (status >= 400) return "rejected";
  // 1xx / 3xx: nothing a courier API should answer; treat as a setup problem, never follow redirects.
  return "permanent";
}
