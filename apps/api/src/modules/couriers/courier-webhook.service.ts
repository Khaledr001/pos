import { AppError, ERROR_CODES } from "@devsfleet/shared-utils";
import { Injectable, Logger } from "@nestjs/common";
import { SecretBoxService } from "../../common/crypto/secret-box.service.js";
import { TenantDatabase } from "../../database/tenant-database.service.js";
import type { WebhookRequest } from "./adapters/courier-adapter.js";
import { CourierResolver } from "./courier-resolver.js";
import { CourierShipmentsService } from "./courier-shipments.service.js";

/** Statuses that lead to money or a sale: never taken from a webhook body alone (see below). */
const CONFIRM_BEFORE_APPLYING = new Set(["delivered", "partially_delivered", "returned", "cancelled"]);

export type WebhookAnswer = { status: number; headers?: Record<string, string>; body: unknown };

/**
 * A courier telling us a parcel moved.
 *
 * The URL carries an unguessable per-account token, which picks the account
 * (and so the tenant) before any tenant context exists; the adapter then
 * checks the courier's own proof (a bearer secret, a signature). An unknown
 * token and a failed check get the same answer.
 *
 * Several couriers only send a shared secret, which proves less than a
 * signature. So a webhook saying "delivered" or "returned" is treated as a
 * hint: the shipment is re-read from the courier's API before anything that
 * leads to a sale or a COD settlement is recorded.
 */
@Injectable()
export class CourierWebhookService {
  private readonly logger = new Logger(CourierWebhookService.name);

  constructor(
    private readonly db: TenantDatabase,
    private readonly secrets: SecretBoxService,
    private readonly resolver: CourierResolver,
    private readonly shipments: CourierShipmentsService,
  ) {}

  async handle(token: string, request: WebhookRequest): Promise<WebhookAnswer> {
    const refuse = () => new AppError(ERROR_CODES.INVALID_CREDENTIALS, "The webhook could not be verified.");
    if (request.rawBody.length > 500_000) throw refuse();

    const account = await this.db.runAsPlatformAdmin((tx) =>
      tx.query.courierAccounts.findFirst({ where: (t, { and: a, eq: e, isNull: n }) => a(e(t.callbackToken, token), n(t.deletedAt)) }),
    );
    if (!account) throw refuse();
    const resolved = this.resolver.resolve(account);
    if (!resolved.ok) throw refuse();
    const verify = resolved.adapter.verifyWebhook?.bind(resolved.adapter);
    const parse = resolved.adapter.parseWebhook?.bind(resolved.adapter);
    // A courier that does not send webhooks has nothing to say here.
    if (!verify || !parse) throw refuse();

    let secret: string | null = null;
    if (account.webhookSecretEnc) {
      try {
        secret = this.secrets.decrypt(account.webhookSecretEnc);
      } catch {
        this.logger.error({ accountId: account.id }, "A courier webhook arrived but the stored webhook secret cannot be decrypted");
        throw refuse();
      }
    }
    const verdict = verify(request, secret);
    if (verdict.kind === "refuse") throw refuse();
    if (verdict.kind === "handshake") return { status: verdict.status, headers: verdict.headers, body: verdict.body ?? null };

    let reports;
    try {
      reports = parse(request.rawBody);
    } catch {
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, "The webhook body is not in the courier's documented shape.");
    }

    let applied = 0;
    for (const report of reports) {
      const shipment = await this.db.runAs(account.tenantId, (tx) =>
        tx.query.webShipments.findFirst({
          where: (t, { and: a, eq: e }) => a(e(t.accountId, account.id), e(t.externalId, report.externalId)),
          columns: { id: true },
        }),
      );
      // A parcel booked outside the platform (in the courier's own panel): nothing of ours to update.
      if (!shipment) continue;
      if (report.status && CONFIRM_BEFORE_APPLYING.has(report.status)) {
        await this.shipments.refresh(account.tenantId, shipment.id, "webhook").catch((error: unknown) => {
          // The courier's API is down: the sweep confirms it later. The webhook is still acknowledged.
          this.logger.warn({ err: error, shipmentId: shipment.id }, "Could not confirm a courier webhook against the courier's API");
        });
        continue;
      }
      applied += await this.shipments.applyReports(account.tenantId, shipment.id, [report], "webhook");
    }
    return { status: 200, body: { ok: true, applied } };
  }
}
