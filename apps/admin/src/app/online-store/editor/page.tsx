"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { ArrowLeft, ChevronLeft, Monitor, Redo2, Smartphone, Tablet, Undo2 } from "lucide-react";
import {
  EDITOR_MESSAGE_SOURCE,
  HOME_SECTION_LABELS,
  PREVIEW_MESSAGE_SOURCE,
  THEMES,
  type EditorToPreviewMessage,
  type HomeSection,
  type PageLayout,
  type PreviewToEditorMessage,
  type StorefrontDraftSettings,
  type StorefrontTheme,
} from "@devsfleet/shared-types";
import { usePermission } from "@/lib/require-auth";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { SectionForm } from "../components/section-forms";
import { StylePanel, useSectionLookups } from "../components/section-editor";
import { TYPE_HINTS, blankSection } from "../components/section-meta";
import { DraftBar } from "../draft-bar";
import { BLOCK_LABELS, useStoreDraft } from "../use-store-draft";
import { BrandPanel } from "./brand-panel";
import { draftProblems, toDraftPatch, type ProblemArea } from "./checks";
import { MenusPanel } from "./menus-panel";
import { HOME, PagesPanel } from "./pages-panel";
import { ThemePanel } from "./theme-panel";

type Device = "desktop" | "tablet" | "mobile";
type Tab = ProblemArea;

const DEVICE_WIDTH: Record<Device, string> = { desktop: "100%", tablet: "820px", mobile: "390px" };
const TAB_LABELS: Record<Tab, string> = { sections: "Pages", theme: "Theme", menus: "Menus", brand: "Brand" };
const SAVE_DELAY_MS = 800;
/** Ask for a new preview link this long before the current one runs out. */
const RENEW_LEAD_MS = 2 * 60_000;
const HISTORY_LIMIT = 100;

/** Wide enough for the shop beside the controls. Below it the editor is controls only, with Preview in a new tab. */
const WIDE = "(min-width: 1024px)";
function useWide(): boolean | null {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(WIDE);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => window.matchMedia(WIDE).matches,
    () => null,
  );
}

/**
 * Where a shop's whole look is edited: its home page, theme, menus and brand.
 * On a computer the real shop sits beside the controls in preview mode; on a
 * phone the controls fill the screen and Preview opens the shop in a tab.
 *
 * Every edit saves to the DRAFT a moment after the last change, then the frame
 * re-renders from it; colours, font and corners repaint at once, before the
 * save. Nothing reaches shoppers until Publish.
 */
export default function EditorPage() {
  const mayWrite = usePermission("storefront:write");
  const store = useStoreDraft();
  const { overview, loading, missing, saving, error, setError, patch, previewLink } = store;
  const lookups = useSectionLookups();
  const wide = useWide();

  const [doc, setDoc] = useState<StorefrontDraftSettings | null>(null);
  const [past, setPast] = useState<StorefrontDraftSettings[]>([]);
  const [future, setFuture] = useState<StorefrontDraftSettings[]>([]);
  const [dirty, setDirty] = useState(false);
  const [tab, setTab] = useState<Tab>("sections");
  const [selected, setSelected] = useState<string | null>(null);
  // Which page's sections are being edited: the home page, or a custom page's id.
  // Pages & banners links here with ?page=<id>; read once, on the client.
  const [pageId, setPageId] = useState<string>(() => (typeof window === "undefined" ? HOME : (new URLSearchParams(window.location.search).get("page") ?? HOME)));
  // The message listener outlives renders; it reads the page list through this.
  const pagesRef = useRef<{ id: string; slug: string }[]>([]);
  useEffect(() => {
    pagesRef.current = [...(overview?.pages ?? []), ...(overview?.textPages ?? [])];
  }, [overview]);
  const [device, setDevice] = useState<Device>("desktop");
  const [frame, setFrame] = useState<{ src: string; origin: string; expiresAt: number } | null>(null);
  const [path, setPath] = useState("/");
  const [frameReady, setFrameReady] = useState(false);
  const iframe = useRef<HTMLIFrameElement>(null);
  const resync = useRef(true);

  // Take the server's draft on first load, and again after a publish, discard
  // or restore — never after an autosave, which would clobber typing in flight.
  useEffect(() => {
    if (!overview || !resync.current) return;
    resync.current = false;
    setDoc(structuredClone(overview.draft));
    setPast([]);
    setFuture([]);
    setDirty(false);
  }, [overview]);

  const send = useCallback(
    (message: DistributiveOmit<EditorToPreviewMessage, "source">) => {
      // Only once the shop has said it is ready: before that the frame may be
      // loading, or an error page whose origin is not the shop's, and the
      // browser rejects (and logs) a message addressed to the wrong origin.
      if (!frame || !frameReady || !iframe.current?.contentWindow) return;
      iframe.current.contentWindow.postMessage({ source: EDITOR_MESSAGE_SOURCE, ...message }, frame.origin);
    },
    [frame, frameReady],
  );

  // A shop that never says "ready" did not load in the frame; say so rather than show a blank box.
  // Remembered per link, so a fresh link (Try again, a renewal) starts with a clean slate.
  const [stuckSrc, setStuckSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!frame || frameReady) return;
    const timer = window.setTimeout(() => setStuckSrc(frame.src), 20_000);
    return () => window.clearTimeout(timer);
  }, [frame, frameReady]);
  const frameStuck = !!frame && !frameReady && stuckSrc === frame.src;

  // ── the preview frame (wide screens only) ──────────────────────────────
  const openFrame = useCallback(
    async (at: string) => {
      try {
        const link = await previewLink(at);
        setFrameReady(false);
        setFrame({ src: link.url, origin: link.origin, expiresAt: Date.parse(link.expiresAt) });
      } catch {
        setError("Could not open the preview of your shop.");
      }
    },
    [previewLink, setError],
  );

  useEffect(() => {
    if (!overview || !wide || frame) return;
    const start = [...overview.pages, ...overview.textPages].find((p) => p.id === pageId);
    void openFrame(start ? `/pages/${start.slug}` : "/");
  }, [overview, wide, frame, openFrame, pageId]);

  // A preview token lives half an hour; renew it before it lapses, on the page being viewed.
  useEffect(() => {
    if (!frame) return;
    const timer = window.setTimeout(() => void openFrame(path), Math.max(frame.expiresAt - Date.now() - RENEW_LEAD_MS, 60_000));
    return () => window.clearTimeout(timer);
  }, [frame, path, openFrame]);

  useEffect(() => {
    if (!frame) return;
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== frame.origin || event.source !== iframe.current?.contentWindow) return;
      const data = event.data as PreviewToEditorMessage | undefined;
      if (!data || data.source !== PREVIEW_MESSAGE_SOURCE) return;
      if (data.type === "ready") {
        setFrameReady(true);
        setPath(data.path);
        // Browsing in the preview moves the editor to the page on screen.
        const bare = data.path.split(/[?#]/)[0]!;
        if (bare === "/") setPageId(HOME);
        else if (bare.startsWith("/pages/")) {
          const shown = pagesRef.current.find((p) => `/pages/${p.slug}` === bare);
          if (shown) setPageId(shown.id);
        }
      } else if (data.type === "section-click") {
        setTab("sections");
        setSelected(data.sectionId);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [frame]);

  useEffect(() => {
    if (frameReady) send({ type: "select", sectionId: selected });
  }, [selected, frameReady, send]);

  // ── editing ────────────────────────────────────────────────────────────
  const problems = useMemo(
    () => (doc ? draftProblems(doc, overview?.site.mode ?? null, Object.fromEntries((overview?.pages ?? []).map((p) => [p.id, p.title]))) : []),
    [doc, overview],
  );

  const edit = useCallback(
    (next: StorefrontDraftSettings) => {
      if (!doc) return;
      setPast((p) => [...p.slice(-HISTORY_LIMIT + 1), doc]);
      setFuture([]);
      setDoc(next);
      setDirty(true);
      if (next.theme !== doc.theme) send({ type: "theme", theme: next.theme });
    },
    [doc, send],
  );

  const undo = () => {
    if (!doc || past.length === 0) return;
    const prev = past[past.length - 1]!;
    setPast(past.slice(0, -1));
    setFuture([doc, ...future]);
    setDoc(prev);
    setDirty(true);
    send({ type: "theme", theme: prev.theme });
  };
  const redo = () => {
    if (!doc || future.length === 0) return;
    const [next, ...rest] = future;
    setFuture(rest);
    setPast([...past, doc]);
    setDoc(next!);
    setDirty(true);
    send({ type: "theme", theme: next!.theme });
  };

  // Autosave: a moment after the last change, and only a draft the API will accept.
  useEffect(() => {
    if (!doc || !dirty || !mayWrite || problems.length > 0) return;
    const timer = window.setTimeout(async () => {
      const ok = await patch(toDraftPatch(doc), null);
      if (ok) {
        setDirty(false);
        send({ type: "refresh" });
      }
    }, SAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [doc, dirty, mayWrite, problems.length, patch, send]);

  // Publishing, discarding or restoring replaces the draft wholesale: take the server's copy after.
  const wrapped = {
    ...store,
    publish: async () => {
      resync.current = true;
      const ok = await store.publish();
      if (!ok) resync.current = false;
      return ok;
    },
    discard: async () => {
      resync.current = true;
      const ok = await store.discard();
      if (ok) send({ type: "refresh" });
      else resync.current = false;
      return ok;
    },
    restore: async (id: string) => {
      resync.current = true;
      const ok = await store.restore(id);
      if (ok) send({ type: "refresh" });
      else resync.current = false;
      return ok;
    },
  };

  if (loading && !overview) return <Overlay><p className="m-auto text-sm text-muted-foreground">Opening the editor…</p></Overlay>;
  if (missing || !overview || !doc) {
    return (
      <Overlay>
        <div className="m-auto max-w-sm space-y-3 p-6 text-center text-sm">
          <p>{error ?? "Create your online store first, in Store Settings."}</p>
          <Button asChild variant="outline" size="sm"><Link href="/online-store">Back to the website settings</Link></Button>
        </div>
      </Overlay>
    );
  }

  const theme = doc.theme;
  const definition = THEMES[theme.id];
  const setTheme = (patchTheme: Partial<StorefrontTheme>) => edit({ ...doc, theme: { ...theme, ...patchTheme } });
  // The page being edited, as the draft would show it. A page deleted meanwhile falls back to the home page.
  const sectionsPage = pageId === HOME ? undefined : overview.pages.find((p) => p.id === pageId);
  const textPage = pageId === HOME || sectionsPage ? undefined : overview.textPages.find((p) => p.id === pageId);
  const customPage = sectionsPage ?? textPage;
  // A text page has a design once it is drafted: either saved (it is then in overview.pages) or not yet.
  const pageDraft = customPage
    ? (doc.pages?.[customPage.id] ?? (sectionsPage ? { sections: sectionsPage.sections, layout: sectionsPage.layout } : null))
    : null;
  const isText = !!textPage && !pageDraft;
  const sections = pageDraft ? pageDraft.sections : customPage ? [] : doc.homeSections;
  const convert = () => {
    if (!textPage) return;
    const first = blankSection("rich_text", []);
    const body = textPage.body.trim();
    edit({
      ...doc,
      pages: {
        ...doc.pages,
        [textPage.id]: { sections: body ? [{ ...first, settings: { ...first.settings, body } } as HomeSection] : [], layout: "standard" },
      },
    });
  };
  const setSections = (next: HomeSection[]) =>
    customPage && pageDraft
      ? edit({ ...doc, pages: { ...doc.pages, [customPage.id]: { ...pageDraft, sections: next } } })
      : edit({ ...doc, homeSections: next });
  const setLayout = (layout: PageLayout) => {
    if (customPage && pageDraft) edit({ ...doc, pages: { ...doc.pages, [customPage.id]: { ...pageDraft, layout } } });
  };
  const choosePage = (id: string) => {
    const target = [...overview.pages, ...overview.textPages].find((p) => p.id === id);
    const to = target ? `/pages/${target.slug}` : "/";
    setPageId(target ? id : HOME);
    setSelected(null);
    setPath(to);
    send({ type: "navigate", path: to });
  };
  const section = sections.find((s) => s.id === selected) ?? null;
  const tabProblems = problems.filter((p) => p.area === tab).map((p) => p.text);
  const status = !mayWrite
    ? "View only"
    : problems.length > 0
      ? `Not saved: ${problems.length === 1 ? "1 thing" : `${problems.length} things`} to fix`
      : dirty || saving
        ? "Saving…"
        : overview.changed.length > 0
          ? `Draft saved · unpublished ${overview.changed.map((c) => BLOCK_LABELS[c]).join(", ")}`
          : "Up to date with your live shop";
  const pages = [
    { value: "/", label: "Home page" },
    ...[...overview.pages, ...overview.textPages].map((p) => ({ value: `/pages/${p.slug}`, label: p.isPublished ? p.title : `${p.title} (not published)` })),
    ...(overview.site.mode !== "showcase" ? [{ value: "/departments", label: "Departments" }] : []),
    ...(lookups.categories[0] && overview.site.mode !== "showcase" ? [{ value: `/category/${lookups.categories[0].slug}`, label: "A department page" }] : []),
    ...(overview.site.mode === "shop" ? [{ value: "/cart", label: "Cart" }] : []),
    { value: "/contact", label: "Contact" },
  ];

  const sectionSettings = section && (
    <fieldset disabled={!mayWrite} className="min-w-0 space-y-4">
      <p className="text-xs text-muted-foreground">{TYPE_HINTS[section.type]}</p>
      <SectionForm
        section={section}
        lookups={lookups}
        onChange={(p) => setSections(sections.map((s) => (s.id === section.id ? ({ ...s, settings: { ...s.settings, ...p } } as HomeSection) : s)))}
      />
      <StylePanel style={section.style} onChange={(style) => setSections(sections.map((s) => (s.id === section.id ? ({ ...s, style } as HomeSection) : s)))} />
    </fieldset>
  );
  // On a phone the selected section replaces the list; on a computer it opens beside the preview.
  const sectionInPanel = !wide && tab === "sections" && section;

  return (
    <Overlay>
      {/* ── top bar ── */}
      <header className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-border bg-card px-2 py-2 sm:px-3">
        <Button asChild size="sm" variant="ghost"><Link href="/online-store/design"><ArrowLeft className="h-4 w-4" /> Design</Link></Button>
        <span className="min-w-0 truncate text-sm font-semibold">{overview.storefront.name}</span>
        <span className="text-xs text-muted-foreground">· {definition.label}</span>
        {wide && (
          <>
            <select
              aria-label="Page shown in the preview"
              className="ml-2 h-8 rounded-md border border-input bg-background px-2 text-xs"
              value={pages.some((p) => p.value === path) ? path : ""}
              onChange={(e) => {
                const custom = [...overview.pages, ...overview.textPages].find((p) => `/pages/${p.slug}` === e.target.value);
                if (e.target.value === "/" || custom) choosePage(custom ? custom.id : HOME);
                else {
                  setPath(e.target.value);
                  send({ type: "navigate", path: e.target.value });
                }
              }}
            >
              {!pages.some((p) => p.value === path) && <option value="">{path}</option>}
              {pages.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
            </select>
            <div className="flex rounded-md border border-border" role="group" aria-label="Preview width">
              {([["desktop", Monitor, "Desktop"], ["tablet", Tablet, "Tablet"], ["mobile", Smartphone, "Phone"]] as const).map(([d, Icon, label]) => (
                <button key={d} type="button" aria-label={label} aria-pressed={device === d} onClick={() => setDevice(d)} className={cn("cursor-pointer p-1.5", device === d ? "bg-primary/10 text-primary-text" : "text-muted-foreground hover:text-foreground")}>
                  <Icon className="h-4 w-4" />
                </button>
              ))}
            </div>
          </>
        )}
        {mayWrite && (
          <div className="flex">
            <Button size="icon" variant="ghost" aria-label="Undo" disabled={past.length === 0} onClick={undo}><Undo2 className="h-4 w-4" /></Button>
            <Button size="icon" variant="ghost" aria-label="Redo" disabled={future.length === 0} onClick={redo}><Redo2 className="h-4 w-4" /></Button>
          </div>
        )}
        <span className={cn("min-w-0 truncate text-xs", problems.length > 0 ? "text-destructive" : "text-muted-foreground")} role="status">{status}</span>
        {error && <span className="ml-auto max-w-xs truncate text-xs text-destructive" title={error}>{error}</span>}
      </header>

      <div className="flex min-h-0 flex-1">
        {/* ── controls ── */}
        <aside className="flex w-full shrink-0 flex-col border-border bg-card lg:w-80 lg:border-r" aria-label="Editor controls">
          {!wide && (
            <div className="border-b border-border p-2">
              <DraftBar store={wrapped} mayWrite={mayWrite} previewPath="/" publishBlocked={dirty || problems.length > 0} />
            </div>
          )}
          <div className="grid grid-cols-4 border-b border-border text-xs font-medium" role="tablist" aria-label="What to edit">
            {(Object.keys(TAB_LABELS) as Tab[]).map((t) => {
              const count = problems.filter((p) => p.area === t).length;
              return (
                <button
                  key={t}
                  id={`tab-${t}`}
                  role="tab"
                  aria-selected={tab === t}
                  aria-controls="editor-panel"
                  type="button"
                  onClick={() => setTab(t)}
                  className={cn("relative min-h-11 cursor-pointer px-1 transition-colors", tab === t ? "border-b-2 border-primary text-primary-text" : "text-muted-foreground hover:text-foreground")}
                >
                  {TAB_LABELS[t]}
                  {count > 0 && (
                    <span className="ml-1 inline-flex min-w-4 justify-center rounded-full bg-destructive px-1 text-[10px] leading-4 text-destructive-foreground">
                      {count}
                      <span className="sr-only"> to fix</span>
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <div id="editor-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
            {tabProblems.length > 0 && (
              <ul role="alert" className="list-disc space-y-0.5 rounded-lg border border-destructive/30 bg-destructive/10 p-2 pl-5 text-xs text-destructive">
                {tabProblems.map((p) => <li key={p}>{p}</li>)}
              </ul>
            )}
            {sectionInPanel ? (
              <div className="space-y-3">
                <Button size="sm" variant="ghost" onClick={() => setSelected(null)}><ChevronLeft className="h-4 w-4" /> All sections</Button>
                <h2 className="text-sm font-semibold">{HOME_SECTION_LABELS[section.type]}</h2>
                {sectionSettings}
              </div>
            ) : (
              <fieldset disabled={!mayWrite} className="min-w-0">
                {tab === "sections" && (
                  <PagesPanel
                    pageId={customPage ? customPage.id : HOME}
                    pages={overview.pages}
                    textPages={overview.textPages}
                    current={
                      customPage
                        ? { slug: customPage.slug, isPublished: customPage.isPublished, isText, converted: !!textPage && !!pageDraft || !!sectionsPage?.converted }
                        : null
                    }
                    onConvert={convert}
                    sections={sections}
                    layout={pageDraft?.layout ?? null}
                    selected={selected}
                    showcase={overview.site.mode === "showcase"}
                    previewHint={!!wide}
                    onPage={choosePage}
                    onSelect={setSelected}
                    onSections={setSections}
                    onLayout={setLayout}
                  />
                )}
                {tab === "theme" && <ThemePanel theme={theme} premiumLocked={definition.tier === "premium" && !overview.premiumThemes} onChange={setTheme} />}
                {tab === "menus" && <MenusPanel navigation={doc.navigation} onChange={(navigation) => edit({ ...doc, navigation })} />}
                {tab === "brand" && <BrandPanel theme={theme} onChange={setTheme} />}
              </fieldset>
            )}
          </div>
        </aside>

        {/* ── the real shop (wide screens) ── */}
        {wide && (
          <main className="flex min-w-0 flex-1 flex-col bg-muted/40">
            <div className="border-b border-border bg-card px-3 py-2">
              <DraftBar store={wrapped} mayWrite={mayWrite} previewPath={path} publishBlocked={dirty || problems.length > 0} />
            </div>
            <div className="relative flex min-h-0 flex-1 justify-center overflow-auto p-3">
              {frame && frameStuck && (
                <div role="alert" className="absolute left-1/2 top-24 z-10 w-[min(36rem,90%)] -translate-x-1/2 space-y-2 rounded-xl border border-amber-500/40 bg-card p-4 text-xs shadow-lg">
                  <p className="font-semibold">Your shop did not open here.</p>
                  <p>
                    The preview loads <span className="font-mono">{frame.origin}</span>. Check that the storefront is running there, and that its
                    <span className="font-mono"> ADMIN_ORIGIN</span> is <span className="font-mono">{window.location.origin}</span>, the only site allowed to show a preview in a frame.
                  </p>
                  <p className="text-muted-foreground">Running locally with STOREFRONT_HOST pinned, the storefront shows only that one shop.</p>
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => void openFrame(path)}>Try again</Button>
                    <Button size="sm" variant="ghost" onClick={() => window.open(frame.src, "_blank")}>Open the preview in a tab</Button>
                  </div>
                </div>
              )}
              {frame ? (
                <iframe
                  ref={iframe}
                  title="Preview of your shop"
                  src={frame.src}
                  className="h-full rounded-md border border-border bg-white shadow-sm transition-[width] duration-200 motion-reduce:transition-none"
                  style={{ width: DEVICE_WIDTH[device], maxWidth: "100%" }}
                />
              ) : (
                <p className="m-auto text-xs text-muted-foreground">Opening your shop…</p>
              )}
            </div>
          </main>
        )}

        {/* ── the selected section, beside the preview ── */}
        {wide && tab === "sections" && section && (
          <aside className="w-[26rem] shrink-0 overflow-y-auto border-l border-border bg-card p-3" aria-label="Section settings">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold">{HOME_SECTION_LABELS[section.type]}</h2>
              <Button size="sm" variant="ghost" onClick={() => setSelected(null)}>Close</Button>
            </div>
            {sectionSettings}
          </aside>
        )}
      </div>
    </Overlay>
  );
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** Full screen over the admin shell: the editor needs every pixel. */
function Overlay({ children }: { children: React.ReactNode }) {
  return <div className="fixed inset-0 z-50 flex flex-col bg-background">{children}</div>;
}
