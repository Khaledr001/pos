"use client";

import * as React from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Clock, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { SelectField } from "@/components/ui/select";
import { addDays, addMonths, iso, monthGrid, parse, placePopover, sameDay, startOfMonth, WEEKDAYS } from "@/components/ui/date-range-picker";

/**
 * One date, picked from a calendar that opens under the field. It replaces
 * `<input type="date">`, whose look and behaviour differ in every browser.
 *
 * The value goes in and out as "YYYY-MM-DD" on the viewer's own calendar, the
 * same string the native input used, so a page swaps one for the other without
 * touching its state. "" means no date.
 *
 * Inside a dialog it opens in place and pushes the content down: a dialog is
 * transformed and scrolls, so a floating panel would be clipped by it.
 */

const MONTH_FMT = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });
const MONTH_SHORT_FMT = new Intl.DateTimeFormat(undefined, { month: "short" });
const VALUE_FMT = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });
const FULL_FMT = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });

export function formatDateValue(value: string): string {
  const d = parse(value);
  return d ? VALUE_FMT.format(d) : "";
}

/** Clamps a day into [min, max]; either bound may be absent. */
function clamp(day: Date, min: Date | null, max: Date | null): Date {
  if (min && day < min) return min;
  if (max && day > max) return max;
  return day;
}

export interface DatePickerProps {
  value: string;
  onChange: (value: string) => void;
  id?: string;
  placeholder?: string;
  /** Earliest and latest choosable day, "YYYY-MM-DD". */
  min?: string;
  max?: string;
  /** Show the × that empties the field. On by default: most dates here are optional. */
  clearable?: boolean;
  disabled?: boolean;
  /** The accessible name when there is no visible <label htmlFor={id}>. */
  "aria-label"?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
  /** Force where the calendar opens; by default it opens in place inside a dialog and floats elsewhere. */
  inline?: boolean;
  className?: string;
}

export function DatePicker({
  value,
  onChange,
  id,
  placeholder = "Pick a date",
  min,
  max,
  clearable = true,
  disabled,
  "aria-label": ariaLabel,
  "aria-describedby": describedBy,
  "aria-invalid": invalid,
  inline,
  className,
}: DatePickerProps) {
  const [open, setOpen] = React.useState(false);
  const [view, setView] = React.useState<"days" | "months">("days");
  const [month, setMonth] = React.useState(() => startOfMonth(new Date()));
  const [focused, setFocused] = React.useState<Date>(() => new Date());
  const [mode, setMode] = React.useState<"inline" | "popover">("popover");
  const [placement, setPlacement] = React.useState<{ left: number; top: number; maxHeight?: number } | null>(null);
  const rootRef = React.useRef<HTMLDivElement>(null);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const panelRef = React.useRef<HTMLDivElement>(null);
  const gridRef = React.useRef<HTMLDivElement>(null);
  const panelId = React.useId();

  const selected = parse(value);
  const minDate = min ? parse(min) : null;
  const maxDate = max ? parse(max) : null;
  const today = new Date();
  const todayDay = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const outOfRange = (d: Date) => (!!minDate && d < minDate) || (!!maxDate && d > maxDate);

  function openPanel() {
    const anchor = clamp(selected ?? todayDay, minDate, maxDate);
    setMonth(startOfMonth(anchor));
    setFocused(anchor);
    setView("days");
    const inDialog = !!rootRef.current?.closest('[role="dialog"]');
    setMode(inline ?? inDialog ? "inline" : "popover");
    setPlacement(null);
    setOpen(true);
  }

  const close = React.useCallback((returnFocus = true) => {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  }, []);

  function choose(day: Date) {
    if (outOfRange(day)) return;
    onChange(iso(day));
    close();
  }

  // Outside click closes. Escape closes the calendar only: the listener runs in
  // the capture phase on window, ahead of a surrounding dialog's own Escape
  // handler, and marks the key handled so the dialog stays open.
  React.useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) close(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      if (view === "months") setView("days");
      else close();
    };
    document.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open, view, close]);

  const place = React.useCallback(() => {
    const panel = panelRef.current;
    const anchor = rootRef.current;
    if (!panel || !anchor) return;
    setPlacement(placePopover(anchor.getBoundingClientRect(), panel.offsetWidth, panel.scrollHeight, window.innerWidth, window.innerHeight));
  }, []);

  React.useLayoutEffect(() => {
    if (open && mode === "popover") place();
  }, [open, mode, view, month, place]);

  React.useEffect(() => {
    if (!open || mode !== "popover") return;
    window.addEventListener("resize", place);
    // Capture, so a scrolling container anywhere above moves the panel too.
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, mode, place]);

  // Keyboard focus follows `focused` while the day grid is showing. A floating
  // panel is hidden for the one render before it is measured, and a hidden
  // button cannot take focus, so this waits for the placement.
  const ready = mode === "inline" || placement !== null;
  React.useEffect(() => {
    if (!open || view !== "days" || !ready) return;
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-date="${iso(focused)}"]`)?.focus({ preventScroll: true });
  }, [open, view, focused, month, ready]);

  function moveFocus(next: Date) {
    setFocused(next);
    if (next.getMonth() !== month.getMonth() || next.getFullYear() !== month.getFullYear()) setMonth(startOfMonth(next));
  }

  function onGridKey(e: React.KeyboardEvent) {
    const steps: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (e.key in steps) {
      e.preventDefault();
      moveFocus(addDays(focused, steps[e.key]!));
    } else if (e.key === "PageUp" || e.key === "PageDown") {
      e.preventDefault();
      const delta = (e.key === "PageUp" ? -1 : 1) * (e.shiftKey ? 12 : 1);
      moveFocus(new Date(focused.getFullYear(), focused.getMonth() + delta, Math.min(focused.getDate(), 28)));
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      // To the start or end of the week (Monday-first).
      const offset = (focused.getDay() + 6) % 7;
      moveFocus(addDays(focused, e.key === "Home" ? -offset : 6 - offset));
    }
  }

  const label = selected ? VALUE_FMT.format(selected) : placeholder;
  const navButton =
    "flex size-8 cursor-pointer items-center justify-center rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-30";

  return (
    <div ref={rootRef} className={cn("relative min-w-0", className)}>
      <div
        className={cn(
          "flex h-10 items-stretch rounded-[10px] border border-input bg-raised shadow-[0_1px_2px_rgb(20_22_28/0.04)] transition-[border-color,box-shadow] hover:border-faint focus-within:border-primary focus-within:ring-[3px] focus-within:ring-primary/20",
          invalid && "border-destructive",
          disabled && "cursor-not-allowed bg-sunken opacity-60 hover:border-input",
        )}
      >
        <button
          ref={triggerRef}
          id={id}
          type="button"
          disabled={disabled}
          onClick={() => (open ? close() : openPanel())}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          aria-label={ariaLabel ? `${ariaLabel}: ${selected ? label : "not set"}` : undefined}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-[9px] pl-3 pr-2 text-left text-sm focus-visible:outline-none disabled:cursor-not-allowed"
        >
          <CalendarDays aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />
          <span className={cn("truncate tabular-nums", !selected && "text-faint")}>{label}</span>
        </button>
        {clearable && selected && !disabled && (
          <button
            type="button"
            onClick={() => {
              onChange("");
              triggerRef.current?.focus();
            }}
            aria-label="Clear date"
            className="mr-1 flex w-7 shrink-0 cursor-pointer items-center justify-center self-center rounded-md py-1.5 text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {open && (
        <div
          ref={panelRef}
          id={panelId}
          role="dialog"
          aria-modal="false"
          aria-label="Choose a date"
          style={
            mode === "popover"
              ? { position: "fixed", left: placement?.left ?? 0, top: placement?.top ?? 0, maxHeight: placement?.maxHeight, visibility: placement ? "visible" : "hidden" }
              : undefined
          }
          className={cn(
            "bg-popover p-4 text-popover-foreground",
            mode === "popover" ? "z-50 w-75 overflow-y-auto rounded-panel shadow-pop" : "mt-2 w-full max-w-85 rounded-xl border border-border",
          )}
        >
          <div className="mb-3 flex h-8 items-center justify-between">
            <button
              type="button"
              onClick={() => setMonth((m) => addMonths(m, view === "days" ? -1 : -12))}
              aria-label={view === "days" ? "Previous month" : "Previous year"}
              className={navButton}
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setView((v) => (v === "days" ? "months" : "days"))}
              aria-label={view === "days" ? `${MONTH_FMT.format(month)}, choose another month` : `${month.getFullYear()}, back to days`}
              className="cursor-pointer rounded-lg px-2 py-1 text-sm font-bold hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span aria-live="polite">{view === "days" ? MONTH_FMT.format(month) : month.getFullYear()}</span>
            </button>
            <button
              type="button"
              onClick={() => setMonth((m) => addMonths(m, view === "days" ? 1 : 12))}
              aria-label={view === "days" ? "Next month" : "Next year"}
              className={navButton}
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          {view === "days" ? (
            <div ref={gridRef} role="grid" aria-label={MONTH_FMT.format(month)} onKeyDown={onGridKey} className="grid grid-cols-7 gap-y-1">
              {WEEKDAYS.map((d) => (
                <div key={d} role="columnheader" aria-label={d} className="pb-1 text-center text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  {d}
                </div>
              ))}
              {monthGrid(month).map((day) => {
                const inMonth = day.getMonth() === month.getMonth();
                if (!inMonth) {
                  return (
                    <div key={iso(day)} role="gridcell" className="flex h-9 items-center justify-center">
                      <span aria-hidden="true" className="text-sm tabular-nums text-muted-foreground/40">{day.getDate()}</span>
                    </div>
                  );
                }
                const isSelected = sameDay(day, selected);
                const isToday = sameDay(day, todayDay);
                const blocked = outOfRange(day);
                return (
                  <div key={iso(day)} role="gridcell" aria-selected={isSelected} className="flex h-9 items-center justify-center">
                    <button
                      type="button"
                      data-date={iso(day)}
                      tabIndex={sameDay(day, focused) ? 0 : -1}
                      disabled={blocked}
                      onClick={() => choose(day)}
                      onFocus={() => setFocused(day)}
                      aria-label={FULL_FMT.format(day)}
                      aria-current={isToday ? "date" : undefined}
                      className={cn(
                        "flex size-9 cursor-pointer items-center justify-center rounded-full text-sm tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:text-muted-foreground/40 disabled:no-underline",
                        isSelected ? "bg-primary font-semibold text-primary-foreground" : "text-foreground hover:bg-secondary disabled:hover:bg-transparent",
                        isToday && !isSelected && "font-bold underline decoration-2 underline-offset-4",
                      )}
                    >
                      {day.getDate()}
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-1.5" role="group" aria-label={`Months of ${month.getFullYear()}`}>
              {Array.from({ length: 12 }, (_, i) => new Date(month.getFullYear(), i, 1)).map((m) => {
                const current = m.getMonth() === month.getMonth();
                // A month is out of reach only when every day in it is.
                const blocked = (!!maxDate && m > maxDate) || (!!minDate && new Date(m.getFullYear(), m.getMonth() + 1, 0) < minDate);
                return (
                  <button
                    key={m.getMonth()}
                    type="button"
                    disabled={blocked}
                    onClick={() => {
                      setMonth(m);
                      setFocused(clamp(new Date(m.getFullYear(), m.getMonth(), Math.min(focused.getDate(), 28)), minDate, maxDate));
                      setView("days");
                    }}
                    aria-pressed={current}
                    className={cn(
                      "h-10 cursor-pointer rounded-lg text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40",
                      current ? "bg-primary/10 font-semibold text-primary-text" : "hover:bg-secondary",
                    )}
                  >
                    {MONTH_SHORT_FMT.format(m)}
                  </button>
                );
              })}
            </div>
          )}

          <div className="mt-3 flex items-center justify-between border-t border-border pt-3">
            <button
              type="button"
              disabled={outOfRange(todayDay)}
              onClick={() => choose(todayDay)}
              className="cursor-pointer rounded-lg px-2 py-1.5 text-xs font-semibold text-primary-text hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40"
            >
              Today
            </button>
            {clearable && selected && (
              <button
                type="button"
                onClick={() => {
                  onChange("");
                  close();
                }}
                className="cursor-pointer rounded-lg px-2 py-1.5 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Clear
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Time ────────────────────────────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, "0");

/** "HH:mm" every `step` minutes across the day, plus `keep` if it falls between steps. */
export function timeOptions(step = 15, keep?: string): string[] {
  const times: string[] = [];
  for (let m = 0; m < 24 * 60; m += step) times.push(`${pad(Math.floor(m / 60))}:${pad(m % 60)}`);
  if (keep && /^\d{2}:\d{2}$/.test(keep) && !times.includes(keep)) times.push(keep);
  return times.sort();
}

/**
 * A time of day, chosen from a list, as "HH:mm" — the value `<input type="time">`
 * gave. 24-hour, the way opening hours are written here.
 */
export function TimePicker({
  value,
  onChange,
  id,
  step = 15,
  placeholder = "Pick a time",
  disabled,
  "aria-label": ariaLabel,
  "aria-describedby": describedBy,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  id?: string;
  /** Minutes between choices. */
  step?: number;
  placeholder?: string;
  disabled?: boolean;
  "aria-label"?: string;
  "aria-describedby"?: string;
  className?: string;
}) {
  const options = React.useMemo(() => timeOptions(step, value).map((t) => ({ value: t, label: t })), [step, value]);
  return (
    <div className={cn("relative", className)}>
      <Clock aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      <SelectField
        id={id}
        value={value}
        onValueChange={onChange}
        options={options}
        placeholder={placeholder}
        label={ariaLabel}
        aria-describedby={describedBy}
        disabled={disabled}
        className="pl-9 tabular-nums"
        contentClassName="max-h-64"
      />
    </div>
  );
}

/**
 * A date and a time together, as "YYYY-MM-DDTHH:mm" — the value
 * `<input type="datetime-local">` gave. Picking a date before a time fills in
 * the time with `defaultTime`.
 */
export function DateTimePicker({
  value,
  onChange,
  id,
  defaultTime = "23:59",
  min,
  "aria-describedby": describedBy,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  id?: string;
  defaultTime?: string;
  /** Earliest choosable day, "YYYY-MM-DD". */
  min?: string;
  "aria-describedby"?: string;
  className?: string;
}) {
  const [date = "", time = ""] = value ? value.split("T") : [];
  const hhmm = time.slice(0, 5);
  return (
    <div className={cn("grid grid-cols-[minmax(0,1fr)_7.5rem] gap-2", className)}>
      <DatePicker
        id={id}
        value={date}
        min={min}
        aria-describedby={describedBy}
        onChange={(d) => onChange(d ? `${d}T${hhmm || defaultTime}` : "")}
      />
      <TimePicker
        value={hhmm}
        aria-label="Time"
        disabled={!date}
        placeholder="Time"
        onChange={(t) => onChange(date ? `${date}T${t}` : "")}
      />
    </div>
  );
}
