"use client";

import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowUpRight, BarChart3, Boxes, Clock, CornerDownLeft, Package, Plus, Receipt, Search, User, Users, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { SALES } from "./data";

type Hit = {
  id: string;
  group: string;
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  sub?: string;
  meta?: string;
  query?: string;
};

const CATALOGUE = [
  { name: "Ducab 3-core 2.5mm² cable, 100 m", sku: "EL-CBL-3CX25-100M", stock: "4 rolls", price: "412.00" },
  { name: "Ducab 3-core 4mm² cable, 100 m", sku: "EL-CBL-3CX40-100M", stock: "22 rolls", price: "618.00" },
  { name: "Jotun Fenomastic Pure White, 4 L", sku: "PT-JOT-FPW-4L", stock: "7 tins", price: "96.50" },
  { name: "Schneider 13A switched socket", sku: "EL-SW-SCH-13A", stock: "Out of stock", price: "14.25" },
  { name: "PVC elbow 90° ½\"", sku: "PL-PVC-EL90-050", stock: "1,240 pcs", price: "1.75" },
  { name: "Philips LED panel 60×60, 40 W", sku: "LT-PHL-PNL-6060", stock: "86 pcs", price: "68.00" },
];

const RECENT: Hit[] = [
  { id: "r1", group: "Recent", icon: Clock, title: "Ducab cable", query: "Ducab" },
  { id: "r2", group: "Recent", icon: Clock, title: "INV-SHJ-2026-004790", query: "004790" },
  { id: "r3", group: "Recent", icon: Clock, title: "Al Noor Contracting", query: "Al Noor" },
];

const JUMP: Hit[] = [
  { id: "j1", group: "Go to", icon: Plus, title: "New sale", meta: "Alt N" },
  { id: "j2", group: "Go to", icon: Boxes, title: "Stock levels" },
  { id: "j3", group: "Go to", icon: Users, title: "Customers" },
  { id: "j4", group: "Go to", icon: BarChart3, title: "Reports" },
];

function search(q: string): Hit[] {
  const needle = q.trim().toLowerCase();
  if (!needle) return [...RECENT, ...JUMP];
  const has = (...xs: Array<string | null | undefined>) => xs.some((x) => x?.toLowerCase().includes(needle));
  const products: Hit[] = CATALOGUE.filter((p) => has(p.name, p.sku)).map((p) => ({
    id: `p-${p.sku}`,
    group: "Products",
    icon: Package,
    title: p.name,
    sub: p.sku,
    meta: `AED ${p.price}`,
  }));
  const sales: Hit[] = SALES.filter((s) => has(s.number, s.customer)).map((s) => ({
    id: `s-${s.id}`,
    group: "Sales",
    icon: Receipt,
    title: s.number,
    sub: `${s.customer ?? "Walk-in"} · ${s.when}`,
    meta: s.total,
  }));
  const seen = new Set<string>();
  const customers: Hit[] = SALES.filter((s) => s.customer && has(s.customer, s.phone) && !seen.has(s.customer) && seen.add(s.customer)).map((s) => ({
    id: `c-${s.id}`,
    group: "Customers",
    icon: User,
    title: s.customer!,
    sub: s.phone,
  }));
  return [...products.slice(0, 4), ...sales.slice(0, 3), ...customers.slice(0, 3)];
}

function Highlight({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  const at = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <mark className="rounded-[3px] bg-[var(--accent-tint)] px-px text-[var(--accent-text)]">{text.slice(at, at + q.length)}</mark>
      {text.slice(at + q.length)}
    </>
  );
}

/**
 * The page search. A raised pill on the canvas; focusing it (or Ctrl K) opens
 * recent searches and shortcuts, and typing replaces them with products, sales
 * and customers grouped by kind. Works from the keyboard as a combobox.
 */
export function CommandSearch() {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const hits = useMemo(() => search(q), [q]);

  useEffect(() => setActive(0), [q]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const pick = (hit: Hit) => {
    if (hit.query) {
      setQ(hit.query);
      return;
    }
    setOpen(false);
    inputRef.current?.blur();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
      if (hits.length) setActive((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length);
    } else if (e.key === "Enter" && open && hits[active]) {
      e.preventDefault();
      pick(hits[active]!);
    } else if (e.key === "Escape") {
      if (open) setOpen(false);
      else setQ("");
    }
  };

  const listId = `${id}-results`;
  const optionId = (i: number) => `${id}-opt-${i}`;
  let lastGroup = "";

  return (
    <div className="relative min-w-0 max-w-[560px] flex-1">
      <div className="search-pill flex h-11 items-center gap-2.5 rounded-full bg-[var(--raised)] pl-4 pr-1.5 shadow-[var(--shadow-raised)]">
        <Search className="h-[18px] w-[18px] shrink-0 text-[var(--ink-3)]" aria-hidden />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-label="Search products, sales and customers"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && hits.length ? optionId(active) : undefined}
          value={q}
          onChange={(e) => (setQ(e.target.value), setOpen(true))}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
          placeholder="Search products, invoices, customers…"
          className="h-full min-w-0 flex-1 bg-transparent text-[14px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)] focus-visible:shadow-none"
        />
        {q && (
          <button
            type="button"
            aria-label="Clear search"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => (setQ(""), inputRef.current?.focus())}
            className="grid h-7 w-7 shrink-0 cursor-pointer place-items-center rounded-full text-[var(--ink-3)] hover:bg-[var(--sunken)] hover:text-[var(--ink)]"
          >
            <X className="h-4 w-4" />
          </button>
        )}
        <kbd className="data hidden h-7 shrink-0 items-center rounded-full bg-[var(--sunken)] px-2.5 text-[11px] text-[var(--ink-3)] sm:flex">{open ? "Esc" : "Ctrl K"}</kbd>
      </div>

      {open && (
        <div className="pop absolute inset-x-0 top-[calc(100%+8px)] z-30 overflow-hidden" onMouseDown={(e) => e.preventDefault()}>
          <ul id={listId} role="listbox" aria-label="Search results" className="max-h-[420px] overflow-y-auto p-1.5">
            {hits.map((h, i) => {
              const header = h.group !== lastGroup;
              lastGroup = h.group;
              return (
                <React.Fragment key={h.id}>
                  {header && (
                    <li role="presentation" className={cn("px-2.5 pb-1 text-[11.5px] font-medium text-[var(--ink-3)]", i === 0 ? "pt-1.5" : "pt-3")}>
                      {h.group}
                    </li>
                  )}
                  <li
                    id={optionId(i)}
                    role="option"
                    aria-selected={i === active}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => pick(h)}
                    className={cn("flex cursor-pointer items-center gap-3 rounded-[12px] px-2.5 py-2", i === active && "bg-[var(--sunken)]")}
                  >
                    <span className={cn("grid h-8 w-8 shrink-0 place-items-center rounded-[10px] text-[var(--ink-2)]", h.query ? "" : "bg-[var(--panel)]")}>
                      <h.icon className="h-4 w-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className={cn("block truncate text-[13.5px]", h.group === "Sales" && "data text-[12.5px]")}>
                        <Highlight text={h.title} query={q} />
                      </span>
                      {h.sub && (
                        <span className={cn("block truncate text-[11.5px] text-[var(--ink-3)]", h.group === "Products" && "data")}>
                          <Highlight text={h.sub} query={q} />
                        </span>
                      )}
                    </span>
                    {h.meta && <span className={cn("shrink-0 text-[12.5px] text-[var(--ink-2)]", h.group === "Go to" ? "data text-[11px] text-[var(--ink-3)]" : "num")}>{h.meta}</span>}
                    {i === active && !h.meta && <ArrowUpRight className="h-4 w-4 shrink-0 text-[var(--ink-3)]" aria-hidden />}
                  </li>
                </React.Fragment>
              );
            })}
            {!hits.length && (
              <li role="presentation" className="px-3 py-8 text-center text-[13px] text-[var(--ink-2)]">
                Nothing matches “{q.trim()}”.
                <span className="mt-1 block text-[12px] text-[var(--ink-3)]">Try a SKU, an invoice number or a customer’s phone.</span>
              </li>
            )}
          </ul>
          <div className="data flex items-center gap-4 border-t border-[color:var(--hairline)] px-4 py-2 text-[10.5px] text-[var(--ink-3)]">
            <span>↑ ↓ move</span>
            <span className="flex items-center gap-1">
              <CornerDownLeft className="h-3 w-3" /> open
            </span>
            <span>esc close</span>
          </div>
        </div>
      )}
    </div>
  );
}
