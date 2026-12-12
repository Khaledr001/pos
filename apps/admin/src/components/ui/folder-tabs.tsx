"use client";

import * as React from "react";
import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export interface FolderTab<T extends string> {
  value: T;
  label: React.ReactNode;
  icon?: LucideIcon;
  /** A count beside the label, e.g. a Badge. */
  count?: React.ReactNode;
  /** Makes the tab a link: the strip becomes page navigation rather than a tablist. */
  href?: string;
}

/**
 * Folder tabs over a panel. The selected tab and the panel beneath it read as
 * one shape: one background slides between tabs and curves into the panel
 * with inverted corners. Give the panel `folderPanel(value === tabs[0].value)`
 * so its top-left corner squares off under the first tab.
 *
 * Tabs with `href` render as links with aria-current (navigation between
 * pages); tabs without render as a WAI-ARIA tablist with arrow keys.
 */
const FADE = 28;

export function FolderTabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
  className,
}: {
  tabs: readonly FolderTab<T>[];
  value: T | null;
  onChange?: (value: T) => void;
  label: string;
  className?: string;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [slider, setSlider] = React.useState<{ x: number; w: number } | null>(null);
  const [animate, setAnimate] = React.useState(false);
  const [edges, setEdges] = React.useState({ start: false, end: false });
  const links = tabs.some((t) => t.href);

  // On a narrow screen the strip scrolls with its scrollbar hidden; a fade on
  // whichever edge has more tabs beyond it says "there is more".
  const measureEdges = React.useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const offset = Math.abs(el.scrollLeft);
    setEdges({ start: offset > 1, end: offset + el.clientWidth < el.scrollWidth - 1 });
  }, []);

  React.useLayoutEffect(() => {
    const strip = ref.current;
    if (!strip) return;
    const measure = () => {
      const el = strip.querySelector<HTMLElement>("[data-folder-tab][data-selected]");
      setSlider(el ? { x: el.offsetLeft, w: el.offsetWidth } : null);
    };
    const update = () => (measure(), measureEdges());
    update();
    // Web fonts arriving and counts loading change tab widths after the first paint.
    const ro = new ResizeObserver(update);
    ro.observe(strip);
    strip.querySelectorAll("[data-folder-tab]").forEach((t) => ro.observe(t));
    return () => ro.disconnect();
  }, [value, tabs, measureEdges]);

  // Placed without a transition the first time, then slides.
  React.useEffect(() => {
    if (!slider || animate) return;
    const id = requestAnimationFrame(() => setAnimate(true));
    return () => cancelAnimationFrame(id);
  }, [slider, animate]);

  // A strip wider than the screen scrolls; keep the selected tab in view.
  React.useEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>("[data-folder-tab][data-selected]");
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el?.scrollIntoView({ inline: "nearest", block: "nearest", behavior: reduced ? "auto" : "smooth" });
  }, [value]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (links || !onChange) return;
    const i = tabs.findIndex((t) => t.value === value);
    const next =
      e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : null;
    if (next === null) return;
    e.preventDefault();
    const at = (next + tabs.length) % tabs.length;
    onChange(tabs[at]!.value);
    ref.current?.querySelectorAll<HTMLElement>("[data-folder-tab]")[at]?.focus();
  };

  const body = (t: FolderTab<T>) => {
    const Icon = t.icon;
    const inner = (
      <>
        {Icon && <Icon className="size-4 shrink-0" aria-hidden="true" />}
        {t.label}
        {t.count}
      </>
    );
    return (
      <>
        {/* An invisible bold copy holds the width, so selecting a tab never moves its neighbours. */}
        <span aria-hidden="true">{inner}</span>
        <span>{inner}</span>
      </>
    );
  };

  return (
    <div
      ref={ref}
      role={links ? undefined : "tablist"}
      aria-label={links ? undefined : label}
      onKeyDown={onKeyDown}
      onScroll={measureEdges}
      style={
        edges.start || edges.end
          ? {
              maskImage: `linear-gradient(to right, transparent 0, #000 ${edges.start ? FADE : 0}px, #000 calc(100% - ${edges.end ? FADE : 0}px), transparent 100%)`,
            }
          : undefined
      }
      data-ready={slider ? "" : undefined}
      /* Important: a parent space-y-* would otherwise push the panel away from its tab. */
      className={cn("folder-tabs -mb-px!", className)}
    >
      {slider && (
        <span
          aria-hidden="true"
          className="folder-tab-slider"
          data-animate={animate ? "" : undefined}
          data-first={value === tabs[0]?.value ? "" : undefined}
          style={{ transform: `translateX(${slider.x}px)`, width: slider.w }}
        >
          {/* Inverted corners where the tab meets the panel, drawn as paths so they anti-alias like the tab's own radius. */}
          <svg className="folder-tab-flare" data-side="left" viewBox="0 0 10 10" preserveAspectRatio="none">
            <path d="M10 0V10H0A10 10 0 0 0 10 0Z" />
          </svg>
          <svg className="folder-tab-flare" data-side="right" viewBox="0 0 10 10" preserveAspectRatio="none">
            <path d="M0 0A10 10 0 0 0 10 10H0Z" />
          </svg>
        </span>
      )}
      {links ? (
        <nav aria-label={label} className="contents">
          {tabs.map((t) => (
            <Link
              key={t.value}
              href={t.href ?? "#"}
              data-folder-tab=""
              data-selected={t.value === value ? "" : undefined}
              aria-current={t.value === value ? "page" : undefined}
              className="folder-tab"
            >
              {body(t)}
            </Link>
          ))}
        </nav>
      ) : (
        tabs.map((t) => (
          <button
            key={t.value}
            type="button"
            role="tab"
            data-folder-tab=""
            data-selected={t.value === value ? "" : undefined}
            aria-selected={t.value === value}
            tabIndex={t.value === value ? 0 : -1}
            onClick={() => onChange?.(t.value)}
            className="folder-tab"
          >
            {body(t)}
          </button>
        ))
      )}
    </div>
  );
}

/**
 * Classes for the panel under a FolderTabs strip. Its top-left corner squares
 * off while the first tab is selected, and it drops the top highlight line the
 * selected tab would otherwise cut through. Cards inside it become raised tiles.
 */
export function folderPanel(firstSelected: boolean) {
  return cn(
    "folder-body shadow-panel-flat! transition-[border-radius] duration-200 motion-reduce:transition-none",
    firstSelected && "rounded-tl-none",
  );
}
