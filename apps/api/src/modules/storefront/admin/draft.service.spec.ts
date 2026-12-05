import { schema } from "@devsfleet/db";
import { DEFAULT_STOREFRONT_SETTINGS, switchTheme, type StorefrontDraftSettings, type StorefrontSettings } from "@devsfleet/shared-types";
import { ERROR_CODES } from "@devsfleet/shared-utils";
import { describe, expect, it, vi } from "vitest";
import { RequestContext } from "../../../common/context/request-context.js";
import type { TenantDatabase } from "../../../database/tenant-database.service.js";
import type { PreviewTokens } from "../context/preview-tokens.service.js";
import type { StorefrontResolver } from "../context/storefront-resolver.service.js";
import { DraftService, previewOrigin } from "./draft.service.js";

interface PageRow {
  id: string;
  slug: string;
  title: string;
  kind: string;
  isPublished: boolean;
  sections: unknown[] | null;
  layout: "standard" | "full";
}

interface Seed {
  pages?: PageRow[];
  live?: Partial<StorefrontSettings>;
  draft?: StorefrontDraftSettings;
  planId?: string;
  versions?: number;
}

/** The service over a fake transaction holding one storefront, its draft and its versions. */
function setup(seed: Seed = {}) {
  const state = {
    live: { ...DEFAULT_STOREFRONT_SETTINGS, ...seed.live } as StorefrontSettings,
    draft: seed.draft ? { id: "draft-1", settings: seed.draft as unknown, updatedAt: new Date() } : undefined,
    versions: Array.from({ length: seed.versions ?? 0 }, (_, i) => ({ id: `v${i}`, label: "Published", settings: {} as unknown })),
    pages: seed.pages ?? [],
  };

  const tx = {
    query: {
      storefronts: { findFirst: async () => ({ id: "sf-1", name: "Shop", isActive: true, settings: state.live }) },
      tenants: { findFirst: async () => ({ planId: seed.planId ?? "pro" }) },
      storefrontDrafts: { findFirst: async () => state.draft },
      storefrontDomains: { findMany: async () => [{ domain: "shop.example.ae", isPrimary: true }] },
      // The fake ignores filters: the service filters what it needs from the rows it is given.
      storefrontPages: { findMany: async () => state.pages },
      storefrontSettingsVersions: {
        findFirst: async (arg?: { where?: unknown }) => (arg?.where ? state.versions.find((v) => v.id === "v-restore") : state.versions[0]),
      },
    },
    insert: (table: unknown) => ({
      values: (v: Record<string, unknown>) => {
        if (table === schema.storefrontSettingsVersions) state.versions.unshift({ id: `v${state.versions.length}`, label: String(v.label), settings: v.settings });
        return {
          onConflictDoUpdate: async () => {
            if (table === schema.storefrontDrafts) state.draft = { id: "draft-1", settings: v.settings, updatedAt: new Date() };
          },
        };
      },
    }),
    update: (table: unknown) => ({
      set: (v: Record<string, unknown>) => ({
        where: async () => {
          if (table === schema.storefronts) state.live = v.settings as StorefrontSettings;
          // The fake has one page per test that publishes; update it.
          if (table === schema.storefrontPages) state.pages = state.pages.map((p) => ({ ...p, ...(v as Partial<PageRow>) }));
        },
      }),
    }),
    delete: (table: unknown) => {
      const clear = () => {
        if (table === schema.storefrontDrafts) state.draft = undefined;
      };
      const op = Promise.resolve().then(clear);
      return Object.assign(op, { where: async () => clear() });
    },
    // prune() reads the newest ids; fewer than the cap means nothing to delete.
    select: () => ({ from: () => ({ where: () => ({ orderBy: () => ({ limit: async () => [] }) }) }) }),
  };

  const db = { run: async (fn: (t: unknown) => unknown) => fn(tx) } as unknown as TenantDatabase;
  const resolver = {
    invalidateTenant: vi.fn(),
    forTenant: vi.fn(async () => ({ id: "sf-1", siteUrl: "https://shop.example.ae", settings: { siteUrl: undefined } })),
  } as unknown as StorefrontResolver;
  const previews = { issue: vi.fn(async () => ({ token: "tok", expiresAt: new Date() })) } as unknown as PreviewTokens;
  const config = { get: () => "devsfleet.com" } as never;
  const service = new DraftService(db, resolver, previews, config);
  const asStaff = <T>(fn: () => Promise<T>) =>
    RequestContext.run({ requestId: "t", startedAt: Date.now(), tenantId: "tenant-1", user: { id: "user-1" } as never }, fn);
  return { service, state, resolver, previews, asStaff };
}

describe("DraftService", () => {
  it("starts a draft from the live look and changes nothing a shopper sees", async () => {
    const { service, state, asStaff } = setup();
    const out = await asStaff(() => service.update({ theme: { colors: { accent: "#123456" } } }));
    expect(state.draft).toBeDefined();
    expect(out.draft.theme.colors.accent).toBe("#123456");
    // The rest of the colours came from live, not from nowhere.
    expect(out.draft.theme.colors.ink).toBe(DEFAULT_STOREFRONT_SETTINGS.theme.colors.ink);
    expect(state.live.theme.colors.accent).toBe(DEFAULT_STOREFRONT_SETTINGS.theme.colors.accent);
    expect(out.changed).toEqual(["theme"]);
  });

  it("reports no changes when there is no draft", async () => {
    const { service, asStaff } = setup();
    const out = await asStaff(() => service.get());
    expect(out.hasDraft).toBe(false);
    expect(out.changed).toEqual([]);
  });

  it("publishes the draft into live, records the version and clears the draft", async () => {
    const { service, state, resolver, asStaff } = setup({ versions: 1 });
    await asStaff(() => service.update({ navigation: { footerNote: "Open 7 days" } }));
    const out = await asStaff(() => service.publish());
    expect(state.live.navigation.footerNote).toBe("Open 7 days");
    expect(state.draft).toBeUndefined();
    expect(state.versions[0]?.label).toBe("Published");
    expect(out.hasDraft).toBe(false);
    expect(resolver.invalidateTenant).toHaveBeenCalledWith("tenant-1");
  });

  it("keeps the look from before the very first publish, so it can be undone too", async () => {
    const { service, state, asStaff } = setup();
    await asStaff(() => service.update({ navigation: { footerNote: "New" } }));
    await asStaff(() => service.publish());
    expect(state.versions.map((v) => v.label)).toEqual(["Published", "Before first publish"]);
  });

  it("never touches operational settings: publishing a look leaves checkout alone", async () => {
    const live = { checkout: { ...DEFAULT_STOREFRONT_SETTINGS.checkout, deliveryVariantId: "v-delivery" } };
    const { service, state, asStaff } = setup({ live });
    await asStaff(() => service.update({ theme: { colors: { accent: "#123456" } } }));
    await asStaff(() => service.publish());
    expect(state.live.checkout.deliveryVariantId).toBe("v-delivery");
  });

  it("refuses to publish when there is nothing to publish", async () => {
    const { service, asStaff } = setup();
    await expect(asStaff(() => service.publish())).rejects.toMatchObject({ code: ERROR_CODES.VALIDATION_FAILED });
  });

  it("refuses to publish a premium theme on a plan without it", async () => {
    const draft = { ...draftOf(DEFAULT_STOREFRONT_SETTINGS), theme: switchTheme(DEFAULT_STOREFRONT_SETTINGS.theme, "atelier") };
    const { service, state, asStaff } = setup({ draft, planId: "starter" });
    await expect(asStaff(() => service.publish())).rejects.toMatchObject({ code: ERROR_CODES.PLAN_LIMIT_EXCEEDED });
    expect(state.live.theme.id).toBe("foundry");
  });

  it("publishes a premium theme on a plan that includes it", async () => {
    const draft = { ...draftOf(DEFAULT_STOREFRONT_SETTINGS), theme: switchTheme(DEFAULT_STOREFRONT_SETTINGS.theme, "atelier") };
    const { service, state, asStaff } = setup({ draft, planId: "pro" });
    await asStaff(() => service.publish());
    expect(state.live.theme.id).toBe("atelier");
  });

  it("after a downgrade, still publishes content on the premium theme already live", async () => {
    const theme = switchTheme(DEFAULT_STOREFRONT_SETTINGS.theme, "atelier");
    const live = { theme };
    const draft = { theme, homeSections: [], navigation: { ...DEFAULT_STOREFRONT_SETTINGS.navigation, footerNote: "Sale" } };
    const { service, state, asStaff } = setup({ live, draft, planId: "starter" });
    await asStaff(() => service.publish());
    expect(state.live.navigation.footerNote).toBe("Sale");
  });

  it("after a downgrade, refuses to restyle the premium theme already live", async () => {
    const theme = switchTheme(DEFAULT_STOREFRONT_SETTINGS.theme, "atelier");
    const draft = { ...draftOf(DEFAULT_STOREFRONT_SETTINGS), theme: { ...theme, colors: { ...theme.colors, accent: "#000000" } } };
    const { service, asStaff } = setup({ live: { theme }, draft, planId: "starter" });
    await expect(asStaff(() => service.publish())).rejects.toMatchObject({ code: ERROR_CODES.PLAN_LIMIT_EXCEEDED });
  });

  it("previews a premium theme on any plan: saving the draft is never refused", async () => {
    const { service, asStaff } = setup({ planId: "starter" });
    const out = await asStaff(() => service.update({ theme: { id: "atelier" } }));
    expect(out.draft.theme.id).toBe("atelier");
    expect(out.premiumThemes).toBe(false);
  });

  it("restores a version into the draft, not straight to live", async () => {
    const { service, state, asStaff } = setup();
    state.versions.push({ id: "v-restore", label: "Published", settings: { navigation: { footerNote: "Old note" } } });
    const out = await asStaff(() => service.restore("v-restore"));
    expect(out.draft.navigation.footerNote).toBe("Old note");
    expect(state.live.navigation.footerNote).toBe(DEFAULT_STOREFRONT_SETTINGS.navigation.footerNote);
  });

  it("builds a preview link on the shop's own origin, carrying only a path", async () => {
    const { service, asStaff } = setup();
    const out = await asStaff(() => service.previewLink("/category/paint"));
    const url = new URL(out.url);
    expect(url.origin).toBe("https://shop.example.ae");
    expect(url.pathname).toBe("/api/preview");
    expect(url.searchParams.get("token")).toBe("tok");
    expect(url.searchParams.get("path")).toBe("/category/paint");
  });
});

describe("DraftService pages", () => {
  const about = (over: Partial<PageRow> = {}): PageRow => ({
    id: "11111111-1111-4111-8111-111111111111",
    slug: "about",
    title: "About us",
    kind: "page",
    isPublished: true,
    sections: [{ id: "rt", type: "rich_text", enabled: true, settings: { title: "Live" } }],
    layout: "full",
    ...over,
  });
  const drafted = [{ id: "rt", type: "rich_text", enabled: true, settings: { title: "Draft" } }] as never;

  it("lists every sections page, and text pages apart", async () => {
    const text = about({ id: "22222222-2222-4222-8222-222222222222", slug: "terms", title: "Terms", sections: null });
    const { service, asStaff } = setup({ pages: [about(), text] });
    const out = await asStaff(() => service.get());
    expect(out.pages.map((p) => p.slug)).toEqual(["about"]);
    expect(out.textPages.map((p) => p.slug)).toEqual(["terms"]);
  });

  it("saves a page's design into the draft and leaves the live page alone", async () => {
    const page = about();
    const { service, state, asStaff } = setup({ pages: [page] });
    const out = await asStaff(() => service.update({ pages: { [page.id]: { sections: drafted, layout: "standard" } } }));
    expect(out.changed).toEqual(["pages"]);
    expect(out.pages[0]).toMatchObject({ changed: true, layout: "standard" });
    expect((state.pages[0]!.sections as { settings: { title: string } }[])[0]!.settings.title).toBe("Live");
  });

  it("refuses to draft a guide: it is an article, not a designed page", async () => {
    const guide = about({ kind: "blog", sections: null });
    const { service, asStaff } = setup({ pages: [guide] });
    await expect(asStaff(() => service.update({ pages: { [guide.id]: { sections: drafted, layout: "full" } } }))).rejects.toMatchObject({
      code: ERROR_CODES.VALIDATION_FAILED,
    });
  });

  it("turns a text page into a sections page in the draft, and on publish", async () => {
    const page = about({ sections: null, layout: "standard" });
    const { service, state, asStaff } = setup({ pages: [page] });
    const out = await asStaff(() => service.update({ pages: { [page.id]: { sections: drafted, layout: "standard" } } }));
    expect(out.pages[0]).toMatchObject({ converted: true, changed: true });
    expect(out.textPages).toEqual([]);
    expect(state.pages[0]!.sections).toBeNull();
    await asStaff(() => service.publish());
    expect(state.pages[0]!.sections).toEqual(drafted);
  });

  it("refuses a page that does not exist", async () => {
    const { service, asStaff } = setup({ pages: [] });
    await expect(
      asStaff(() => service.update({ pages: { "33333333-3333-4333-8333-333333333333": { sections: drafted, layout: "full" } } })),
    ).rejects.toMatchObject({ code: ERROR_CODES.NOT_FOUND });
  });

  it("publishes a drafted page into its own row, never into the settings", async () => {
    const page = about();
    const { service, state, asStaff } = setup({ pages: [page] });
    await asStaff(() => service.update({ pages: { [page.id]: { sections: drafted, layout: "standard" } } }));
    await asStaff(() => service.publish());
    expect((state.pages[0]!.sections as { settings: { title: string } }[])[0]!.settings.title).toBe("Draft");
    expect(state.pages[0]!.layout).toBe("standard");
    expect((state.live as unknown as { pages?: unknown }).pages).toBeUndefined();
  });

  it("keeps the page as it was before the first publish, so that can be undone too", async () => {
    const page = about();
    const { service, state, asStaff } = setup({ pages: [page] });
    await asStaff(() => service.update({ pages: { [page.id]: { sections: drafted, layout: "standard" } } }));
    await asStaff(() => service.publish());
    const before = state.versions.find((v) => v.label === "Before first publish")!;
    expect((before.settings as { pages: Record<string, { layout: string }> }).pages[page.id]!.layout).toBe("full");
  });
});

describe("previewOrigin", () => {
  const primary = (domain: string) => ({ domain, isPrimary: true });
  const other = (domain: string) => ({ domain, isPrimary: false });

  it("uses the shop's own address when this deployment serves that host", () => {
    expect(previewOrigin({ siteUrl: "https://shop.example.ae/", domains: [primary("shop.example.ae")], baseDomain: null })).toBe("https://shop.example.ae");
    expect(previewOrigin({ siteUrl: "http://localhost:3002", domains: [primary("localhost")], baseDomain: null })).toBe("http://localhost:3002");
  });

  it("ignores an address on a headless front end the platform does not serve", () => {
    // The lighting showcase: its public site is its own Next app on :3005.
    expect(
      previewOrigin({ siteUrl: "http://localhost:3005", domains: [primary("lighting.localhost")], baseDomain: null }),
    ).toBe("http://lighting.localhost:3002");
    expect(
      previewOrigin({ siteUrl: "https://www.client-agency.com", domains: [primary("shop.client.ae"), other("client.devsfleet.com")], baseDomain: "devsfleet.com" }),
    ).toBe("https://client.devsfleet.com");
  });

  it("prefers the platform subdomain, then the primary domain", () => {
    expect(previewOrigin({ domains: [primary("shop.client.ae"), other("client.devsfleet.com")], baseDomain: "devsfleet.com" })).toBe("https://client.devsfleet.com");
    expect(previewOrigin({ domains: [other("b.example"), primary("a.example")], baseDomain: null })).toBe("https://a.example");
  });

  it("maps local domains to the storefront dev server", () => {
    expect(previewOrigin({ siteUrl: "https://localhost", domains: [primary("localhost")], baseDomain: null })).toBe("http://localhost:3002");
    expect(previewOrigin({ domains: [primary("devsfleet.localhost")], baseDomain: null })).toBe("http://devsfleet.localhost:3002");
    // A shop saved as plain http with no port: nothing listens on port 80 there.
    expect(previewOrigin({ siteUrl: "http://cholti.localhost", domains: [primary("cholti.localhost")], baseDomain: null })).toBe("http://cholti.localhost:3002");
    expect(previewOrigin({ siteUrl: "http://cholti.localhost:4000", domains: [primary("cholti.localhost")], baseDomain: null })).toBe("http://cholti.localhost:4000");
  });

  it("has no answer for a shop with no domain", () => {
    expect(previewOrigin({ domains: [], baseDomain: null })).toBeNull();
  });
});

function draftOf(settings: StorefrontSettings): StorefrontDraftSettings {
  return { theme: settings.theme, homeSections: settings.homeSections, navigation: settings.navigation };
}
