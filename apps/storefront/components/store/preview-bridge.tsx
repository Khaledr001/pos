"use client";

import {
  EDITOR_MESSAGE_SOURCE,
  PREVIEW_MESSAGE_SOURCE,
  resolveTheme,
  type EditorToPreviewMessage,
  type PreviewToEditorMessage,
  type StorefrontTheme,
} from "@devsfleet/shared-types";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { themeCss } from "@/lib/theme";

/**
 * The storefront's half of the visual editor. Rendered only on a verified
 * preview, and only does anything inside a frame whose parent is the admin
 * panel: every message in either direction is checked against that origin.
 *
 * What it does:
 *  - tells the editor which page the frame is on;
 *  - repaints colours, font and corners the moment the editor changes them,
 *    before the draft has even saved (the editor sends a theme, never CSS:
 *    the CSS is built here by the same `themeCss` that renders the page, so
 *    nothing the editor sends can reach a stylesheet unvalidated);
 *  - outlines a section on hover with an "Edit" chip, and tells the editor
 *    which one was picked. Links on the page keep working.
 */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

export function PreviewBridge({ adminOrigin }: { adminOrigin: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams().toString();
  // Read once: a page does not move between frames. The first render draws
  // nothing either way (no hover yet), so server and client agree.
  const [framed] = useState(() => typeof window !== "undefined" && window.parent !== window);
  const [hover, setHover] = useState<{ id: string; label: string; top: number; left: number } | null>(null);
  const hoverRef = useRef<HTMLElement | null>(null);

  const post = useCallback(
    (message: DistributiveOmit<PreviewToEditorMessage, "source">) => {
      if (window.parent === window) return;
      window.parent.postMessage({ source: PREVIEW_MESSAGE_SOURCE, ...message }, adminOrigin);
    },
    [adminOrigin],
  );

  useEffect(() => {
    if (framed) document.documentElement.dataset.inEditor = "true";
  }, [framed]);

  useEffect(() => {
    post({ type: "ready", path: search ? `${pathname}?${search}` : pathname });
  }, [pathname, search, post]);

  useEffect(() => {
    if (!framed) return;
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== adminOrigin || event.source !== window.parent) return;
      const data = event.data as EditorToPreviewMessage | undefined;
      if (!data || data.source !== EDITOR_MESSAGE_SOURCE) return;
      switch (data.type) {
        case "theme": {
          const css = themeCss(resolveTheme(data.theme as Partial<StorefrontTheme>));
          let tag = document.getElementById("preview-theme");
          if (!tag) {
            tag = document.createElement("style");
            tag.id = "preview-theme";
            document.head.appendChild(tag);
          }
          tag.textContent = css;
          break;
        }
        case "select": {
          document.querySelectorAll("[data-section-selected]").forEach((el) => el.removeAttribute("data-section-selected"));
          if (!data.sectionId) break;
          const el = document.querySelector<HTMLElement>(`[data-section-id="${CSS.escape(data.sectionId)}"]`);
          if (el) {
            el.setAttribute("data-section-selected", "true");
            el.scrollIntoView({ behavior: "smooth", block: "start" });
          }
          break;
        }
        case "refresh":
          // The draft just saved: render again from it, and drop the instant repaint that stood in for it.
          document.getElementById("preview-theme")?.remove();
          router.refresh();
          break;
        case "navigate":
          if (typeof data.path === "string" && data.path.startsWith("/") && !data.path.startsWith("//")) router.push(data.path);
          break;
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [framed, adminOrigin, router]);

  useEffect(() => {
    if (!framed) return;
    const place = (el: HTMLElement) => {
      const rect = el.getBoundingClientRect();
      setHover({ id: el.dataset.sectionId!, label: el.dataset.sectionLabel ?? "Section", top: Math.max(rect.top, 0) + 8, left: rect.left + 8 });
    };
    const onOver = (event: MouseEvent) => {
      const el = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-section-id]");
      if (!el || el === hoverRef.current) return;
      hoverRef.current = el;
      place(el);
    };
    const onScroll = () => {
      if (hoverRef.current) place(hoverRef.current);
    };
    document.addEventListener("mouseover", onOver);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      document.removeEventListener("mouseover", onOver);
      window.removeEventListener("scroll", onScroll);
    };
  }, [framed]);

  if (!framed || !hover) return null;
  return (
    <button
      type="button"
      className="preview-edit-chip"
      style={{ top: hover.top, left: hover.left }}
      onClick={() => post({ type: "section-click", sectionId: hover.id })}
    >
      Edit {hover.label}
    </button>
  );
}
