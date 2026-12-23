import { z } from "zod";
import { parseEncryptionKey } from "../common/crypto/secret-box.js";

/**
 * Environment validation.
 *
 * Parsed once at boot; a missing or malformed variable crashes the process
 * immediately with a readable list. The alternative — discovering that
 * JWT_ACCESS_SECRET was undefined when the first user tries to log in — is
 * strictly worse, and on a POS system it happens at the counter with a queue.
 */

// Zod 4 applies .default() to the OUTPUT of a transform, so these defaults
// are booleans, not the strings that appear in .env.
const bool = z
  .enum(["true", "false", "1", "0"])
  .transform((v) => v === "true" || v === "1");

const port = z.coerce.number().int().min(1).max(65535);

/** An optional secret. `KEY=` in a copied .env.example means "not set", not "an empty secret". */
const optionalSecret = (min: number) =>
  z.preprocess((v) => (v === "" ? undefined : v), z.string().min(min).optional());

export const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

  // ---------------------------------------------------------------------------
  // Database
  // ---------------------------------------------------------------------------
  /** The APP role. RLS is enforced against it. Never point this at the migrator. */
  DATABASE_URL: z.string().url(),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  DATABASE_SSL: bool.default(false),

  // ---------------------------------------------------------------------------
  // Redis
  // ---------------------------------------------------------------------------
  REDIS_URL: z.string().url(),

  // ---------------------------------------------------------------------------
  // Auth
  // ---------------------------------------------------------------------------
  /**
   * 32 chars minimum. A short secret makes the HMAC brute-forceable offline,
   * and every POS terminal holds a token signed with it.
   */
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_ACCESS_TTL: z.string().default("15m"),
  JWT_REFRESH_SECRET: z.string().min(32),
  JWT_REFRESH_TTL: z.string().default("30d"),
  /** Terminals stay signed in far longer than browsers; they are physically controlled. */
  JWT_POS_REFRESH_TTL: z.string().default("90d"),
  BCRYPT_ROUNDS: z.coerce.number().int().min(10).max(15).default(12),

  // ---------------------------------------------------------------------------
  // Online store
  // ---------------------------------------------------------------------------
  /**
   * Signs shopper tokens. Optional: when unset it is derived from
   * JWT_ACCESS_SECRET with a fixed label, which is still a DIFFERENT key — the
   * point is that a shopper token can never verify as a staff token, not that
   * one more secret has to be provisioned.
   */
  STOREFRONT_JWT_SECRET: optionalSecret(32),
  STOREFRONT_ACCESS_TTL: z.string().default("15m"),
  /** Days. A shopper stays signed in on their own phone for a month. */
  STOREFRONT_REFRESH_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  /** Sent as a bearer token to a storefront's revalidate URL. Unset = no push, pages expire on their TTL. */
  STOREFRONT_REVALIDATE_SECRET: optionalSecret(16),
  /** Defaults to true in production. Off locally, where the storefront is plain http. */
  STOREFRONT_COOKIE_SECURE: z.preprocess((v) => (v === "" ? undefined : v), bool.optional()),
  /**
   * Shared with the storefront server, which sends it with the shopper's IP so
   * rate limits count shoppers rather than the storefront itself. Read by
   * StorefrontAwareThrottlerGuard. Unset = every storefront call is limited
   * as one client — fine locally, not under real traffic.
   */
  STOREFRONT_PROXY_SECRET: optionalSecret(32),
  /** Card payments go to a test page instead of a gateway. Refused in production. */
  STOREFRONT_DEV_PAYMENTS: bool.default(false),
  /**
   * The platform domain tenants get a free shop address on — "devsfleet.com"
   * gives `<name>.devsfleet.com`. Set, it also protects the platform's own
   * hosts on that domain (pos, pos-api, cdn…) from being claimed as a shop.
   * Unset = no free addresses offered and no subdomain rules.
   */
  STOREFRONT_BASE_DOMAIN: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/, "STOREFRONT_BASE_DOMAIN must be a bare domain like devsfleet.com")
      .optional(),
  ),

  // ---------------------------------------------------------------------------
  // HTTP
  // ---------------------------------------------------------------------------
  API_PORT: port.default(3001),
  API_PREFIX: z.string().default("api/v1"),
  API_CORS_ORIGINS: z.string().default("http://localhost:3000"),
  /**
   * Where the outside world reaches this API, e.g. https://pos-api.devsfleet.com.
   * Gateways that call back by URL (SSLCommerz) are given addresses under it;
   * unset, those gateways are not offered. Defaults to localhost outside production.
   */
  API_PUBLIC_URL: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.string().url().transform((v) => v.replace(/\/+$/, "")).optional(),
  ),
  THROTTLE_TTL: z.coerce.number().int().default(60),
  THROTTLE_LIMIT: z.coerce.number().int().default(120),

  // ---------------------------------------------------------------------------
  // Object storage
  // ---------------------------------------------------------------------------
  /** `local` writes into STORAGE_LOCAL_DIR and serves it at /uploads, so development needs no Docker. */
  STORAGE_DRIVER: z.enum(["s3", "local"]).default("s3"),
  STORAGE_LOCAL_DIR: z.string().default("../../uploads"),
  /** Where browsers fetch local files from. Defaults to this API's own /uploads. */
  STORAGE_LOCAL_PUBLIC_URL: z.string().url().optional(),
  // Required only when STORAGE_DRIVER=s3; StorageService checks at boot.
  S3_ENDPOINT: z.string().url().optional(),
  S3_REGION: z.string().default("us-east-1"),
  S3_ACCESS_KEY: z.string().optional(),
  S3_SECRET_KEY: z.string().optional(),
  S3_BUCKET: z.string().optional(),
  S3_FORCE_PATH_STYLE: bool.default(true),
  S3_PUBLIC_URL: z.string().url().optional(),

  // ---------------------------------------------------------------------------
  // Outbound email — shopper notifications (see docs/STOREFRONT.md)
  //
  // One platform transport for every shop; each shop supplies only its own
  // display name and reply-to. With SMTP_HOST unset the driver is `log`: mail
  // is written to the log, never sent, and the admin shows email as not
  // configured. It never crashes boot, so a shop without mail still trades.
  // ---------------------------------------------------------------------------
  MAIL_DRIVER: z.preprocess((v) => (v === "" ? undefined : v), z.enum(["smtp", "log"]).optional()),
  SMTP_HOST: z.preprocess((v) => (v === "" ? undefined : v), z.string().optional()),
  SMTP_PORT: z.preprocess((v) => (v === "" ? undefined : v), port.default(587)),
  /** true = implicit TLS (port 465). false = STARTTLS upgrade when offered. */
  SMTP_SECURE: z.preprocess((v) => (v === "" ? undefined : v), bool.default(false)),
  SMTP_USER: z.preprocess((v) => (v === "" ? undefined : v), z.string().optional()),
  SMTP_PASS: z.preprocess((v) => (v === "" ? undefined : v), z.string().optional()),
  /** The verified sending address, e.g. orders@mail.devsfleet.com. The display name is per shop. */
  MAIL_FROM_ADDRESS: z.preprocess((v) => (v === "" ? undefined : v), z.string().email().optional()),

  // ---------------------------------------------------------------------------
  // Secrets at rest + e-invoicing (see docs/EINVOICING.md)
  // ---------------------------------------------------------------------------
  /**
   * 32 bytes (64 hex characters, or base64) that encrypt stored credentials —
   * today, a tenant's e-invoicing provider key. Generate with
   * `openssl rand -hex 32`. Unset in production, the credential-saving
   * endpoints refuse rather than store a secret in the clear; unset elsewhere,
   * a fixed development key is used and a warning is logged at boot.
   */
  APP_ENCRYPTION_KEY: optionalSecret(32),
  /**
   * Let the e-invoicing `gateway` driver call private/loopback addresses (a
   * local mock ASP). Ignored when NODE_ENV=production.
   */
  EINVOICE_GATEWAY_ALLOW_PRIVATE: z.preprocess((v) => (v === "" ? undefined : v), bool.default(false)),

  // ---------------------------------------------------------------------------
  // WhatsApp (Phase 4 — optional until then)
  // ---------------------------------------------------------------------------
  WHATSAPP_ENABLED: bool.default(false),
  WHATSAPP_API_VERSION: z.string().default("v23.0"),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
  WHATSAPP_BUSINESS_ACCOUNT_ID: z.string().optional(),
  WHATSAPP_ACCESS_TOKEN: z.string().optional(),
  WHATSAPP_VERIFY_TOKEN: z.string().optional(),
  /** Validates X-Hub-Signature-256 on inbound webhooks. Required once enabled. */
  WHATSAPP_APP_SECRET: z.string().optional(),

  /**
   * DevsFleet's own Meta app, for Embedded Signup — a business connects its
   * number by logging into Meta in a popup instead of pasting credentials.
   * All four are needed; with any missing the option is simply not offered
   * and the manual setup remains. See docs/WHATSAPP_EMBEDDED_SIGNUP.md.
   *
   * META_APP_SECRET signs every webhook for numbers connected this way and
   * exchanges the signup code for a token. It never leaves the server.
   */
  META_APP_ID: z.string().optional(),
  META_APP_SECRET: z.string().optional(),
  META_EMBEDDED_SIGNUP_CONFIG_ID: z.string().optional(),
  /** The verify token set on the platform app's webhook in Meta's App Dashboard. */
  META_WEBHOOK_VERIFY_TOKEN: z.string().optional(),

  // ---------------------------------------------------------------------------
  // AI (Phase 4)
  //
  // Only "deepseek" has a client behind it (LlmService). The other three
  // names are the record of an intended future, not working options —
  // selecting one throws LLM_NOT_CONFIGURED rather than silently doing
  // nothing. See docs/DECISIONS.md D19.
  // ---------------------------------------------------------------------------
  LLM_PROVIDER: z.enum(["openai", "gemini", "anthropic", "deepseek"]).default("deepseek"),
  /** Blank = the provider's own recommended default (LlmService resolves it). */
  LLM_MODEL: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  DEEPSEEK_API_KEY: z.string().optional(),
  LLM_MAX_TOKENS: z.coerce.number().int().default(1024),
  LLM_TIMEOUT_MS: z.coerce.number().int().default(20000),
  /**
   * The model that reads photographed invoices. Separate from LLM_MODEL
   * because a text model cannot see images, and reading a page of
   * handwriting takes far longer than a chat reply.
   */
  LLM_VISION_MODEL: z.preprocess((v) => (v === "" ? undefined : v), z.string().default("deepseek-v4-flash-vision-exp")),
  LLM_VISION_TIMEOUT_MS: z.coerce.number().int().default(90000),
});

export type Env = z.infer<typeof envSchema>;

export function validateEnv(raw: Record<string, unknown>): Env {
  const parsed = envSchema.safeParse(raw);

  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  ${i.path.join(".")}: ${i.message}`)
      .join("\n");
    throw new Error(`Invalid environment:\n${issues}\n\nCheck .env against .env.example.`);
  }

  const env = parsed.data;

  // Cross-field rules Zod cannot express field-by-field.
  if (env.WHATSAPP_ENABLED) {
    const missing = (
      [
        "WHATSAPP_PHONE_NUMBER_ID",
        "WHATSAPP_ACCESS_TOKEN",
        "WHATSAPP_VERIFY_TOKEN",
        "WHATSAPP_APP_SECRET",
      ] as const
    ).filter((k) => !env[k]);

    if (missing.length > 0) {
      throw new Error(
        `WHATSAPP_ENABLED=true but these are unset: ${missing.join(", ")}.\n` +
          "Without WHATSAPP_APP_SECRET, webhook signatures cannot be verified and " +
          "anyone who learns the URL can inject messages.",
      );
    }
  }

  // A malformed key must stop boot: discovering it when the first credential is saved is too late.
  if (env.APP_ENCRYPTION_KEY) parseEncryptionKey(env.APP_ENCRYPTION_KEY);

  if (env.MAIL_DRIVER === "smtp" && (!env.SMTP_HOST || !env.MAIL_FROM_ADDRESS)) {
    throw new Error("MAIL_DRIVER=smtp needs SMTP_HOST and MAIL_FROM_ADDRESS.");
  }
  if (env.SMTP_HOST && !env.MAIL_FROM_ADDRESS) {
    throw new Error("SMTP_HOST is set but MAIL_FROM_ADDRESS is not: mail needs a verified sending address.");
  }

  /**
   * Secret hygiene, in EVERY environment.
   *
   * These checks used to run only when `NODE_ENV === "production"`, which meant
   * a staging box — the one most likely to hold real data and be reachable from
   * the internet — was exempt purely because of how it labelled itself. The
   * cost of holding the rule everywhere is that a developer generates two
   * strings once; the cost of not holding it is a shared or placeholder signing
   * key somewhere nobody thought counted.
   */
  if (env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) {
    throw new Error(
      "JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must differ: sharing them lets " +
        "an access token be replayed as a refresh token.",
    );
  }

  for (const [name, value] of [
    ["JWT_ACCESS_SECRET", env.JWT_ACCESS_SECRET],
    ["JWT_REFRESH_SECRET", env.JWT_REFRESH_SECRET],
  ] as const) {
    /**
     * Length alone is not entropy: a 32-character run of one letter satisfies
     * `min(32)`. Counting distinct characters is a crude floor, but it catches
     * the real failure — somebody padding a string to get past the validator.
     * Enforced everywhere, because a weak key is weak wherever it runs.
     */
    if (new Set(value).size < 12) {
      throw new Error(
        `${name} is not random enough. Generate one with: openssl rand -base64 48`,
      );
    }

    /**
     * The placeholder check stays production-only, and BOTH secrets are now
     * inspected — previously only the access secret was, so a refresh secret
     * left as `change-me-…` booted cleanly in production.
     *
     * Development keeps the placeholders on purpose: a fresh clone should run
     * `pnpm dev` without a key-generation ritual, and a dev database holds
     * nothing worth signing for.
     */
    if (env.NODE_ENV === "production" && value.includes("change-me")) {
      throw new Error(`${name} still holds its .env.example placeholder value.`);
    }
  }

  if (env.NODE_ENV === "production" && env.STOREFRONT_DEV_PAYMENTS) {
    throw new Error(
      "STOREFRONT_DEV_PAYMENTS=true in production would let any shopper mark " +
        "their own card payment as paid.",
    );
  }

  return env;
}

/** Typed accessor. Prefer this over `process.env` anywhere in the app. */
export const configuration = () => validateEnv(process.env);
