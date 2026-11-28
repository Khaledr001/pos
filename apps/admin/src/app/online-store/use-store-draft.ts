"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { PageLayout, PageSection, SiteSettings, StorefrontDraftSettings } from "@devsfleet/shared-types";
import { useAuth } from "@/lib/auth-context";
import { api } from "@/lib/api-client";
import { errorText } from "./shared";

/** GET /storefront-admin/draft */
export interface DraftOverview {
  storefront: { id: string; name: string; isActive: boolean };
  site: SiteSettings;
  draft: StorefrontDraftSettings;
  /** Every page built from sections, as the draft would show it. */
  pages: DraftPage[];
  /** Text pages, written in Pages & banners. Designing one in the editor turns it into a sections page on publish. */
  textPages: TextPage[];
  /** Blocks that differ from what shoppers see. Empty: publishing would change nothing. */
  changed: ("theme" | "homeSections" | "navigation" | "pages")[];
  hasDraft: boolean;
  updatedAt: string | null;
  /** Whether the plan may PUBLISH a premium theme. Previewing one is always allowed. */
  premiumThemes: boolean;
}

export interface TextPage {
  id: string;
  slug: string;
  title: string;
  isPublished: boolean;
  /** Its Markdown text, which becomes the first section if it is designed. */
  body: string;
}

export interface DraftPage {
  id: string;
  slug: string;
  title: string;
  isPublished: boolean;
  sections: PageSection[];
  layout: PageLayout;
  /** Its drafted design differs from the live one. */
  changed: boolean;
  /** A text page the draft turns into a sections page. */
  converted?: boolean;
}

export interface VersionRow {
  id: string;
  label: string;
  createdAt: string;
  publishedBy: string | null;
  themeId: string;
  preset: string;
  sections: number;
  /** Custom pages this version published. */
  pages: number;
}

export const BLOCK_LABELS: Record<DraftOverview["changed"][number], string> = {
  theme: "theme",
  homeSections: "home page",
  navigation: "menus",
  pages: "pages",
};

/**
 * The store's look as a draft: what the Design screen and the editor it opens
 * edit. Saving here changes nothing a shopper sees; `publish` does.
 */
export function useStoreDraft() {
  const { tokens } = useAuth();
  const [overview, setOverview] = useState<DraftOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [missing, setMissing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setOverview(await api.get<DraftOverview>("/storefront-admin/draft", { accessToken: tokens?.accessToken }));
      setMissing(false);
    } catch (err) {
      // No store yet is a state, not an error: the screens say "create it first".
      if ((err as { code?: string }).code === "STOREFRONT_NOT_FOUND") setMissing(true);
      else setError(errorText(err, "Failed to load the online store."));
    } finally {
      setLoading(false);
    }
  }, [tokens]);

  useEffect(() => {
    void load();
  }, [load]);

  const run = useCallback(
    async (fn: () => Promise<DraftOverview>, done: string | null): Promise<boolean> => {
      setSaving(true);
      setError(null);
      try {
        setOverview(await fn());
        if (done) setSuccess(done);
        return true;
      } catch (err) {
        setError(errorText(err, "That change was refused."));
        return false;
      } finally {
        setSaving(false);
      }
    },
    [],
  );

  const patch = useCallback(
    (body: Partial<StorefrontDraftSettings>, done: string | null = "Saved to your draft. Preview it, then publish when you are ready.") =>
      run(() => api.patch<DraftOverview>("/storefront-admin/draft", body, { accessToken: tokens?.accessToken }), done),
    [run, tokens],
  );
  const publish = useCallback(
    () => run(() => api.post<DraftOverview>("/storefront-admin/draft/publish", {}, { accessToken: tokens?.accessToken }), "Published. Shoppers see it within a minute."),
    [run, tokens],
  );
  const discard = useCallback(
    () => run(() => api.delete<DraftOverview>("/storefront-admin/draft", { accessToken: tokens?.accessToken }), "Draft discarded. You are back to what shoppers see."),
    [run, tokens],
  );
  const restore = useCallback(
    (id: string) =>
      run(
        () => api.post<DraftOverview>(`/storefront-admin/versions/${id}/restore`, {}, { accessToken: tokens?.accessToken }),
        "That version is now your draft. Preview it, then publish to bring it back.",
      ),
    [run, tokens],
  );
  const versions = useCallback(() => api.get<VersionRow[]>("/storefront-admin/versions", { accessToken: tokens?.accessToken }), [tokens]);

  /** A fresh preview link; it opens the shop showing this draft for about half an hour. */
  const previewLink = useCallback(
    (path = "/") => api.post<{ url: string; origin: string; expiresAt: string }>("/storefront-admin/preview", { path }, { accessToken: tokens?.accessToken }),
    [tokens],
  );

  const openPreview = useCallback(
    async (path = "/") => {
      // Opened before the request so a popup blocker sees it as the click's own window.
      const tab = window.open("about:blank", "_blank");
      try {
        const { url } = await previewLink(path);
        if (tab) tab.location.href = url;
        else window.location.href = url;
      } catch (err) {
        tab?.close();
        setError(errorText(err, "Could not open the preview."));
      }
    },
    [previewLink],
  );

  // Built once per server response, not per render: the screens copy it into
  // local state in an effect keyed on it, and a new object every render would
  // make that effect fire forever.
  const settings = useMemo(() => (overview ? { ...overview.draft, site: overview.site } : null), [overview]);
  return {
    overview,
    settings,
    missing,
    loading,
    saving,
    error,
    success,
    setError,
    setSuccess,
    patch,
    publish,
    discard,
    restore,
    versions,
    previewLink,
    openPreview,
    reload: load,
  };
}

export type StoreDraft = ReturnType<typeof useStoreDraft>;
