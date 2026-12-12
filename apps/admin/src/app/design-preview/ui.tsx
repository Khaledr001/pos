"use client";

import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Check, ChevronDown, Loader2, Search } from "lucide-react";
import { cn } from "@/lib/utils";

// ── Buttons ──────────────────────────────────────────────────────────────────

type BtnVariant = "primary" | "tinted" | "neutral" | "ghost" | "danger";
type BtnSize = "sm" | "md" | "lg";

const BTN_BASE =
  "inline-flex items-center justify-center gap-2 whitespace-nowrap font-medium transition-[background-color,color,box-shadow,transform] duration-150 active:translate-y-px disabled:pointer-events-none disabled:opacity-45 cursor-pointer [&_svg]:size-4 [&_svg]:shrink-0";

const BTN_VARIANT: Record<BtnVariant, string> = {
  primary: "bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] shadow-[0_1px_0_rgba(255,255,255,.25)_inset,0_4px_10px_-4px_var(--accent)]",
  tinted: "bg-[var(--accent-tint)] text-[var(--accent-text)] border border-[color:var(--accent-tint-line)] hover:border-[color:var(--accent)]",
  neutral: "bg-[var(--raised)] text-[var(--ink)] border border-[color:var(--hairline-strong)] hover:border-[color:var(--ink-3)] shadow-[0_1px_2px_rgba(20,22,28,.04)]",
  ghost: "text-[var(--ink-2)] hover:text-[var(--ink)] hover:bg-[var(--sunken)]",
  danger: "bg-[var(--raised)] text-[var(--bad)] border border-[color:var(--hairline-strong)] hover:border-[color:var(--bad)] hover:bg-[var(--bad-tint)]",
};

const BTN_SIZE: Record<BtnSize, string> = {
  sm: "h-8 rounded-[9px] px-3 text-[12.5px]",
  md: "h-9 rounded-[10px] px-4 text-[13px]",
  lg: "h-11 rounded-[12px] px-5 text-[14px]",
};

export function Btn({
  variant = "primary",
  size = "md",
  icon,
  loading,
  children,
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: BtnSize; icon?: React.ReactNode; loading?: boolean }) {
  return (
    <button type="button" className={cn(BTN_BASE, BTN_VARIANT[variant], BTN_SIZE[size], className)} disabled={loading || props.disabled} {...props}>
      {children}
      {loading ? <Loader2 className="animate-spin" /> : icon}
    </button>
  );
}

/** The round white control the references use for search, alerts and the avatar. */
export function IconCircle({ label, children, className, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      className={cn(
        "relative grid h-10 w-10 shrink-0 cursor-pointer place-items-center rounded-full bg-[var(--raised)] text-[var(--ink-2)] shadow-[var(--shadow-raised)] transition-colors hover:text-[var(--ink)] [&_svg]:size-[18px]",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}

// ── Status and tags ──────────────────────────────────────────────────────────

export type Tone = "good" | "warn" | "bad" | "info" | "neutral" | "accent";

const TONE: Record<Tone, string> = {
  good: "bg-[var(--good-tint)] text-[var(--good)]",
  warn: "bg-[var(--warn-tint)] text-[var(--warn)]",
  bad: "bg-[var(--bad-tint)] text-[var(--bad)]",
  info: "bg-[var(--info-tint)] text-[var(--info)]",
  neutral: "bg-[var(--sunken)] text-[var(--ink-2)]",
  accent: "bg-[var(--accent-tint)] text-[var(--accent-text)]",
};

/** A document's state. Set in the data face, so states line up down a column. */
export function Status({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return <span className={cn("data inline-flex h-[20px] items-center rounded-[6px] px-1.5 text-[10.5px] font-medium uppercase", TONE[tone])}>{children}</span>;
}

/** A label someone chose, like a category. Outlined, so it never reads as a state. */
export function Tag({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex h-[20px] items-center rounded-[6px] border border-[color:var(--series-2)] px-1.5 text-[11.5px] text-[var(--series-2)]">
      {children}
    </span>
  );
}

/**
 * A change against the last period. Up is green; down is quiet grey rather
 * than alarm red, as in the references — unless falling is the good news
 * (returns, refunds), when the colours swap.
 */
export function Delta({ value, goodWhenDown, className }: { value: string; goodWhenDown?: boolean; className?: string }) {
  const down = value.trim().startsWith("-") || value.trim().startsWith("−");
  const good = goodWhenDown ? down : !down;
  return <span className={cn("num text-[13px] font-medium", good ? "text-[var(--good)]" : "text-[var(--ink-3)]", className)}>{value}</span>;
}

/** A share of a whole, drawn as a ring with the figure in the middle. */
export function Ring({ value, size = 56, stroke = 5, label, children }: { value: number; size?: number; stroke?: number; label: string; children?: React.ReactNode }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const gap = 4;
  const on = Math.max(0, Math.min(1, value)) * c;
  return (
    <div className="relative grid shrink-0 place-items-center" style={{ width: size, height: size }} role="img" aria-label={label}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--series-2)" strokeWidth={stroke} strokeDasharray={`${Math.max(0, c - on - gap)} ${c}`} strokeDashoffset={-(on + gap / 2)} strokeLinecap="round" />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--accent)" strokeWidth={stroke} strokeDasharray={`${Math.max(0, on - gap)} ${c}`} strokeDashoffset={-gap / 2} strokeLinecap="round" />
      </svg>
      {children && <div className="absolute inset-0 grid place-items-center text-center">{children}</div>}
    </div>
  );
}

// ── Popover plumbing ─────────────────────────────────────────────────────────

function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, close]);
  return ref;
}

interface Option {
  value: string;
  label: string;
  hint?: string;
}

function OptionList({
  id,
  options,
  value,
  onPick,
  className,
}: {
  id: string;
  options: Option[];
  value: string;
  onPick: (v: string) => void;
  className?: string;
}) {
  const [active, setActive] = useState(Math.max(0, options.findIndex((o) => o.value === value)));
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => listRef.current?.focus(), []);
  return (
    <ul
      id={id}
      ref={listRef}
      role="listbox"
      tabIndex={-1}
      aria-activedescendant={`${id}-${active}`}
      onKeyDown={(e) => {
        if (e.key === "ArrowDown") (e.preventDefault(), setActive((a) => Math.min(options.length - 1, a + 1)));
        if (e.key === "ArrowUp") (e.preventDefault(), setActive((a) => Math.max(0, a - 1)));
        if (e.key === "Enter" || e.key === " ") (e.preventDefault(), onPick(options[active]!.value));
      }}
      className={cn("pop absolute z-30 mt-1.5 max-h-72 min-w-full overflow-auto p-1 outline-none", className)}
    >
      {options.map((o, i) => (
        <li
          key={o.value}
          id={`${id}-${i}`}
          role="option"
          aria-selected={o.value === value}
          onMouseEnter={() => setActive(i)}
          onClick={() => onPick(o.value)}
          className={cn(
            "flex cursor-pointer items-center justify-between gap-6 rounded-[8px] px-2.5 py-2 text-[13px]",
            i === active ? "bg-[var(--sunken)] text-[var(--ink)]" : "text-[var(--ink-2)]",
          )}
        >
          <span className="flex flex-col">
            <span className={cn(o.value === value && "font-medium text-[var(--ink)]")}>{o.label}</span>
            {o.hint && <span className="text-[11.5px] text-[var(--ink-3)]">{o.hint}</span>}
          </span>
          {o.value === value && <Check className="h-3.5 w-3.5 text-[var(--accent)]" />}
        </li>
      ))}
    </ul>
  );
}

/** The quiet period picker in a panel's corner: "7D ⌄". */
export function MicroSelect({ value, options, onChange, label, align = "end" }: { value: string; options: Option[]; onChange: (v: string) => void; label: string; align?: "start" | "end" }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const ref = useDismiss(open, () => setOpen(false));
  const current = options.find((o) => o.value === value);
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label={`${label}: ${current?.label}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
        className="data flex h-7 cursor-pointer items-center gap-1 rounded-[8px] px-1.5 text-[12px] text-[var(--ink-3)] transition-colors hover:bg-[var(--sunken)] hover:text-[var(--ink)]"
      >
        {current?.value}
        <ChevronDown className={cn("h-3 w-3 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <OptionList
          id={id}
          options={options}
          value={value}
          onPick={(v) => (onChange(v), setOpen(false))}
          className={cn("w-44", align === "end" ? "right-0" : "left-0")}
        />
      )}
    </div>
  );
}

/** A form select: labelled, with its choices in a floating list. */
export function Select({
  label,
  value,
  options,
  onChange,
  placeholder = "Choose…",
  helper,
}: {
  label: string;
  value: string;
  options: Option[];
  onChange: (v: string) => void;
  placeholder?: string;
  helper?: string;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const ref = useDismiss(open, () => setOpen(false));
  const current = options.find((o) => o.value === value);
  return (
    <div ref={ref} className="relative">
      <span id={`${id}-label`} className="mb-1.5 block text-[12.5px] font-medium text-[var(--ink-2)]">
        {label}
      </span>
      <button
        type="button"
        aria-labelledby={`${id}-label`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          "flex h-10 w-full cursor-pointer items-center justify-between gap-3 rounded-[11px] border bg-[var(--raised)] px-3 text-left text-[13.5px] transition-[border-color,box-shadow]",
          open ? "border-[color:var(--accent)] shadow-[var(--focus)]" : "border-[color:var(--hairline-strong)] hover:border-[color:var(--ink-3)]",
        )}
      >
        <span className={current ? "text-[var(--ink)]" : "text-[var(--ink-3)]"}>{current?.label ?? placeholder}</span>
        <ChevronDown className={cn("h-4 w-4 text-[var(--ink-3)] transition-transform", open && "rotate-180")} />
      </button>
      {helper && <p className="mt-1.5 text-[12px] text-[var(--ink-3)]">{helper}</p>}
      {open && <OptionList id={`${id}-list`} options={options} value={value} onPick={(v) => (onChange(v), setOpen(false))} className="w-full" />}
    </div>
  );
}

// ── Search ───────────────────────────────────────────────────────────────────

/** Search inside a panel: a filled pill that narrows the list under it. */
export function FieldSearch({ placeholder, value, onChange }: { placeholder: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="flex h-9 w-full items-center gap-2 rounded-full bg-[var(--sunken)] px-3.5 text-[var(--ink-3)] transition-shadow focus-within:shadow-[var(--focus)] focus-within:bg-[var(--raised)]">
      <Search className="h-4 w-4 shrink-0" />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={placeholder}
        placeholder={placeholder}
        className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)] focus-visible:shadow-none"
      />
    </label>
  );
}

// ── Form fields ──────────────────────────────────────────────────────────────

export function Field({
  label,
  helper,
  error,
  prefix,
  suffix,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { label: string; helper?: string; error?: string; prefix?: string; suffix?: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-[12.5px] font-medium text-[var(--ink-2)]">
        {label}
      </label>
      <div
        className={cn(
          "flex h-10 items-center rounded-[11px] border bg-[var(--raised)] transition-[border-color,box-shadow]",
          error
            ? "border-[color:var(--bad)] focus-within:shadow-[0_0_0_3px_var(--bad-tint)]"
            : "border-[color:var(--hairline-strong)] hover:border-[color:var(--ink-3)] focus-within:border-[color:var(--accent)] focus-within:shadow-[var(--focus)]",
          props.disabled && "bg-[var(--sunken)] opacity-70",
        )}
      >
        {prefix && <span className="data pl-3 text-[12px] text-[var(--ink-3)]">{prefix}</span>}
        <input
          id={id}
          aria-invalid={Boolean(error)}
          aria-describedby={helper || error ? `${id}-note` : undefined}
          className="h-full min-w-0 flex-1 bg-transparent px-3 text-[13.5px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)] focus-visible:shadow-none disabled:cursor-not-allowed"
          {...props}
        />
        {suffix && <span className="data pr-3 text-[12px] text-[var(--ink-3)]">{suffix}</span>}
      </div>
      {(error || helper) && (
        <p id={`${id}-note`} className={cn("mt-1.5 text-[12px]", error ? "text-[var(--bad)]" : "text-[var(--ink-3)]")}>
          {error ?? helper}
        </p>
      )}
    </div>
  );
}

/**
 * Folder tabs over a panel. The selected background slides between tabs; the
 * panel beneath should drop its top-left radius while the first tab is
 * selected (see `FolderTabs.firstSelected`).
 */
export function FolderTabs<T extends string>({ tabs, value, onChange, label, className }: { tabs: readonly T[]; value: T; onChange: (v: T) => void; label: string; className?: string }) {
  const listRef = useRef<HTMLDivElement>(null);
  const [slider, setSlider] = useState<{ x: number; w: number } | null>(null);
  const [animate, setAnimate] = useState(false);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const measure = () => {
      const el = list.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
      if (el) setSlider({ x: el.offsetLeft, w: el.offsetWidth });
    };
    measure();
    // Web fonts arriving, or the panel resizing, change tab widths after the first paint.
    const ro = new ResizeObserver(measure);
    list.querySelectorAll('[role="tab"]').forEach((t) => ro.observe(t));
    return () => ro.disconnect();
  }, [value, tabs]);

  useEffect(() => {
    if (!slider || animate) return;
    const id = requestAnimationFrame(() => setAnimate(true));
    return () => cancelAnimationFrame(id);
  }, [slider, animate]);

  const move = (e: React.KeyboardEvent) => {
    const i = tabs.indexOf(value);
    const next = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : null;
    if (next === null) return;
    e.preventDefault();
    const at = (next + tabs.length) % tabs.length;
    onChange(tabs[at]!);
    listRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')[at]?.focus();
  };

  return (
    <div ref={listRef} role="tablist" aria-label={label} onKeyDown={move} data-ready={slider ? "" : undefined} className={cn("folder-tabs", className)}>
      {slider && (
        <span
          aria-hidden
          className="folder-tab-slider"
          data-animate={animate ? "" : undefined}
          data-first={value === tabs[0] ? "" : undefined}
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
      {tabs.map((t) => (
        <button key={t} type="button" role="tab" aria-selected={value === t} tabIndex={value === t ? 0 : -1} onClick={() => onChange(t)} className="folder-tab">
          <span aria-hidden>{t}</span>
          <span>{t}</span>
        </button>
      ))}
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: Array<{ value: T; label: React.ReactNode; aria?: string }>; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-[12px] bg-[var(--sunken)] p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          aria-label={o.aria}
          onClick={() => onChange(o.value)}
          className={cn(
            "flex h-7 cursor-pointer items-center justify-center rounded-[9px] px-3 text-[12.5px] transition-[background-color,color,box-shadow]",
            o.value === value ? "bg-[var(--raised)] font-medium text-[var(--ink)] shadow-[var(--shadow-raised)]" : "text-[var(--ink-2)] hover:text-[var(--ink)]",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-4 text-[13.5px]">
      <span>{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={cn(
          "relative h-[22px] w-[38px] shrink-0 cursor-pointer rounded-full transition-colors",
          checked ? "bg-[var(--accent)]" : "bg-[var(--hairline-strong)]",
        )}
      >
        <span className={cn("absolute top-[3px] h-4 w-4 rounded-full bg-white shadow-sm transition-[left]", checked ? "left-[19px]" : "left-[3px]")} />
      </button>
    </label>
  );
}

export function Checkbox({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 text-[13.5px]">
      <button
        type="button"
        role="checkbox"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={cn(
          "mt-0.5 grid h-[18px] w-[18px] shrink-0 cursor-pointer place-items-center rounded-[6px] border transition-colors",
          checked ? "border-[color:var(--accent)] bg-[var(--accent)] text-white" : "border-[color:var(--hairline-strong)] bg-[var(--raised)]",
        )}
      >
        {checked && <Check className="h-3 w-3" strokeWidth={3} />}
      </button>
      <span>
        {label}
        {hint && <span className="block text-[12px] text-[var(--ink-3)]">{hint}</span>}
      </span>
    </label>
  );
}

export function Radio({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  return (
    <label className="flex cursor-pointer items-center gap-2.5 text-[13.5px]">
      <button
        type="button"
        role="radio"
        aria-checked={checked}
        onClick={onChange}
        className={cn(
          "grid h-[18px] w-[18px] shrink-0 cursor-pointer place-items-center rounded-full border bg-[var(--raised)] transition-colors",
          checked ? "border-[color:var(--accent)]" : "border-[color:var(--hairline-strong)]",
        )}
      >
        {checked && <span className="h-2 w-2 rounded-full bg-[var(--accent)]" />}
      </button>
      {label}
    </label>
  );
}
