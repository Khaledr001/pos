import type { AuthenticatedUser, PageDraft, StorefrontSettings, TenantSettings } from "@devsfleet/shared-types";
import { AsyncLocalStorage } from "node:async_hooks";
import type { DomainEvent } from "../events/domain-events.js";

/**
 * Per-request state, carried through the call stack without threading it
 * through every signature.
 *
 * AsyncLocalStorage rather than NestJS request-scoped providers: a
 * request-scoped provider forces Nest to rebuild that provider's entire
 * dependency subtree on every request, which on a hot sync endpoint is real
 * cost. ALS gives the same ambient access for free, and works from places DI
 * does not reach — a repository helper, a pino formatter, an error filter.
 *
 * Populated by RequestContextMiddleware (requestId) and JwtAuthGuard (user).
 */
/** The storefront a request's host resolved to, with the settings it runs on. */
export interface StorefrontScope {
  id: string;
  tenantId: string;
  name: string;
  /** The shop's public origin — see StorefrontSettings.siteUrl. */
  siteUrl: string;
  settings: StorefrontSettings;
  tenantName: string;
  tenantSettings: TenantSettings;
  /**
   * Set when a valid preview token came with the request: `settings` then
   * carries the store's DRAFT look (theme, home sections, menus) instead of
   * the published one. Operational settings are always the live ones.
   */
  preview?: {
    expiresAt: Date;
    /** Custom pages' drafted designs, by page id; a page not here shows as it is live. */
    pages: Record<string, PageDraft>;
  };
}

export interface RequestContextStore {
  requestId: string;
  /** Set once the request is authenticated. Absent on public routes. */
  user?: AuthenticatedUser;
  /** Convenience mirror of user.tenantId, so DB helpers need not unwrap. */
  tenantId?: string;
  /** The branch this request acts on: an explicit override, or the user's own. */
  branchId?: string | null;
  ipAddress?: string;
  /** Mirrored from the token so plan checks need no lookup. */
  trialEndsAt?: Date | null;
  startedAt: number;
  /**
   * Domain events recorded during this request, awaiting dispatch.
   *
   * Written by DomainEvents.record(), drained by DomainEventsInterceptor after
   * the handler resolves — see common/events/domain-events.ts. Lives here
   * rather than in a store of its own because this ALS already spans the full
   * request (opened by the middleware, before the guards), so nothing needs to
   * separately "enter" a second context for it to propagate correctly.
   */
  events?: DomainEvent[];
  /**
   * Set on storefront routes, which have no staff user: the storefront the
   * request's host resolved to. It also supplies `tenantId`, so
   * TenantDatabase.run() scopes a shopper's queries exactly as it scopes a
   * cashier's.
   */
  storefront?: StorefrontScope;
  /** A signed-in shopper on a storefront route. Never set alongside `user`. */
  shopper?: { accountId: string; customerId: string };
}

const storage = new AsyncLocalStorage<RequestContextStore>();

export const RequestContext = {
  /** Run `fn` with a fresh store. Called once per request, by the middleware. */
  run<T>(store: RequestContextStore, fn: () => T): T {
    return storage.run(store, fn);
  },

  /** The active store, or undefined outside a request (a cron job, boot). */
  get(): RequestContextStore | undefined {
    return storage.getStore();
  },

  /**
   * The tenant this request belongs to.
   *
   * Throws rather than returning undefined: a database call without tenant
   * scope is a security bug, and it must fail here — loudly, at the call site —
   * rather than silently returning an empty result set that looks like "no
   * data" to whoever is reading the screen.
   */
  requireTenantId(): string {
    const tenantId = storage.getStore()?.tenantId;
    if (!tenantId) {
      throw new Error(
        "No tenant in the request context. Either the route is @Public() and " +
          "should not be touching tenant data, or it is running outside a " +
          "request and should use withPlatformAdmin() explicitly.",
      );
    }
    return tenantId;
  },

  requireUser(): AuthenticatedUser {
    const user = storage.getStore()?.user;
    if (!user) throw new Error("No authenticated user in the request context.");
    return user;
  },

  get requestId(): string {
    return storage.getStore()?.requestId ?? "no-request-context";
  },

  /** Attach the authenticated principal. Called by JwtAuthGuard. */
  setUser(user: AuthenticatedUser): void {
    const store = storage.getStore();
    if (!store) return;
    store.user = user;
    store.tenantId = user.tenantId ?? undefined;
    store.branchId = user.branchId;
    store.trialEndsAt = user.trialEndsAt ? new Date(user.trialEndsAt) : null;
  },

  /**
   * Scope the request to a storefront's tenant. Called by StorefrontGuard
   * after the host has been resolved — the storefront equivalent of setUser.
   */
  setStorefront(storefront: StorefrontScope): void {
    const store = storage.getStore();
    if (!store) return;
    store.storefront = storefront;
    store.tenantId = storefront.tenantId;
  },

  setShopper(shopper: { accountId: string; customerId: string } | undefined): void {
    const store = storage.getStore();
    if (store) store.shopper = shopper;
  },

  /** The storefront this request is on. Throws off a storefront route — a bug, not a 404. */
  requireStorefront(): StorefrontScope {
    const storefront = storage.getStore()?.storefront;
    if (!storefront) throw new Error("No storefront in the request context. Is StorefrontGuard on this route?");
    return storefront;
  },

  /** Narrow the request to one branch, after the guard has authorised it. */
  setBranchId(branchId: string | null): void {
    const store = storage.getStore();
    if (store) store.branchId = branchId;
  },
};
