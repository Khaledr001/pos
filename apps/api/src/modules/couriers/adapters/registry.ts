import { COURIERS, type CourierCode } from "@devsfleet/shared-types";
import type { HttpsSender } from "../../../common/http/guarded-https.js";
import type { CourierAdapter } from "./courier-adapter.js";
import { SandboxAdapter } from "./sandbox.adapter.js";

/** Everything an adapter is built from. Base URLs are the adapter's own, fixed per courier and mode. */
export interface AdapterContext {
  mode: "sandbox" | "live";
  credentials: Record<string, string>;
  /** The guarded HTTPS sender (tests pass a recording fake). */
  send: HttpsSender;
}

type Factory = (context: AdapterContext) => CourierAdapter;

/**
 * Which couriers this build can drive. A courier listed in COURIERS without a
 * factory here is shown as "coming soon" and cannot be connected; each phase
 * of docs/COURIERS.md adds factories.
 */
const FACTORIES: Partial<Record<CourierCode, Factory>> = {
  sandbox: () => new SandboxAdapter(),
};

export function hasAdapter(code: CourierCode): boolean {
  return code in FACTORIES && COURIERS[code].available;
}

export function createAdapter(code: CourierCode, context: AdapterContext): CourierAdapter | null {
  const factory = FACTORIES[code];
  return factory && COURIERS[code].available ? factory(context) : null;
}
