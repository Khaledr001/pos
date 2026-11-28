import type { Transaction } from "@devsfleet/db";
import type { ShipmentStatus } from "@devsfleet/shared-types";

/** A shipment's status changed. Passed to whatever owns the order the shipment belongs to. */
export interface ShipmentChange {
  shipmentId: string;
  orderId: string;
  from: ShipmentStatus;
  to: ShipmentStatus;
  /** The parcel has left the shop: the courier collected it, or (for a courier that never reports pickup) it was booked. */
  dispatched: boolean;
  courierName: string;
  /** The staff member who caused it, or null for a courier report. */
  actorId: string | null;
}

/**
 * What the couriers module tells the rest of the platform. The couriers module
 * knows parcels, not orders: the storefront registers a sink that turns
 * "picked up" into a shipped web order and a shopper notification. A POS or
 * quotation order will register its own when couriers reach them.
 *
 * Registered at start-up rather than injected, so the couriers module never
 * imports the storefront (which imports it).
 */
export interface CourierStatusSink {
  /**
   * Runs `fn` with whatever request context the order side needs (the
   * storefront's scope, for notifications), for a tenant reached from a
   * webhook or the sweep, where no request exists. Inside a staff request it
   * just runs `fn`.
   */
  inTenantContext<T>(tenantId: string, fn: () => Promise<T>): Promise<T>;
  /** Called inside the transaction that changed the shipment. */
  shipmentChanged(tx: Transaction, change: ShipmentChange): Promise<void>;
}
