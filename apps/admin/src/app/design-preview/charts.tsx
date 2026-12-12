"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import type { HourBar, TrendPoint } from "./data";

const SERIES = [
  { key: "sales", label: "This period", color: "var(--accent)" },
  { key: "lastYear", label: "Last year", color: "var(--series-2)" },
  { key: "online", label: "Online store", color: "var(--series-3)" },
] as const;

type SeriesKey = (typeof SERIES)[number]["key"];

const aed = (n: number) => `AED ${n.toLocaleString("en-US")}`;
const short = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n % 1000 === 0 ? 0 : 1)}k` : String(n));
const MONTH = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });
const DAY = new Intl.DateTimeFormat("en-US", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setWidth(e!.contentRect.width));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/**
 * Daily net sales against last year and the online store's part of it — one
 * unit (AED), so one axis. Past the pointer the lines fade, so the eye stays
 * on what has been read; the tooltip names every line, so colour is never the
 * only key. Arrow keys move the reading point.
 */
export function TrendChart({ data, visible }: { data: TrendPoint[]; visible: Record<SeriesKey, boolean> }) {
  const [wrapRef, width] = useWidth<HTMLDivElement>();
  const height = 236;
  const pad = { top: 14, right: 46, bottom: 34, left: 4 };
  const [active, setActive] = useState(data.length - 18);

  const geo = useMemo(() => {
    const w = Math.max(10, width - pad.left - pad.right);
    const h = height - pad.top - pad.bottom;
    const values = data.flatMap((d) => SERIES.filter((s) => visible[s.key]).map((s) => d[s.key]));
    const max = Math.ceil(Math.max(...values, 1000) / 2000) * 2000;
    const x = (i: number) => pad.left + (i / (data.length - 1)) * w;
    const y = (v: number) => pad.top + h - (v / max) * h;
    const ticks = Array.from({ length: max / 2000 + 1 }, (_, i) => i * 2000);
    const months = data.map((d, i) => ({ d, i })).filter(({ d, i }) => i > 0 && d.date.endsWith("-01"));
    return { w, h, max, x, y, ticks, months };
  }, [data, width, visible, pad.left, pad.right, pad.top, pad.bottom]);

  const path = (key: SeriesKey) => data.map((d, i) => `${i === 0 ? "M" : "L"}${geo.x(i).toFixed(1)},${geo.y(d[key]).toFixed(1)}`).join("");
  const point = data[active]!;
  const ax = geo.x(active);
  const tooltipLeft = Math.min(Math.max(ax - 84, 0), Math.max(0, width - 168));

  const pick = (clientX: number, el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    const rel = (clientX - rect.left - pad.left) / geo.w;
    setActive(Math.round(Math.max(0, Math.min(1, rel)) * (data.length - 1)));
  };

  return (
    <div ref={wrapRef} className="relative select-none">
      {width > 0 && (
        <>
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={`Net sales by day. ${DAY.format(new Date(point.date))}: ${SERIES.filter((s) => visible[s.key]).map((s) => `${s.label} ${aed(point[s.key])}`).join(", ")}`}
            tabIndex={0}
            onMouseMove={(e) => pick(e.clientX, e.currentTarget as unknown as HTMLElement)}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft") (e.preventDefault(), setActive((a) => Math.max(0, a - 1)));
              if (e.key === "ArrowRight") (e.preventDefault(), setActive((a) => Math.min(data.length - 1, a + 1)));
            }}
            className="block cursor-crosshair rounded-[12px]"
          >
            <defs>
              <clipPath id="trend-read">
                <rect x={0} y={0} width={ax} height={height} />
              </clipPath>
            </defs>

            {geo.ticks.map((t) => (
              <g key={t}>
                <line x1={pad.left} x2={pad.left + geo.w} y1={geo.y(t)} y2={geo.y(t)} stroke="var(--hairline)" strokeDasharray={t === 0 ? undefined : "2 4"} />
                <text x={width - 4} y={geo.y(t) + 3.5} textAnchor="end" className="data" fontSize={10.5} fill="var(--ink-3)">
                  {short(t)}
                </text>
              </g>
            ))}
            {geo.months.map(({ d, i }) => (
              <g key={d.date}>
                <line x1={geo.x(i)} x2={geo.x(i)} y1={pad.top} y2={pad.top + geo.h} stroke="var(--hairline)" />
                <text x={geo.x(i)} y={height - 10} textAnchor="middle" className="data" fontSize={10.5} fill="var(--ink-3)">
                  {MONTH.format(new Date(d.date)).toUpperCase()}
                </text>
              </g>
            ))}

            {[...SERIES].reverse().map((s) =>
              visible[s.key] ? (
                <g key={s.key}>
                  <path d={path(s.key)} fill="none" stroke={s.color} strokeWidth={1.6} strokeLinejoin="round" opacity={0.28} />
                  <path d={path(s.key)} fill="none" stroke={s.color} strokeWidth={1.8} strokeLinejoin="round" clipPath="url(#trend-read)" />
                </g>
              ) : null,
            )}

            <line x1={ax} x2={ax} y1={pad.top} y2={pad.top + geo.h + 6} stroke="var(--ink-3)" strokeDasharray="3 3" />
            {SERIES.map((s) =>
              visible[s.key] ? (
                <circle key={s.key} cx={ax} cy={geo.y(point[s.key])} r={4.5} fill="var(--panel)" stroke={s.color} strokeWidth={2} />
              ) : null,
            )}
          </svg>

          {/* The day being read, pinned to the axis like the references' date pill. */}
          <div
            className="data pointer-events-none absolute grid h-[20px] min-w-[24px] place-items-center rounded-full bg-[var(--accent)] px-1.5 text-[11px] font-medium text-[var(--accent-ink)]"
            style={{ left: ax, top: height - 25, transform: "translateX(-50%)" }}
          >
            {Number(point.date.slice(8))}
          </div>

          <div className="pop pointer-events-none absolute w-[168px] px-3 py-2.5" style={{ left: tooltipLeft, top: -6 }}>
            <p className="mb-1.5 text-[11.5px] font-medium text-[var(--ink-2)]">{DAY.format(new Date(point.date))}</p>
            {SERIES.filter((s) => visible[s.key]).map((s) => (
              <p key={s.key} className="flex items-center justify-between gap-3 text-[11.5px] leading-[18px]">
                <span className="flex items-center gap-1.5 text-[var(--ink-2)]">
                  <span className="h-2 w-[5px] rounded-[2px]" style={{ background: s.color }} />
                  {s.label}
                </span>
                <span className="data text-[var(--ink)]">{short(point[s.key])}</span>
              </p>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

export function TrendLegend({ visible, onToggle }: { visible: Record<SeriesKey, boolean>; onToggle: (k: SeriesKey) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      {SERIES.map((s) => (
        <button
          key={s.key}
          type="button"
          aria-pressed={visible[s.key]}
          onClick={() => onToggle(s.key)}
          className={cn("flex cursor-pointer items-center gap-1.5 rounded-[6px] text-[12.5px] transition-opacity", visible[s.key] ? "text-[var(--ink-2)]" : "text-[var(--ink-3)] line-through opacity-60")}
        >
          <span className="h-[10px] w-[10px] rounded-full border-2" style={{ borderColor: s.color }} />
          {s.label}
        </button>
      ))}
    </div>
  );
}

export type { SeriesKey };

/**
 * Sales by hour as capsules on stems, after the references' X.com card. One
 * series, so one hue and no legend; the hour being read is filled and gets
 * its figures, the rest stay outlined.
 */
export function HourCapsules({ data }: { data: HourBar[] }) {
  const peak = data.reduce((best, d, i) => (d.sales > data[best]!.sales ? i : best), 0);
  const [active, setActive] = useState<number>(peak);
  const max = Math.max(...data.map((d) => d.sales));
  const shown = data[active]!;
  return (
    <div className="raised relative px-3 pb-2.5 pt-12">
      <div className="pop pointer-events-none absolute left-1/2 top-2 w-[184px] -translate-x-1/2 px-3 py-2">
        <div className="flex items-center justify-between text-[12px]">
          <span className="font-medium">
            {String(shown.hour).padStart(2, "0")}:00–{String(shown.hour + 1).padStart(2, "0")}:00
          </span>
          <span className="data text-[var(--ink-3)]">{shown.count} sales</span>
        </div>
        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-[var(--sunken)]">
          <div className="h-full rounded-full bg-[var(--series-2)]" style={{ width: `${(shown.sales / max) * 100}%` }} />
        </div>
        <p className="data mt-1 text-[12px] text-[var(--ink)]">AED {shown.sales.toLocaleString("en-US")}</p>
      </div>
      <div className="flex h-[124px] items-end justify-between gap-1" role="group" aria-label="Sales by hour today">
        {data.map((d, i) => {
          const h = Math.max(18, (d.sales / max) * 112);
          const on = i === active;
          return (
            <button
              key={d.hour}
              type="button"
              aria-label={`${d.hour}:00, AED ${d.sales}, ${d.count} sales`}
              onMouseEnter={() => setActive(i)}
              onFocus={() => setActive(i)}
              className="group relative flex h-full flex-1 cursor-default flex-col items-center justify-end rounded-[10px]"
            >
              <span className="absolute top-0 w-px bg-[var(--hairline-strong)]" style={{ bottom: h }} />
              <span
                className={cn(
                  "w-full max-w-[22px] rounded-full border-[1.5px] transition-colors",
                  on ? "border-[color:var(--series-2)] bg-[var(--series-2)] shadow-[0_6px_14px_-6px_var(--series-2)]" : "border-[color:var(--series-2)]/60 bg-transparent opacity-60 group-hover:opacity-100",
                )}
                style={{ height: h }}
              />
            </button>
          );
        })}
      </div>
      <div className="mt-2 flex justify-between gap-1">
        {data.map((d) => (
          <span key={d.hour} className="data flex-1 text-center text-[10.5px] text-[var(--ink-3)]">
            {d.hour}
          </span>
        ))}
      </div>
    </div>
  );
}
