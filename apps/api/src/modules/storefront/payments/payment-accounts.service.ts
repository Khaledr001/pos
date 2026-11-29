import { eq, isNotNull, schema, type StorefrontPaymentAccount, type Transaction } from "@devsfleet/db";
import type { PaymentGateway } from "@devsfleet/shared-types";
import { AppError, ERROR_CODES } from "@devsfleet/shared-utils";
import { Inject, Injectable, Logger, type OnModuleInit, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { SecretBoxService } from "../../../common/crypto/secret-box.service.js";
import { sendGuarded, type HttpsSender } from "../../../common/http/guarded-https.js";
import type { Env } from "../../../config/env.js";
import { TenantDatabase } from "../../../database/tenant-database.service.js";
import {
  BKASH_CREDENTIAL_FIELDS,
  BkashClient,
  BkashError,
  grantToken,
  refreshToken,
  type BkashCallOptions,
  type BkashCredentials,
  type BkashMode,
} from "./bkash/bkash.client.js";
import { StripeClient } from "./stripe.client.js";
import {
  SSLCOMMERZ_CREDENTIAL_FIELDS,
  SslcommerzClient,
  SslcommerzError,
  type SslcommerzCredentials,
  type SslcommerzMode,
} from "./sslcommerz/sslcommerz.client.js";

/** Injection token for the HTTPS sender gateways are called through; only tests provide one. */
export const PAYMENT_HTTPS_SENDER = Symbol("PAYMENT_HTTPS_SENDER");

interface StripeCredentials {
  secretKey: string;
  webhookSecret: string;
}

interface TokenCache {
  idToken: string;
  refreshToken: string;
}

/** Refresh an id token this long before it runs out (bKash: refresh between minute 50 and 55 of 60). */
const REFRESH_MARGIN_MS = 10 * 60_000;
/** A token this young that is refused means the credentials are wrong, not the token: don't burn a grant on it. */
const FRESH_TOKEN_MS = 5 * 60_000;
const REFRESH_TOKEN_LIFE_MS = 30 * 24 * 60 * 60_000;

export interface SslcommerzAccountInput {
  mode: SslcommerzMode;
  storeId?: string;
  storePassword?: string;
}

export interface BkashAccountInput {
  mode: BkashMode;
  appKey?: string;
  appSecret?: string;
  username?: string;
  password?: string;
}

/**
 * A shop's own gateway accounts: credentials encrypted at rest (SecretBox,
 * write-only), the bKash token shared by every API instance, and the one-time
 * move of the old plaintext Stripe keys into the encrypted column.
 */
@Injectable()
export class PaymentAccountsService implements OnModuleInit {
  private readonly logger = new Logger(PaymentAccountsService.name);
  private readonly send: HttpsSender;
  /** `<public API URL>/<prefix>`, or null when this server has no public address to give gateways. */
  readonly publicApiBase: string | null;

  constructor(
    private readonly db: TenantDatabase,
    private readonly secrets: SecretBoxService,
    private readonly config: ConfigService<Env, true>,
    @Optional() @Inject(PAYMENT_HTTPS_SENDER) send?: HttpsSender,
  ) {
    this.send = send ?? sendGuarded;
    const prefix = config.get("API_PREFIX", { infer: true }).replace(/^\/+|\/+$/g, "");
    const configured = config.get("API_PUBLIC_URL", { infer: true });
    const origin = configured ?? (config.get("NODE_ENV", { infer: true }) === "production" ? null : `http://localhost:${config.get("API_PORT", { infer: true })}`);
    this.publicApiBase = origin ? `${origin}/${prefix}` : null;
  }

  /** Where SSLCommerz sends shoppers and IPNs back for one account ("dev" for the simulator). */
  sslcommerzCallbackBase(accountId: string): string | null {
    return this.publicApiBase ? `${this.publicApiBase}/storefront/payments/sslcommerz/${accountId}` : null;
  }

  onModuleInit(): void {
    if (this.config.get("NODE_ENV", { infer: true }) === "test") return;
    void this.encryptLegacy().catch((error: unknown) => this.logger.error({ err: error }, "Could not encrypt stored payment keys"));
  }

  /**
   * Stripe keys saved before encryption existed: encrypt them and empty the
   * plaintext columns. Idempotent — a row already moved has nothing left to move.
   */
  async encryptLegacy(): Promise<number> {
    if (!this.secrets.available) {
      this.logger.warn("APP_ENCRYPTION_KEY is not set: stored Stripe keys stay unencrypted until it is.");
      return 0;
    }
    return this.db.runAsPlatformAdmin(async (tx) => {
      const rows = await tx.query.storefrontPaymentAccounts.findMany({ where: (t) => isNotNull(t.secretKey) });
      for (const row of rows) {
        const credentials: StripeCredentials = { secretKey: row.secretKey ?? "", webhookSecret: row.webhookSecret ?? "" };
        await tx
          .update(schema.storefrontPaymentAccounts)
          .set({ credentialsEnc: this.secrets.encrypt(JSON.stringify(credentials)), secretKey: null, webhookSecret: null })
          .where(eq(schema.storefrontPaymentAccounts.id, row.id));
      }
      if (rows.length > 0) this.logger.log(`Encrypted ${rows.length} stored payment account key(s)`);
      return rows.length;
    });
  }

  /** The stored credentials, decrypted; old plaintext Stripe columns still count until the boot step moves them. */
  credentials<T extends object>(account: Pick<StorefrontPaymentAccount, "id" | "credentialsEnc" | "secretKey" | "webhookSecret">): Partial<T> {
    if (account.credentialsEnc) {
      try {
        return JSON.parse(this.secrets.decrypt(account.credentialsEnc)) as Partial<T>;
      } catch {
        this.logger.error({ accountId: account.id }, "Stored payment credentials could not be decrypted (was APP_ENCRYPTION_KEY changed?)");
        return {};
      }
    }
    if (account.secretKey) return { secretKey: account.secretKey, webhookSecret: account.webhookSecret ?? "" } as unknown as Partial<T>;
    return {};
  }

  async find(tx: Transaction, provider: PaymentGateway, activeOnly = true) {
    return tx.query.storefrontPaymentAccounts.findFirst({
      where: (t, { and: a, eq: e }) => (activeOnly ? a(e(t.provider, provider), e(t.isActive, true)) : e(t.provider, provider)),
    });
  }

  stripe(account: StorefrontPaymentAccount): StripeClient | null {
    const { secretKey } = this.credentials<StripeCredentials>(account);
    return secretKey ? new StripeClient(secretKey) : null;
  }

  stripeWebhookSecret(account: StorefrontPaymentAccount): string | null {
    return this.credentials<StripeCredentials>(account).webhookSecret || null;
  }

  bkash(account: StorefrontPaymentAccount): BkashClient | null {
    const credentials = this.bkashCredentials(account);
    if (!credentials) return null;
    const options = this.bkashOptions(account);
    return new BkashClient(options, credentials, {
      idToken: () => this.bkashToken(account.id, options, credentials),
      invalidate: () => this.invalidateBkashToken(account.id),
    });
  }

  sslcommerz(account: StorefrontPaymentAccount): SslcommerzClient | null {
    const credentials = this.sslcommerzCredentials(account);
    const callbackBase = this.sslcommerzCallbackBase(account.id);
    if (!credentials || !callbackBase) return null;
    return new SslcommerzClient({ mode: account.mode, send: this.send, callbackBase }, credentials);
  }

  private sslcommerzCredentials(account: StorefrontPaymentAccount): SslcommerzCredentials | null {
    const c = this.credentials<SslcommerzCredentials>(account);
    return SSLCOMMERZ_CREDENTIAL_FIELDS.every((f) => !!c[f]) ? (c as SslcommerzCredentials) : null;
  }

  // ---------------------------------------------------------------------------
  // Settings

  async view() {
    return this.db.run(async (tx) => {
      const [stripe, bkash, ssl] = await Promise.all([this.find(tx, "stripe", false), this.find(tx, "bkash", false), this.find(tx, "sslcommerz", false)]);
      const sslSet = ssl ? this.credentials<SslcommerzCredentials>(ssl) : {};
      const stripeKey = stripe ? this.credentials<StripeCredentials>(stripe).secretKey : undefined;
      const bkashSet = bkash ? this.credentials<BkashCredentials>(bkash) : {};
      return {
        // The secrets themselves are never sent back, only whether they are set.
        paymentAccount: stripe
          ? {
              provider: stripe.provider,
              isActive: stripe.isActive,
              keyHint: stripeKey ? `${stripeKey.slice(0, 8)}…${stripeKey.slice(-4)}` : null,
              webhookPath: `/storefront/payments/stripe/webhook/${stripe.id}`,
            }
          : null,
        bkashAccount: bkash
          ? {
              isActive: bkash.isActive,
              mode: bkash.mode,
              credentialsSet: BKASH_CREDENTIAL_FIELDS.filter((f) => !!bkashSet[f]),
              appKeyHint: bkashSet.appKey ? `${bkashSet.appKey.slice(0, 4)}…${bkashSet.appKey.slice(-3)}` : null,
              lastTestAt: bkash.lastTestAt,
              lastTestOk: bkash.lastTestOk,
              lastTestMessage: bkash.lastTestMessage,
            }
          : null,
        sslcommerzAccount: ssl
          ? {
              isActive: ssl.isActive,
              mode: ssl.mode,
              credentialsSet: SSLCOMMERZ_CREDENTIAL_FIELDS.filter((f) => !!sslSet[f]),
              storeIdHint: sslSet.storeId ?? null,
              // For the SSLCommerz panel's IPN setting; it is also sent with every payment.
              ipnUrl: this.sslcommerzCallbackBase(ssl.id) ? `${this.sslcommerzCallbackBase(ssl.id)}/ipn` : null,
              lastTestAt: ssl.lastTestAt,
              lastTestOk: ssl.lastTestOk,
              lastTestMessage: ssl.lastTestMessage,
            }
          : null,
        // Without a public address, SSLCommerz has nowhere to send shoppers back.
        sslcommerzReady: this.publicApiBase !== null,
      };
    });
  }

  async saveStripe(tenantId: string, credentials: StripeCredentials): Promise<void> {
    const credentialsEnc = this.secrets.encrypt(JSON.stringify(credentials));
    await this.db.run((tx) =>
      tx
        .insert(schema.storefrontPaymentAccounts)
        .values({ tenantId, provider: "stripe", credentialsEnc })
        .onConflictDoUpdate({
          target: [schema.storefrontPaymentAccounts.tenantId, schema.storefrontPaymentAccounts.provider],
          set: { credentialsEnc, secretKey: null, webhookSecret: null, isActive: true, updatedAt: new Date() },
        }),
    );
  }

  /** Blank fields keep what is stored, so a key is never re-typed just to change the mode. */
  async saveBkash(tenantId: string, input: BkashAccountInput): Promise<void> {
    await this.db.run(async (tx) => {
      const existing = await this.find(tx, "bkash", false);
      const stored = existing ? this.credentials<BkashCredentials>(existing) : {};
      const typed = Object.fromEntries(BKASH_CREDENTIAL_FIELDS.flatMap((f) => (input[f] ? [[f, input[f]]] : []))) as Partial<BkashCredentials>;
      const merged = { ...stored, ...typed };
      const missing = BKASH_CREDENTIAL_FIELDS.filter((f) => !merged[f]);
      if (missing.length > 0) throw new AppError(ERROR_CODES.VALIDATION_FAILED, `Enter the bKash ${missing.map(label).join(", ")}.`);

      const changed = Object.keys(typed).length > 0 || existing?.mode !== input.mode;
      const values = {
        mode: input.mode,
        credentialsEnc: this.secrets.encrypt(JSON.stringify(merged)),
        isActive: true,
        // New credentials or another bKash environment: the old token and test result say nothing about them.
        ...(changed ? { tokenCacheEnc: null, tokenExpiresAt: null, refreshExpiresAt: null, lastTestAt: null, lastTestOk: null, lastTestMessage: null } : {}),
      };
      if (existing) {
        await tx.update(schema.storefrontPaymentAccounts).set(values).where(eq(schema.storefrontPaymentAccounts.id, existing.id));
      } else {
        await tx.insert(schema.storefrontPaymentAccounts).values({ tenantId, provider: "bkash", ...values });
      }
    });
  }

  /** Blank fields keep what is stored. */
  async saveSslcommerz(tenantId: string, input: SslcommerzAccountInput): Promise<void> {
    await this.db.run(async (tx) => {
      const existing = await this.find(tx, "sslcommerz", false);
      const stored = existing ? this.credentials<SslcommerzCredentials>(existing) : {};
      const typed = Object.fromEntries(SSLCOMMERZ_CREDENTIAL_FIELDS.flatMap((f) => (input[f] ? [[f, input[f]]] : []))) as Partial<SslcommerzCredentials>;
      const merged = { ...stored, ...typed };
      const missing = SSLCOMMERZ_CREDENTIAL_FIELDS.filter((f) => !merged[f]);
      if (missing.length > 0) throw new AppError(ERROR_CODES.VALIDATION_FAILED, `Enter the SSLCommerz ${missing.map((f) => (f === "storeId" ? "store ID" : "store password")).join(" and ")}.`);
      const changed = Object.keys(typed).length > 0 || existing?.mode !== input.mode;
      const values = {
        mode: input.mode,
        credentialsEnc: this.secrets.encrypt(JSON.stringify(merged)),
        isActive: true,
        ...(changed ? { lastTestAt: null, lastTestOk: null, lastTestMessage: null } : {}),
      };
      if (existing) {
        await tx.update(schema.storefrontPaymentAccounts).set(values).where(eq(schema.storefrontPaymentAccounts.id, existing.id));
      } else {
        await tx.insert(schema.storefrontPaymentAccounts).values({ tenantId, provider: "sslcommerz", ...values });
      }
    });
  }

  async testSslcommerz(): Promise<{ ok: boolean; message: string }> {
    const account = await this.db.run((tx) => this.find(tx, "sslcommerz", false));
    if (!account) throw new AppError(ERROR_CODES.NOT_FOUND, "Connect SSLCommerz first.");
    const client = this.sslcommerz(account);
    let result: { ok: boolean; message: string };
    if (!client) {
      result = this.publicApiBase
        ? { ok: false, message: "The stored SSLCommerz credentials are incomplete or unreadable. Enter them again." }
        : { ok: false, message: "This server has no public address (API_PUBLIC_URL), so SSLCommerz could not send shoppers back." };
    } else {
      try {
        await client.testConnection();
        result = { ok: true, message: `Connected to SSLCommerz (${account.mode}).` };
      } catch (error) {
        result = { ok: false, message: error instanceof SslcommerzError ? error.message : "SSLCommerz could not be reached." };
      }
    }
    await this.db.run((tx) =>
      tx
        .update(schema.storefrontPaymentAccounts)
        .set({ lastTestAt: new Date(), lastTestOk: result.ok, lastTestMessage: result.message.slice(0, 300) })
        .where(eq(schema.storefrontPaymentAccounts.id, account.id)),
    );
    return result;
  }

  async deactivate(provider: PaymentGateway): Promise<void> {
    await this.db.run((tx) =>
      tx.update(schema.storefrontPaymentAccounts).set({ isActive: false }).where(eq(schema.storefrontPaymentAccounts.provider, provider)),
    );
  }

  /** Test connection: fetch (or reuse) a token. A token is the proof the four credentials work together. */
  async testBkash(): Promise<{ ok: boolean; message: string }> {
    const account = await this.db.run((tx) => this.find(tx, "bkash", false));
    if (!account) throw new AppError(ERROR_CODES.NOT_FOUND, "Connect bKash first.");
    const credentials = this.bkashCredentials(account);
    let result: { ok: boolean; message: string };
    if (!credentials) {
      result = { ok: false, message: "The stored bKash credentials are incomplete or unreadable. Enter them again." };
    } else {
      try {
        await this.bkashToken(account.id, this.bkashOptions(account), credentials);
        result = { ok: true, message: `Connected to bKash (${account.mode}).` };
      } catch (error) {
        result = { ok: false, message: error instanceof BkashError ? error.message : "bKash could not be reached." };
      }
    }
    await this.db.run((tx) =>
      tx
        .update(schema.storefrontPaymentAccounts)
        .set({ lastTestAt: new Date(), lastTestOk: result.ok, lastTestMessage: result.message.slice(0, 300) })
        .where(eq(schema.storefrontPaymentAccounts.id, account.id)),
    );
    return result;
  }

  // ---------------------------------------------------------------------------
  // bKash token

  private bkashCredentials(account: StorefrontPaymentAccount): BkashCredentials | null {
    const c = this.credentials<BkashCredentials>(account);
    return BKASH_CREDENTIAL_FIELDS.every((f) => !!c[f]) ? (c as BkashCredentials) : null;
  }

  private bkashOptions(account: StorefrontPaymentAccount): BkashCallOptions {
    return { mode: account.mode, send: this.send };
  }

  private readCache(row: { tokenCacheEnc: string | null; tokenExpiresAt: Date | null }, now: number): TokenCache | null {
    if (!row.tokenCacheEnc || !row.tokenExpiresAt || row.tokenExpiresAt.getTime() - REFRESH_MARGIN_MS <= now) return null;
    try {
      return JSON.parse(this.secrets.decrypt(row.tokenCacheEnc)) as TokenCache;
    } catch {
      return null;
    }
  }

  /**
   * The account's id token. bKash blocks an account that calls grant or
   * refresh more than twice an hour, so the token lives on the account row,
   * shared by every API instance, and only one of them renews it: the renewal
   * runs under a row lock, and whoever waited on the lock finds it fresh.
   */
  async bkashToken(accountId: string, options: BkashCallOptions, credentials: BkashCredentials): Promise<string> {
    const now = Date.now();
    const cached = await this.db.run((tx) =>
      tx.query.storefrontPaymentAccounts.findFirst({ where: (t, { eq: e }) => e(t.id, accountId), columns: { tokenCacheEnc: true, tokenExpiresAt: true } }),
    );
    const fresh = cached ? this.readCache(cached, now) : null;
    if (fresh) return fresh.idToken;

    return this.db.run(async (tx) => {
      const [row] = await tx
        .select()
        .from(schema.storefrontPaymentAccounts)
        .where(eq(schema.storefrontPaymentAccounts.id, accountId))
        .for("update");
      if (!row) throw new AppError(ERROR_CODES.NOT_FOUND, "The bKash account is gone.");
      const again = this.readCache(row, Date.now());
      if (again) return again.idToken;

      let previous: TokenCache | null = null;
      try {
        previous = row.tokenCacheEnc ? (JSON.parse(this.secrets.decrypt(row.tokenCacheEnc)) as TokenCache) : null;
      } catch {
        previous = null;
      }
      const canRefresh = !!previous && !!row.refreshExpiresAt && row.refreshExpiresAt.getTime() > Date.now() + 60_000;
      const grant = canRefresh ? await refreshToken(options, credentials, previous!.refreshToken) : await grantToken(options, credentials);
      const issuedAt = Date.now();
      await tx
        .update(schema.storefrontPaymentAccounts)
        .set({
          tokenCacheEnc: this.secrets.encrypt(JSON.stringify({ idToken: grant.idToken, refreshToken: grant.refreshToken } satisfies TokenCache)),
          tokenExpiresAt: new Date(issuedAt + grant.expiresIn * 1000),
          // A refresh keeps the refresh token's original 30 days; a grant starts them again.
          refreshExpiresAt: canRefresh ? row.refreshExpiresAt : new Date(issuedAt + REFRESH_TOKEN_LIFE_MS),
        })
        .where(eq(schema.storefrontPaymentAccounts.id, accountId));
      return grant.idToken;
    });
  }

  /** bKash refused the token. Forget it — unless it is minutes old, when the credentials are the problem and a new grant would only spend the hourly allowance. */
  private async invalidateBkashToken(accountId: string): Promise<void> {
    await this.db.run(async (tx) => {
      const row = await tx.query.storefrontPaymentAccounts.findFirst({ where: (t, { eq: e }) => e(t.id, accountId), columns: { tokenExpiresAt: true } });
      const issuedAt = row?.tokenExpiresAt ? row.tokenExpiresAt.getTime() - 3600_000 : 0;
      if (Date.now() - issuedAt < FRESH_TOKEN_MS) return;
      await tx.update(schema.storefrontPaymentAccounts).set({ tokenExpiresAt: null }).where(eq(schema.storefrontPaymentAccounts.id, accountId));
    });
  }
}

const LABELS: Record<(typeof BKASH_CREDENTIAL_FIELDS)[number], string> = {
  appKey: "app key",
  appSecret: "app secret",
  username: "username",
  password: "password",
};
const label = (field: (typeof BKASH_CREDENTIAL_FIELDS)[number]) => LABELS[field];
