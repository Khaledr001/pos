import { and, desc, eq, inArray, not, schema, sql, type Transaction } from "@devsfleet/db";
import {
  DRAFT_SETTINGS_KEYS,
  MAX_SETTINGS_VERSIONS,
  draftBlocks,
  resolveDraftSettings,
  resolvePlan,
  resolveStorefrontSettings,
  type StorefrontDraftSettings,
} from "@devsfleet/shared-types";
import { AppError, ERROR_CODES } from "@devsfleet/shared-utils";
import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Env } from "../../../config/env.js";
import { RequestContext } from "../../../common/context/request-context.js";
import { TenantDatabase } from "../../../database/tenant-database.service.js";
import { PreviewTokens } from "../context/preview-tokens.service.js";
import { StorefrontResolver } from "../context/storefront-resolver.service.js";
import { assertThemeChangeAllowed, mergeAppearance, sameValue, type AppearancePatch } from "./appearance-merge.js";

/**
 * The storefront's unpublished look, and the history of published ones.
 *
 * Staff edit a draft (theme, home sections, menus), see it on their real shop
 * through a preview token, then publish. Shoppers never see a draft: the live
 * settings change only on publish, in one transaction that also records the
 * version, so "what was live at 3pm yesterday" always has an answer.
 */
@Injectable()
export class DraftService {
  private readonly baseDomain: string | null;

  constructor(
    private readonly db: TenantDatabase,
    private readonly resolver: StorefrontResolver,
    private readonly previews: PreviewTokens,
    config: ConfigService<Env, true>,
  ) {
    this.baseDomain = config.get("STOREFRONT_BASE_DOMAIN", { infer: true }) ?? null;
  }

  async get() {
    return this.db.run((tx) => this.overview(tx));
  }

  /** Save into the draft, starting one from the live look if there is none. */
  async update(patch: AppearancePatch) {
    const tenantId = RequestContext.requireTenantId();
    const userId = RequestContext.get()?.user?.id ?? null;
    return this.db.run(async (tx) => {
      const storefront = await requireStorefront(tx);
      const existing = await tx.query.storefrontDrafts.findFirst();
      const base = existing ? resolveDraftSettings(existing.settings) : draftBlocks(resolveStorefrontSettings(storefront.settings));
      const settings = mergeAppearance(base, patch);
      await tx
        .insert(schema.storefrontDrafts)
        .values({ tenantId, storefrontId: storefront.id, settings, updatedBy: userId })
        .onConflictDoUpdate({
          target: schema.storefrontDrafts.storefrontId,
          set: { settings, updatedBy: userId, updatedAt: new Date() },
        });
      return this.overview(tx);
    });
  }

  async discard() {
    return this.db.run(async (tx) => {
      await tx.delete(schema.storefrontDrafts);
      return this.overview(tx);
    });
  }

  /**
   * Draft → live, as one transaction: the settings, a version row, the
   * pruning and the draft's removal commit together or not at all.
   */
  async publish() {
    const tenantId = RequestContext.requireTenantId();
    const userId = RequestContext.get()?.user?.id ?? null;
    const result = await this.db.run(async (tx) => {
      const storefront = await requireStorefront(tx);
      const row = await tx.query.storefrontDrafts.findFirst();
      if (!row) throw new AppError(ERROR_CODES.VALIDATION_FAILED, "There are no unpublished changes.");

      const current = resolveStorefrontSettings(storefront.settings);
      const draft = resolveDraftSettings(row.settings);
      await assertThemeChangeAllowed(tx, current.theme, draft.theme);

      // The look the shop had before its first publish is kept too, so the
      // very first publish can also be undone.
      const anyVersion = await tx.query.storefrontSettingsVersions.findFirst({ columns: { id: true } });
      if (!anyVersion) {
        await tx.insert(schema.storefrontSettingsVersions).values({
          tenantId,
          storefrontId: storefront.id,
          settings: draftBlocks(current),
          label: "Before first publish",
          publishedBy: null,
          // Both rows are written in one transaction, where now() is one instant;
          // a second earlier keeps "before" before "published" in the history.
          createdAt: sql`now() - interval '1 second'`,
        });
      }

      await tx.update(schema.storefronts).set({ settings: { ...current, ...draft } }).where(eq(schema.storefronts.id, storefront.id));
      await tx.insert(schema.storefrontSettingsVersions).values({
        tenantId,
        storefrontId: storefront.id,
        settings: draft,
        label: "Published",
        publishedBy: userId,
      });
      await tx.delete(schema.storefrontDrafts).where(eq(schema.storefrontDrafts.id, row.id));
      await this.prune(tx, storefront.id);
      return this.overview(tx);
    });
    // Shoppers see it within the resolver's cache window; the revalidation
    // job picks up `storefronts.updated_at` and refreshes cached pages.
    this.resolver.invalidateTenant(tenantId);
    return result;
  }

  async versions() {
    return this.db.run(async (tx) => {
      const rows = await tx
        .select({
          id: schema.storefrontSettingsVersions.id,
          label: schema.storefrontSettingsVersions.label,
          createdAt: schema.storefrontSettingsVersions.createdAt,
          publishedBy: schema.users.name,
          settings: schema.storefrontSettingsVersions.settings,
        })
        .from(schema.storefrontSettingsVersions)
        .leftJoin(schema.users, eq(schema.users.id, schema.storefrontSettingsVersions.publishedBy))
        .orderBy(desc(schema.storefrontSettingsVersions.createdAt))
        .limit(MAX_SETTINGS_VERSIONS);
      return rows.map(({ settings, ...row }) => {
        const resolved = resolveDraftSettings(settings);
        return { ...row, themeId: resolved.theme.id, preset: resolved.theme.preset, sections: resolved.homeSections.length };
      });
    });
  }

  /** A version back into the DRAFT, to be previewed and published like any other change. */
  async restore(versionId: string) {
    const tenantId = RequestContext.requireTenantId();
    const userId = RequestContext.get()?.user?.id ?? null;
    return this.db.run(async (tx) => {
      const storefront = await requireStorefront(tx);
      const version = await tx.query.storefrontSettingsVersions.findFirst({ where: (t, { eq: e }) => e(t.id, versionId) });
      if (!version) throw new AppError(ERROR_CODES.NOT_FOUND, "That version no longer exists.");
      const settings = resolveDraftSettings(version.settings);
      await tx
        .insert(schema.storefrontDrafts)
        .values({ tenantId, storefrontId: storefront.id, settings, updatedBy: userId })
        .onConflictDoUpdate({
          target: schema.storefrontDrafts.storefrontId,
          set: { settings, updatedBy: userId, updatedAt: new Date() },
        });
      return this.overview(tx);
    });
  }

  /**
   * A link that opens the shop showing this draft. The token is short-lived;
   * the editor asks for a new one before it runs out.
   */
  async previewLink(path: string) {
    const tenantId = RequestContext.requireTenantId();
    // Staff may preview a shop that is not open yet: designing it first is the point.
    const scope = await this.resolver.forTenant(tenantId, { evenIfDark: true });
    if (!scope) throw new AppError(ERROR_CODES.STOREFRONT_NOT_FOUND, "Set up the online store first.");
    const domains = await this.db.run((tx) => tx.query.storefrontDomains.findMany({ columns: { domain: true, isPrimary: true } }));
    const origin = previewOrigin({ siteUrl: scope.settings.siteUrl, domains, baseDomain: this.baseDomain });
    if (!origin) throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Add a domain to the online store before previewing it.");
    const { token, expiresAt } = await this.previews.issue(tenantId, scope.id);
    const url = `${origin}/api/preview?${new URLSearchParams({ token, path })}`;
    return { url, origin, expiresAt };
  }

  // ---------------------------------------------------------------------------

  private async overview(tx: Transaction) {
    const storefront = await requireStorefront(tx);
    const live = resolveStorefrontSettings(storefront.settings);
    const liveBlocks = draftBlocks(live);
    const [row, tenant] = await Promise.all([
      tx.query.storefrontDrafts.findFirst(),
      tx.query.tenants.findFirst({ columns: { planId: true } }),
    ]);
    const draft = row ? resolveDraftSettings(row.settings) : liveBlocks;
    const changed = DRAFT_SETTINGS_KEYS.filter((key) => !sameValue(draft[key], liveBlocks[key]));
    return {
      storefront: { id: storefront.id, name: live.displayName ?? storefront.name, isActive: storefront.isActive },
      site: live.site,
      draft,
      /** Which blocks differ from what shoppers see; empty means publishing would change nothing. */
      changed,
      hasDraft: !!row,
      updatedAt: row?.updatedAt ?? null,
      premiumThemes: resolvePlan(tenant?.planId).features.premiumThemes,
    };
  }

  private async prune(tx: Transaction, storefrontId: string): Promise<void> {
    const keep = await tx
      .select({ id: schema.storefrontSettingsVersions.id })
      .from(schema.storefrontSettingsVersions)
      .where(eq(schema.storefrontSettingsVersions.storefrontId, storefrontId))
      .orderBy(desc(schema.storefrontSettingsVersions.createdAt))
      .limit(MAX_SETTINGS_VERSIONS);
    if (keep.length < MAX_SETTINGS_VERSIONS) return;
    await tx.delete(schema.storefrontSettingsVersions).where(
      and(
        eq(schema.storefrontSettingsVersions.storefrontId, storefrontId),
        not(
          inArray(
            schema.storefrontSettingsVersions.id,
            keep.map((k) => k.id),
          ),
        ),
      ),
    );
  }
}

async function requireStorefront(tx: Transaction) {
  const storefront = await tx.query.storefronts.findFirst();
  if (!storefront) throw new AppError(ERROR_CODES.STOREFRONT_NOT_FOUND, "Set up the online store first.");
  return storefront;
}

/**
 * Where OUR storefront serves this shop, for a preview.
 *
 * Not simply the shop's public address (`siteUrl`): a headless tenant points
 * that at its own front end (an agency site, the lighting showcase), which
 * neither renders themes nor knows what a preview token is. So the address is
 * only used when its host is one of the shop's registered domains, which this
 * deployment answers on. Otherwise the platform subdomain
 * (`<shop>.<STOREFRONT_BASE_DOMAIN>`) is preferred, since the platform always
 * serves it, then the primary domain.
 *
 * Locally a domain like `localhost` or `shop.localhost` is the storefront dev
 * server, plain http on :3002.
 */
export function previewOrigin(input: {
  siteUrl?: string | null;
  domains: { domain: string; isPrimary: boolean }[];
  baseDomain: string | null;
}): string | null {
  const hosts = new Set(input.domains.map((d) => d.domain.toLowerCase()));
  const local = (host: string) => host === "localhost" || host === "127.0.0.1" || host.endsWith(".localhost");

  if (input.siteUrl) {
    try {
      const url = new URL(input.siteUrl);
      if (hosts.has(url.hostname.toLowerCase())) {
        if (local(url.hostname) && url.protocol === "https:" && !url.port) return `http://${url.hostname}:3002`;
        return url.origin;
      }
    } catch {
      // An unparseable address says nothing about where the shop is; fall through to its domains.
    }
  }

  const platform = input.baseDomain ? input.domains.find((d) => d.domain.endsWith(`.${input.baseDomain}`)) : undefined;
  const chosen = platform ?? input.domains.find((d) => d.isPrimary) ?? input.domains[0];
  if (!chosen) return null;
  return local(chosen.domain) ? `http://${chosen.domain}:3002` : `https://${chosen.domain}`;
}

export type DraftOverview = Awaited<ReturnType<DraftService["get"]>>;
export type { StorefrontDraftSettings };
