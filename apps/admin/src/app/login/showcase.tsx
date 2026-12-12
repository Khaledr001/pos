"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Boxes,
  Calculator,
  Check,
  ChefHat,
  GitBranch,
  Globe,
  MessageSquare,
  PackageCheck,
  RefreshCw,
  type LucideIcon,
} from "lucide-react";
import { Money, calculateDocument } from "@devsfleet/shared-utils";
import { cn } from "@/lib/utils";

/**
 * The right half of the sign-in screen: three things the platform actually
 * does, each as a small moving scene with one sentence under it. No
 * testimonials — there are no customers to quote yet, and an invented one is
 * worse than none.
 */
const SLIDES = [
  {
    key: "hub",
    title: "Change a price once. Every till, the website and WhatsApp have it on the next sync.",
    note: "One catalogue for every branch and channel",
  },
  {
    key: "sync",
    title: "Tills keep selling when the internet drops, and catch up on their own when it's back.",
    note: "Offline-first point of sale",
  },
  {
    key: "invoice",
    title: "Lines, VAT and the total agree to the last fils, on every receipt and tax invoice.",
    note: "UAE VAT and e-invoicing built in",
  },
] as const;

const ROTATE_MS = 7000;

export function LoginShowcase() {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [reduced, setReduced] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(mq.matches);
    const on = () => setReduced(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  // Moves on by itself unless the reader asked for less motion, or is
  // pointing at it or has a dot focused.
  useEffect(() => {
    if (paused || reduced) return;
    const t = window.setTimeout(() => setIndex((i) => (i + 1) % SLIDES.length), ROTATE_MS);
    return () => window.clearTimeout(t);
  }, [index, paused, reduced]);

  return (
    <div
      ref={root}
      role="region"
      aria-roledescription="carousel"
      aria-label="What DevsFleet does"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={(e) => {
        if (!root.current?.contains(e.relatedTarget as Node | null)) setPaused(false);
      }}
      className="login-stage relative flex h-full flex-col items-center justify-center overflow-hidden px-10 py-12"
    >
      <div className="relative h-[300px] w-full max-w-[560px]" aria-hidden>
        {SLIDES.map((s, i) => (
          <div
            key={s.key}
            className={cn(
              "absolute inset-0 flex items-center justify-center transition-[opacity,transform] duration-700 ease-out motion-reduce:transition-none",
              i === index ? "opacity-100 translate-y-0" : "pointer-events-none translate-y-2 opacity-0",
            )}
          >
            {/* Remounting on arrival replays the scene's entrance. */}
            {i === index && (s.key === "hub" ? <HubScene /> : s.key === "sync" ? <SyncScene /> : <InvoiceScene />)}
          </div>
        ))}
      </div>

      <div className="relative mt-10 grid w-full max-w-[520px] text-center" aria-live={paused ? "polite" : "off"}>
        {SLIDES.map((s, i) => (
          <div
            key={s.key}
            aria-hidden={i !== index}
            className={cn(
              "col-start-1 row-start-1 transition-opacity duration-500 motion-reduce:transition-none",
              i === index ? "opacity-100" : "opacity-0",
            )}
          >
            <p className="text-balance text-[22px] font-medium leading-snug tracking-tight text-foreground">{s.title}</p>
            <p className="mt-3 text-[13px] text-muted-foreground">{s.note}</p>
          </div>
        ))}
      </div>

      <div className="mt-8 flex items-center">
        {SLIDES.map((s, i) => (
          <button
            key={s.key}
            type="button"
            onClick={() => setIndex(i)}
            aria-label={`Show ${i + 1} of ${SLIDES.length}: ${s.note}`}
            aria-current={i === index ? "true" : undefined}
            className="group flex h-6 min-w-6 cursor-pointer items-center justify-center focus-visible:outline-none"
          >
            <span
              className={cn(
                "block h-1 rounded-full transition-all duration-300 group-focus-visible:ring-2 group-focus-visible:ring-ring/50 group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-background",
                i === index ? "w-6 bg-primary" : "w-2 bg-foreground/15 group-hover:bg-foreground/30",
              )}
            />
          </button>
        ))}
      </div>
    </div>
  );
}

/* ── Scenes ─────────────────────────────────────────────────────────────────
   Drawn, not screenshots: they stay sharp, follow the theme, and cost nothing
   to load. Everything is decorative (the sentence under it carries the point),
   so the whole stage is aria-hidden above. */

function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className}>
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <path d="M12 3v18M3 12h18M6 6l12 12M18 6 6 18" stroke="currentColor" strokeWidth="1.1" opacity=".45" />
      <circle cx="12" cy="12" r="2.6" fill="var(--color-primary)" />
    </svg>
  );
}

const LEFT: LucideIcon[] = [Calculator, Globe, MessageSquare];
const RIGHT: LucideIcon[] = [ChefHat, GitBranch, Boxes];

/** The catalogue in the middle, the places it reaches around it. */
function HubScene() {
  // Node centres in the 560×300 box; the hub sits at 280,150.
  const ys = [60, 150, 240];
  return (
    <div className="login-enter relative h-[300px] w-[560px]">
      <svg className="absolute inset-0 h-full w-full" viewBox="0 0 560 300" fill="none">
        {ys.map((y, i) => (
          <g key={y}>
            <path
              d={`M92 ${y} H150 Q170 ${y} 170 ${y + (150 - y) * 0.4} V${150 - (150 - y) * 0.2} Q170 150 190 150 H200`}
              className="login-wire"
              style={{ animationDelay: `${i * 0.9}s` }}
            />
            <path
              d={`M468 ${y} H410 Q390 ${y} 390 ${y + (150 - y) * 0.4} V${150 - (150 - y) * 0.2} Q390 150 370 150 H360`}
              className="login-wire"
              style={{ animationDelay: `${i * 0.9 + 0.45}s` }}
            />
          </g>
        ))}
      </svg>

      {[...LEFT.map((Icon, i) => ({ Icon, x: 70, y: ys[i]!, d: i * 2 })), ...RIGHT.map((Icon, i) => ({ Icon, x: 490, y: ys[i]!, d: i * 2 + 1 }))].map(
        ({ Icon, x, y, d }) => (
          <span
            key={`${x}-${y}`}
            className="login-node absolute flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-raised text-muted-foreground shadow-raised"
            style={{ left: x, top: y, animationDelay: `${d * 1.1}s` }}
          >
            <Icon className="h-[18px] w-[18px]" strokeWidth={1.75} />
          </span>
        ),
      )}

      <div className="absolute left-1/2 top-1/2 flex h-[86px] w-[160px] -translate-x-1/2 -translate-y-1/2 items-center justify-center gap-2.5 rounded-[20px] bg-raised shadow-pop ring-1 ring-primary/30">
        <span className="absolute -inset-[6px] rounded-[26px] ring-1 ring-primary/15" />
        <Mark className="size-7 text-foreground" />
        <span className="text-[17px] font-semibold tracking-tight text-foreground">DevsFleet</span>
      </div>
    </div>
  );
}

/** A till's outbox draining: saved, sending now, next up. */
function SyncScene() {
  return (
    <div className="login-enter flex h-[300px] w-[560px] flex-col items-center">
      <div className="relative mt-2 flex h-[92px] w-[92px] items-center justify-center">
        <span className="login-orb-halo absolute inset-0 rounded-full" />
        <span className="login-orb h-[60px] w-[60px] rounded-full" />
      </div>
      <span className="h-12 w-px bg-gradient-to-b from-primary/40 to-border" />

      <div className="login-pill-track flex w-full items-center justify-center gap-3">
        <div className="flex h-14 shrink-0 items-center gap-2.5 whitespace-nowrap rounded-full bg-raised/70 px-5 text-[14px] text-muted-foreground shadow-raised">
          <Check className="h-4 w-4 text-success" />
          Sale #0412 saved
        </div>

        <div className="relative flex h-[62px] shrink-0 items-center gap-3 overflow-hidden whitespace-nowrap rounded-full bg-raised pl-3 pr-6 shadow-pop">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-primary-tint text-primary-text">
            <RefreshCw className="login-spin h-4 w-4" />
          </span>
          <span className="text-[16px] font-semibold tracking-tight text-foreground">Syncing till 2…</span>
          <span className="login-progress absolute bottom-0 left-6 h-[3px] rounded-full bg-primary" />
        </div>

        <div className="flex h-14 shrink-0 items-center gap-2.5 whitespace-nowrap rounded-full bg-raised/70 px-5 text-[14px] text-muted-foreground shadow-raised">
          <PackageCheck className="h-4 w-4" />
          Stock updated
        </div>
      </div>
    </div>
  );
}

/** A tax invoice adding itself up — with the real totals engine. */
function InvoiceScene() {
  const doc = useMemo(
    () =>
      calculateDocument({
        taxMode: "exclusive",
        lines: [
          { quantity: 50, unitPrice: "2.20", taxPercent: 5 },
          { quantity: 10, unitPrice: "45.00", taxPercent: 5 },
          { quantity: 4, unitPrice: "120.00", taxPercent: 5 },
        ],
      }),
    [],
  );
  const names = ['PVC pipe ½"  × 50', "Wall paint 4 L  × 10", "Copper cable  × 4"];
  // Grouped on the exact decimal string: never through a float (rule 1).
  const fmt = (v: bigint) => {
    const [whole, frac] = Money.toDecimalString(v, 2).split(".");
    return `${whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${frac}`;
  };

  return (
    <div className="login-enter w-[330px] rounded-[20px] bg-raised p-5 shadow-pop">
      <div className="flex items-center justify-between">
        <span className="text-[13px] font-semibold text-foreground">Tax invoice</span>
        <span className="data text-[11px] text-muted-foreground">INV-DXB-0412</span>
      </div>
      <div className="mt-4 space-y-2.5">
        {doc.lines.map((l, i) => (
          <div
            key={i}
            className="login-line flex items-center justify-between text-[13px]"
            style={{ animationDelay: `${0.25 + i * 0.35}s` }}
          >
            <span className="text-muted-foreground">{names[i]}</span>
            <span className="data text-foreground">{fmt(l.net)}</span>
          </div>
        ))}
      </div>
      <div
        className="login-line mt-4 space-y-1.5 border-t border-dashed pt-3 text-[12.5px]"
        style={{ animationDelay: "1.35s" }}
      >
        <div className="flex justify-between text-muted-foreground">
          <span>Subtotal</span>
          <span className="data">{fmt(doc.subtotal)}</span>
        </div>
        <div className="flex justify-between text-muted-foreground">
          <span>VAT 5%</span>
          <span className="data">{fmt(doc.taxAmount)}</span>
        </div>
      </div>
      <div
        className="login-line mt-3 flex items-center justify-between rounded-xl bg-primary-tint px-3 py-2.5"
        style={{ animationDelay: "1.8s" }}
      >
        <span className="text-[13px] font-semibold text-primary-text">Total AED</span>
        <span className="data text-[17px] font-semibold text-primary-text">{fmt(doc.total)}</span>
      </div>
    </div>
  );
}
