import { randomBytes } from "node:crypto";
import { and, eq, isNull, ne, schema, sql, type CourierAccount, type Transaction } from "@devsfleet/db";
import { COURIERS, resolvePlan, resolveStorefrontSettings, type CourierAccountView } from "@devsfleet/shared-types";
import { AppError, ERROR_CODES } from "@devsfleet/shared-utils";
import { Injectable } from "@nestjs/common";
import { SecretBoxService } from "../../common/crypto/secret-box.service.js";
import { RequestContext } from "../../common/context/request-context.js";
import { TenantDatabase } from "../../database/tenant-database.service.js";
import { hasAdapter } from "./adapters/registry.js";
import { CourierResolver } from "./courier-resolver.js";
import type { CreateCourierAccountDto, UpdateCourierAccountDto } from "./dto.js";

/**
 * A tenant's courier accounts. Credentials are write-only: encrypted on the
 * way in (SecretBox), never returned; the view says only which fields are set.
 * The webhook secret is generated here and shown ONCE, when created or
 * regenerated, for staff to paste into the courier's panel.
 */
@Injectable()
export class CourierAccountsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly secrets: SecretBoxService,
    private readonly resolver: CourierResolver,
  ) {}

  /** Every courier the platform knows, which can be connected yet, and the shop's country to filter by. */
  async catalog() {
    const country = await this.db.run(async (tx) => {
      const storefront = await tx.query.storefronts.findFirst({ columns: { settings: true } });
      return storefront ? resolveStorefrontSettings(storefront.settings).region.country : null;
    });
    return {
      country,
      couriers: Object.values(COURIERS).map((c) => ({
        code: c.code,
        name: c.name,
        country: c.country,
        currency: c.currency,
        available: hasAdapter(c.code),
        credentials: c.credentials,
        capabilities: c.capabilities,
        setupHint: c.setupHint,
      })),
    };
  }

  async list(): Promise<CourierAccountView[]> {
    return this.db.run(async (tx) => {
      const rows = await tx.query.courierAccounts.findMany({
        where: (t, { isNull: n }) => n(t.deletedAt),
        orderBy: (t, { asc }) => [asc(t.courier), asc(t.label)],
      });
      return rows.map((r) => this.view(r));
    });
  }

  async create(dto: CreateCourierAccountDto): Promise<{ account: CourierAccountView; webhookSecret: string | null }> {
    const definition = COURIERS[dto.courier];
    if (!hasAdapter(dto.courier)) throw new AppError(ERROR_CODES.VALIDATION_FAILED, `${definition.name} can't be connected yet.`);
    const tenantId = RequestContext.requireTenantId();
    const credentials = this.cleanCredentials(dto.courier, dto.credentials ?? {});
    const webhookSecret = definition.capabilities.webhooks ? randomBytes(24).toString("hex") : null;
    // Encrypted before the transaction: a missing key refuses the save, it never stores plaintext.
    const credentialsEnc = Object.keys(credentials).length > 0 ? this.secrets.encrypt(JSON.stringify(credentials)) : null;
    const webhookSecretEnc = webhookSecret ? this.secrets.encrypt(webhookSecret) : null;

    const account = await this.db.run(async (tx) => {
      await this.assertPlan(tx);
      if (dto.branchId) await this.assertBranch(tx, dto.branchId);
      const first = !(await tx.query.courierAccounts.findFirst({ where: (t, { isNull: n }) => n(t.deletedAt), columns: { id: true } }));
      const [row] = await tx
        .insert(schema.courierAccounts)
        .values({
          tenantId,
          courier: dto.courier,
          label: dto.label,
          mode: dto.mode ?? "sandbox",
          credentialsEnc,
          webhookSecretEnc,
          branchId: dto.branchId ?? null,
          isDefault: dto.isDefault ?? first,
          pickup: dto.pickup ?? null,
          externalStoreId: dto.externalStoreId ?? null,
          defaults: dto.defaults ?? {},
        })
        .returning();
      if (row!.isDefault) await this.clearOtherDefaults(tx, row!.id);
      return row!;
    });
    return { account: this.view(account), webhookSecret };
  }

  async update(id: string, dto: UpdateCourierAccountDto): Promise<CourierAccountView> {
    const existing = await this.db.run((tx) => this.require(tx, id));
    let credentialsEnc: string | null | undefined;
    if (dto.credentials && Object.values(dto.credentials).some((v) => v.trim())) {
      const merged = { ...this.storedCredentials(existing), ...this.cleanCredentials(existing.courier, dto.credentials) };
      credentialsEnc = this.secrets.encrypt(JSON.stringify(merged));
    }
    const updated = await this.db.run(async (tx) => {
      if (dto.branchId) await this.assertBranch(tx, dto.branchId);
      const credentialsChanged = credentialsEnc !== undefined || (dto.mode !== undefined && dto.mode !== existing.mode);
      const [row] = await tx
        .update(schema.courierAccounts)
        .set({
          ...(dto.label !== undefined ? { label: dto.label } : {}),
          ...(dto.mode !== undefined ? { mode: dto.mode } : {}),
          ...(dto.branchId !== undefined ? { branchId: dto.branchId } : {}),
          ...(dto.isDefault !== undefined ? { isDefault: dto.isDefault } : {}),
          ...(dto.pickup !== undefined ? { pickup: dto.pickup } : {}),
          ...(dto.externalStoreId !== undefined ? { externalStoreId: dto.externalStoreId } : {}),
          ...(dto.defaults !== undefined ? { defaults: dto.defaults } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
          ...(credentialsEnc !== undefined ? { credentialsEnc } : {}),
          // New credentials or another environment: the last test no longer says anything, and a cached token is for the old ones.
          ...(credentialsChanged ? { lastTestAt: null, lastTestOk: null, lastTestMessage: null, tokenCacheEnc: null, tokenExpiresAt: null } : {}),
        })
        .where(eq(schema.courierAccounts.id, id))
        .returning();
      if (row!.isDefault) await this.clearOtherDefaults(tx, row!.id);
      return row!;
    });
    return this.view(updated);
  }

  /**
   * Soft delete. Refused while parcels booked through it are still moving:
   * their status updates come through this account.
   */
  async remove(id: string): Promise<void> {
    await this.db.run(async (tx) => {
      await this.require(tx, id);
      const [moving] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.webShipments)
        .where(and(eq(schema.webShipments.accountId, id), sql`${schema.webShipments.status} NOT IN ('delivered', 'partially_delivered', 'returned', 'cancelled', 'failed')`));
      if ((moving?.n ?? 0) > 0) {
        throw new AppError(ERROR_CODES.CONFLICT, `${moving!.n} parcel(s) booked through this account are still on their way. Switch it off instead, or wait until they arrive.`);
      }
      await tx.update(schema.courierAccounts).set({ deletedAt: new Date(), isActive: false, isDefault: false }).where(eq(schema.courierAccounts.id, id));
    });
  }

  async test(id: string): Promise<{ ok: boolean; message: string }> {
    const account = await this.db.run((tx) => this.require(tx, id));
    const resolved = this.resolver.resolve(account);
    const result = resolved.ok ? await resolved.adapter.testConnection().catch(() => ({ ok: false, message: "The courier could not be reached." })) : { ok: false, message: resolved.message };
    await this.db.run((tx) =>
      tx.update(schema.courierAccounts).set({ lastTestAt: new Date(), lastTestOk: result.ok, lastTestMessage: result.message.slice(0, 300) }).where(eq(schema.courierAccounts.id, id)),
    );
    return result;
  }

  /** A new webhook secret, shown once. The old one stops working at once. */
  async regenerateWebhookSecret(id: string): Promise<{ webhookSecret: string }> {
    const account = await this.db.run((tx) => this.require(tx, id));
    if (!COURIERS[account.courier].capabilities.webhooks) throw new AppError(ERROR_CODES.VALIDATION_FAILED, `${COURIERS[account.courier].name} does not send webhooks.`);
    const webhookSecret = randomBytes(24).toString("hex");
    const webhookSecretEnc = this.secrets.encrypt(webhookSecret);
    await this.db.run((tx) => tx.update(schema.courierAccounts).set({ webhookSecretEnc }).where(eq(schema.courierAccounts.id, id)));
    return { webhookSecret };
  }

  // ---------------------------------------------------------------------------

  view(row: CourierAccount): CourierAccountView {
    const definition = COURIERS[row.courier];
    return {
      id: row.id,
      courier: row.courier,
      label: row.label,
      mode: row.mode,
      branchId: row.branchId,
      isDefault: row.isDefault,
      isActive: row.isActive,
      pickup: row.pickup,
      externalStoreId: row.externalStoreId,
      credentialsSet: Object.keys(this.storedCredentials(row)),
      webhookPath: definition.capabilities.webhooks ? `/couriers/webhook/${row.callbackToken}` : null,
      hasWebhookSecret: !!row.webhookSecretEnc,
      lastTestAt: row.lastTestAt?.toISOString() ?? null,
      lastTestOk: row.lastTestOk,
      lastTestMessage: row.lastTestMessage,
    };
  }

  /** Only the fields the courier defines; blanks dropped (a blank means "keep what is stored"). */
  private cleanCredentials(courier: CourierAccount["courier"], given: Record<string, string>): Record<string, string> {
    const allowed = new Set(COURIERS[courier].credentials.map((f) => f.key));
    const unknown = Object.keys(given).filter((k) => !allowed.has(k));
    if (unknown.length > 0) throw new AppError(ERROR_CODES.VALIDATION_FAILED, `${COURIERS[courier].name} has no credential called ${unknown.join(", ")}.`);
    return Object.fromEntries(Object.entries(given).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));
  }

  private storedCredentials(row: Pick<CourierAccount, "credentialsEnc">): Record<string, string> {
    if (!row.credentialsEnc) return {};
    try {
      return JSON.parse(this.secrets.decrypt(row.credentialsEnc)) as Record<string, string>;
    } catch {
      return {};
    }
  }

  private async require(tx: Transaction, id: string) {
    const row = await tx.query.courierAccounts.findFirst({ where: (t, { and: a, eq: e, isNull: n }) => a(e(t.id, id), n(t.deletedAt)) });
    if (!row) throw new AppError(ERROR_CODES.NOT_FOUND, "That courier account does not exist.");
    return row;
  }

  private async assertBranch(tx: Transaction, branchId: string) {
    const branch = await tx.query.branches.findFirst({ where: (t, { eq: e }) => e(t.id, branchId), columns: { id: true } });
    if (!branch) throw new AppError(ERROR_CODES.VALIDATION_FAILED, "That branch does not exist.");
  }

  /** Couriers deliver online orders for now: the online store's plan feature covers them. */
  private async assertPlan(tx: Transaction) {
    const tenant = await tx.query.tenants.findFirst({ columns: { planId: true } });
    if (!resolvePlan(tenant?.planId).features.onlineStore) {
      throw new AppError(ERROR_CODES.PLAN_LIMIT_EXCEEDED, "Your plan does not include the online store, which courier bookings are part of.");
    }
  }

  private async clearOtherDefaults(tx: Transaction, keepId: string) {
    await tx
      .update(schema.courierAccounts)
      .set({ isDefault: false })
      .where(and(ne(schema.courierAccounts.id, keepId), eq(schema.courierAccounts.isDefault, true), isNull(schema.courierAccounts.deletedAt)));
  }
}
