import { TERMINAL_SHIPMENT_STATUSES, type ShipmentStatus } from "@devsfleet/shared-types";

/**
 * The rules for what a courier report may do to a shipment, and when to ask a
 * courier again. Pure functions, so the whole matrix is a unit test.
 *
 * Couriers resend, reorder and occasionally contradict themselves; a webhook
 * can arrive after the poll that already told us more. A shipment therefore
 * only ever moves FORWARD, with two deliberate exceptions:
 *  - a parcel in flight can go `on_hold`, and come off hold to in transit, out
 *    for delivery or further (never back to "picked up");
 *  - a delivered parcel the courier later reports as returned is recorded and
 *    flagged for a person, never silently reversed (a sale may already exist).
 */
const RANK: Record<ShipmentStatus, number> = {
  booking: 0,
  booking_unknown: 0,
  failed: 1,
  booked: 1,
  picked_up: 2,
  in_transit: 3,
  /** Ranked with in transit; moves on and off it by the explicit rule below. */
  on_hold: 3,
  out_for_delivery: 4,
  delivered: 5,
  partially_delivered: 5,
  return_in_transit: 4,
  returned: 6,
  cancelled: 6,
};

export const isTerminal = (status: ShipmentStatus) => TERMINAL_SHIPMENT_STATUSES.includes(status);

export type Transition =
  /** Apply it. */
  | { apply: true; to: ShipmentStatus }
  /** Record it in the timeline, change nothing, and (when `attention`) ask a person to look. */
  | { apply: false; attention?: string };

export function transitionFor(current: ShipmentStatus, reported: ShipmentStatus | null): Transition {
  if (reported === null) return { apply: false, attention: "The courier reported a status the platform does not recognise." };
  if (reported === current) return { apply: false };
  // A booking that is still being made is settled only by the booking itself.
  if (current === "booking") return { apply: false };
  if (current === "booking_unknown") return { apply: true, to: reported };
  if (current === "failed" || current === "cancelled") {
    return { apply: false, attention: `The courier reports "${reported}" for a booking that is ${current}.` };
  }
  // Delivered is where a sale may be made: nothing the courier says afterwards moves it on its own.
  if (current === "delivered" || current === "partially_delivered") {
    return reported === "return_in_transit" || reported === "returned" || reported === "cancelled"
      ? { apply: false, attention: `The courier reports "${reported}" for a parcel it said was delivered.` }
      : { apply: false };
  }
  if (current === "returned") return { apply: false };
  // A return can start from any in-flight step, including after a hold.
  if (reported === "return_in_transit" || reported === "returned") return RANK[current] < 5 ? { apply: true, to: reported } : { apply: false };
  // On its way back, only "returned" (handled just above) moves it.
  if (current === "return_in_transit") return { apply: false };
  // A parcel in flight can be put on hold, and taken off hold to any in-flight step from "in transit" on.
  if (reported === "on_hold") return ["booked", "picked_up", "in_transit", "out_for_delivery"].includes(current) ? { apply: true, to: reported } : { apply: false };
  if (current === "on_hold") return RANK[reported] >= RANK.in_transit ? { apply: true, to: reported } : { apply: false };
  return RANK[reported] > RANK[current] ? { apply: true, to: reported } : { apply: false };
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/**
 * When to ask the courier next. A courier that calls us (webhooks) is still
 * polled now and then, because webhooks get lost; one that never calls is
 * polled more often, most often while the parcel is out for delivery.
 */
export function nextPollDelay(status: ShipmentStatus, courierHasWebhooks: boolean): number | null {
  if (isTerminal(status)) return null;
  if (status === "booking_unknown") return 2 * MINUTE;
  if (status === "booking") return null;
  if (courierHasWebhooks) return 6 * HOUR;
  return status === "out_for_delivery" ? 30 * MINUTE : 2 * HOUR;
}

/** After a failed poll: 5 min, 15 min, 1 h, then every 6 h. Never gives up on a parcel that is still moving. */
export function backoffDelay(attempts: number): number {
  return [5 * MINUTE, 15 * MINUTE, HOUR][attempts - 1] ?? 6 * HOUR;
}

/** A parcel still not settled after this long is put in front of a person. */
export const STALE_AFTER_MS = 30 * 24 * HOUR;

/** A claimed shipment is leased this long, so two API instances never poll it at once. */
export const POLL_LEASE_MS = 10 * MINUTE;
