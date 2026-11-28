import type { CourierAccount } from "@devsfleet/db";
import { COURIERS } from "@devsfleet/shared-types";
import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { SecretBoxService } from "../../common/crypto/secret-box.service.js";
import { sendGuarded, type HttpsSender } from "../../common/http/guarded-https.js";
import type { CourierAdapter } from "./adapters/courier-adapter.js";
import { createAdapter } from "./adapters/registry.js";

/** Injection token for the HTTPS sender couriers are called through; only tests provide one. */
export const COURIER_HTTPS_SENDER = Symbol("COURIER_HTTPS_SENDER");

export type ResolvedCourier = { ok: true; adapter: CourierAdapter } | { ok: false; message: string };

/**
 * A stored courier account → the adapter that talks to that courier with that
 * account's credentials. Never throws: an unusable account answers with a
 * message saying what to fix, the way the e-invoicing ProviderResolver does.
 */
@Injectable()
export class CourierResolver {
  private readonly logger = new Logger(CourierResolver.name);
  private readonly send: HttpsSender;

  constructor(
    private readonly secrets: SecretBoxService,
    @Optional() @Inject(COURIER_HTTPS_SENDER) send?: HttpsSender,
  ) {
    this.send = send ?? sendGuarded;
  }

  resolve(account: Pick<CourierAccount, "id" | "courier" | "mode" | "credentialsEnc" | "isActive" | "deletedAt">): ResolvedCourier {
    const definition = COURIERS[account.courier];
    if (!definition) return { ok: false, message: "This courier is not supported." };
    if (!account.isActive || account.deletedAt) return { ok: false, message: `The ${definition.name} account is switched off. Switch it on in Couriers settings.` };

    let credentials: Record<string, string> = {};
    if (definition.credentials.length > 0) {
      if (!account.credentialsEnc) return { ok: false, message: `Enter the ${definition.name} API credentials in Couriers settings.` };
      try {
        credentials = JSON.parse(this.secrets.decrypt(account.credentialsEnc)) as Record<string, string>;
      } catch {
        this.logger.error({ accountId: account.id }, "A stored courier credential could not be decrypted (was APP_ENCRYPTION_KEY changed?)");
        return { ok: false, message: `The stored ${definition.name} credentials cannot be read. Enter them again in Couriers settings.` };
      }
      const missing = definition.credentials.filter((f) => !credentials[f.key]);
      if (missing.length > 0) return { ok: false, message: `The ${definition.name} account is missing: ${missing.map((f) => f.label).join(", ")}.` };
    }

    const adapter = createAdapter(account.courier, { mode: account.mode, credentials, send: this.send });
    if (!adapter) return { ok: false, message: `${definition.name} is not available on this platform yet.` };
    return { ok: true, adapter };
  }
}
