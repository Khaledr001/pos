import { resolveDraftSettings } from "@devsfleet/shared-types";
import { AppError, ERROR_CODES } from "@devsfleet/shared-utils";
import {
  applyDecorators,
  type CanActivate,
  type ExecutionContext,
  Injectable,
  SetMetadata,
  UseGuards,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import { RequestContext, type StorefrontScope } from "../../../common/context/request-context.js";
import { Public } from "../../../common/decorators/index.js";
import { TenantDatabase } from "../../../database/tenant-database.service.js";
import { readCookie, SHOPPER_ACCESS_COOKIE, storefrontHost } from "./cookies.js";
import { assertSiteFeature, type SiteFeatureKey } from "./site-features.js";
import { PREVIEW_HEADER, PreviewTokens } from "./preview-tokens.service.js";
import { ShopperTokens } from "./shopper-tokens.service.js";
import { StorefrontResolver } from "./storefront-resolver.service.js";

const REQUIRE_SHOPPER_KEY = "storefront:requireShopper";
/** Exported for the spec that pins which routes need which feature. */
export const REQUIRE_FEATURE_KEY = "storefront:requireFeature";

/**
 * Puts a storefront request into its tenant.
 *
 * Runs after the global guards: JwtAuthGuard has already let the route
 * through as `@Public()`, PermissionsGuard has nothing to check. This is where
 * the request acquires its tenant — from the host, never from the body — and,
 * if the shopper's cookie verifies, its shopper.
 *
 * An unverifiable shopper cookie is ignored rather than refused: an expired
 * access token on a product page is a guest, not an error. Only a route marked
 * `@RequireShopper()` turns "no shopper" into a 401.
 */
@Injectable()
export class StorefrontGuard implements CanActivate {
  constructor(
    private readonly resolver: StorefrontResolver,
    private readonly tokens: ShopperTokens,
    private readonly reflector: Reflector,
    private readonly previews: PreviewTokens,
    private readonly db: TenantDatabase,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();

    const previewHeader = request.headers[PREVIEW_HEADER];
    const previewToken = typeof previewHeader === "string" ? previewHeader : undefined;
    const host = storefrontHost(request);

    const live = await this.resolver.resolve(host);
    const found = live ?? (previewToken ? await this.resolver.resolveForPreview(host) : null);
    if (!found) {
      throw new AppError(ERROR_CODES.STOREFRONT_NOT_FOUND, "No online store is set up at this address.");
    }
    const storefront = await this.withPreview(found, previewToken);
    // A shop that is not open yet is reachable only AS a preview: a token
    // that fails to verify must not open it to the public.
    if (!live && !storefront.preview) {
      throw new AppError(ERROR_CODES.STOREFRONT_NOT_FOUND, "No online store is set up at this address.");
    }
    RequestContext.setStorefront(storefront);

    // Before anything about the shopper: a feature the site does not run is
    // refused for everyone, signed in or not. Class-level and handler-level
    // requirements add up.
    const features = this.reflector.getAllAndMerge<SiteFeatureKey[]>(REQUIRE_FEATURE_KEY, [context.getHandler(), context.getClass()]);
    if (features?.length) assertSiteFeature(...features);

    const token = readCookie(request, SHOPPER_ACCESS_COOKIE);
    const shopper = token ? await this.tokens.verifyAccess(token) : null;
    if (shopper && shopper.tenantId === storefront.tenantId) {
      RequestContext.setShopper({ accountId: shopper.accountId, customerId: shopper.customerId });
    }

    const required = this.reflector.getAllAndOverride<boolean>(REQUIRE_SHOPPER_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (required && !RequestContext.get()?.shopper) {
      throw new AppError(ERROR_CODES.SHOPPER_AUTH_REQUIRED, "Sign in to continue.");
    }
    return true;
  }

  /**
   * The store as its preview token asks to see it: the draft look over the
   * live settings. Anything short of a valid token for THIS storefront is
   * ignored, not refused, so a stale preview cookie shows the live shop.
   *
   * Returns a copy: the resolver's scope is cached and shared by every
   * visitor, and a preview must never leak into it.
   */
  private async withPreview(storefront: StorefrontScope, token: string | undefined): Promise<StorefrontScope> {
    if (!token) return storefront;
    const preview = await this.previews.verify(token);
    if (!preview || preview.tenantId !== storefront.tenantId || preview.storefrontId !== storefront.id) return storefront;
    const row = await this.db.runAs(storefront.tenantId, (tx) => tx.query.storefrontDrafts.findFirst({ columns: { settings: true } }));
    const draft = row ? resolveDraftSettings(row.settings) : null;
    return {
      ...storefront,
      // The look's blocks only: drafted pages are not settings, and ride along separately.
      settings: draft ? { ...storefront.settings, theme: draft.theme, homeSections: draft.homeSections, navigation: draft.navigation } : storefront.settings,
      preview: { expiresAt: preview.expiresAt, pages: draft?.pages ?? {} },
    };
  }
}

/**
 * Every storefront controller carries this, at class level.
 *
 * `@Public()` here does not mean unauthenticated data access: it means "not a
 * staff route". The tenant comes from StorefrontGuard, and every query still
 * runs under RLS through `db.run()`.
 */
export const StorefrontRoute = () => applyDecorators(Public(), UseGuards(StorefrontGuard));

/**
 * The route belongs to a part of the platform the site may not run
 * (`cart`, `checkout`, `accounts`, `products`, …). Enforced by the guard, so a
 * hidden menu item in the storefront is never the only thing stopping a request.
 */
export const RequireSiteFeature = (...features: SiteFeatureKey[]) => SetMetadata(REQUIRE_FEATURE_KEY, features);

/** The route needs a signed-in shopper. */
export const RequireShopper = () => SetMetadata(REQUIRE_SHOPPER_KEY, true);

/** The signed-in shopper, or throw. For services behind `@RequireShopper()`. */
export function requireShopper(): { accountId: string; customerId: string } {
  const shopper = RequestContext.get()?.shopper;
  if (!shopper) throw new AppError(ERROR_CODES.SHOPPER_AUTH_REQUIRED, "Sign in to continue.");
  return shopper;
}

export function currentShopper(): { accountId: string; customerId: string } | undefined {
  return RequestContext.get()?.shopper;
}
