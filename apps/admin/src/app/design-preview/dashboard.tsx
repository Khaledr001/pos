"use client";

import React, { useMemo, useState } from "react";
import {
  ArrowUpRight,
  Cable,
  ChevronDown,
  Lightbulb,
  MoreHorizontal,
  PaintBucket,
  Pencil,
  Printer,
  SlidersHorizontal,
  Undo2,
  Wrench,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Btn, Delta, FolderTabs, MicroSelect, Ring, Status, Tag, type Tone } from "./ui";
import { HourCapsules, TrendChart, TrendLegend, type SeriesKey } from "./charts";
import { HOURLY, SALES, STOCK_ALERTS, TOP_SELLERS, TREND, type SaleState } from "./data";

const KPIS = [
  { label: "Net sales", value: "AED 48,215", delta: "+6.2%" },
  { label: "Transactions", value: "1,284", delta: "+4.1%" },
  { label: "Average basket", value: "AED 37.55", delta: "−1.8%" },
  { label: "Gross margin", value: "31.4%", delta: "+0.6" },
  { label: "Returns", value: "AED 1,120", delta: "−12%", goodWhenDown: true },
  { label: "VAT collected", value: "AED 2,410", delta: "+6.2%" },
];

const STATE: Record<SaleState, { label: string; tone: Tone }> = {
  paid: { label: "Paid", tone: "good" },
  on_account: { label: "On account", tone: "warn" },
  returned: { label: "Returned", tone: "info" },
  voided: { label: "Voided", tone: "bad" },
  e_invoice: { label: "E-invoice sent", tone: "neutral" },
};

/** Column widths, shared by the table and the expanded row so they line up. Null takes the rest. */
const COLS: Array<number | null> = [100, 156, null, 96, 116, 84, 28];

const TABS = ["Recent sales", "Returns", "On account", "Quotations", "E-invoices"] as const;

const PRODUCT_ICON = { pipe: Wrench, paint: PaintBucket, cable: Cable, light: Lightbulb };

export function Dashboard() {
  const [range, setRange] = useState("3M");
  const [visible, setVisible] = useState<Record<SeriesKey, boolean>>({ sales: true, lastYear: true, online: true });
  const [tab, setTab] = useState<(typeof TABS)[number]>(TABS[0]);
  const [open, setOpen] = useState<string | null>("s4");
  const [branchRange, setBranchRange] = useState("Today");
  const [hourRange, setHourRange] = useState("Today");

  const data = useMemo(() => (range === "1M" ? TREND.slice(-31) : TREND), [range]);

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_300px] 2xl:grid-cols-[minmax(0,1fr)_340px]">
      <div className="min-w-0 space-y-5">
        {/* Headline figures */}
        <section aria-label="This month" className="raised grid grid-cols-2 sm:grid-cols-3 2xl:grid-cols-6">
          {KPIS.map((k, i) => (
            <div key={k.label} className={cn("px-5 py-4", i > 0 && "2xl:border-l", i % 3 !== 0 && "sm:border-l", i % 2 === 1 && "border-l sm:border-l-0", "border-[color:var(--hairline)]")}>
              <p className="text-[13px] text-[var(--ink-2)]">{k.label}</p>
              <p className="mt-1 flex flex-wrap items-baseline gap-x-2">
                <span className="num text-[20px] font-semibold tracking-[-0.01em]">{k.value}</span>
                <Delta value={k.delta} goodWhenDown={k.goodWhenDown} />
              </p>
            </div>
          ))}
        </section>

        {/* Trend */}
        <section className="panel px-5 pb-3 pt-4" aria-labelledby="trend-title">
          <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 id="trend-title" className="flex items-center gap-2 text-[16px] font-semibold">
                Sales trend
                <button type="button" aria-label="Sales trend options" className="cursor-pointer rounded-[6px] text-[var(--ink-3)] hover:text-[var(--ink)]">
                  <MoreHorizontal className="h-4 w-4" />
                </button>
              </h2>
              <div className="mt-2">
                <TrendLegend visible={visible} onToggle={(k) => setVisible((v) => ({ ...v, [k]: !v[k] }))} />
              </div>
            </div>
            <MicroSelect
              label="Period"
              value={range}
              onChange={setRange}
              options={[
                { value: "1M", label: "Last month" },
                { value: "3M", label: "Last 3 months" },
              ]}
            />
          </div>
          <div className="pt-5">
            <TrendChart data={data} visible={visible} />
          </div>
        </section>

        {/* Tabbed documents */}
        <section aria-label="Documents">
          <div className="flex items-end justify-between">
            <FolderTabs tabs={TABS} value={tab} onChange={setTab} label="Document lists" className="-mb-px min-w-0 overflow-x-auto" />
            <button type="button" aria-label="Filter and columns" className="mb-2 grid h-8 w-8 cursor-pointer place-items-center rounded-[9px] text-[var(--ink-3)] hover:bg-[var(--panel)] hover:text-[var(--ink)]">
              <SlidersHorizontal className="h-4 w-4" />
            </button>
          </div>

          <div data-tabbed className={cn("panel relative overflow-x-auto px-5 pb-3 transition-[border-radius] duration-200", tab === TABS[0] && "rounded-tl-none")}>
            <table className="w-full min-w-[720px] table-fixed text-[13px]">
              <colgroup>
                {COLS.map((w, i) => (
                  <col key={i} style={w ? { width: w } : undefined} />
                ))}
              </colgroup>
              <thead>
                <tr className="data text-left text-[10.5px] uppercase text-[var(--ink-3)]">
                  <th className="py-3.5 pr-3 font-normal">Date</th>
                  <th className="py-3.5 pr-3 font-normal">Invoice</th>
                  <th className="py-3.5 pr-3 font-normal">Customer</th>
                  <th className="py-3.5 pr-3 font-normal">Tender</th>
                  <th className="py-3.5 pr-3 font-normal">Status</th>
                  <th className="py-3.5 pr-3 text-right font-normal">Total</th>
                  <th className="w-8 py-3.5 font-normal">
                    <span className="sr-only">Details</span>
                  </th>
                </tr>
              </thead>
              {groupRows().map((group, gi) => (
                <tbody key={gi} className="border-t border-[color:var(--hairline)]">
                  {group.map((s) => {
                    const isOpen = open === s.id;
                    if (isOpen && s.detail) {
                      return (
                        <tr key={s.id}>
                          <td colSpan={7} className="py-2">
                            <div className="raised -mx-3 overflow-hidden border-t-2 border-[color:var(--accent)]">
                              <div className="grid items-center px-3 py-3" style={{ gridTemplateColumns: COLS.map((w) => (w ? `${w}px` : "minmax(0,1fr)")).join(" ") }}>
                                <span className="num text-[var(--ink-2)]">{s.when}</span>
                                <span className="data text-[12px] font-medium">{s.number}</span>
                                <span className="truncate pr-3 font-medium" title={s.customer ?? undefined}>{s.customer}</span>
                                <span className="text-[var(--ink-2)]">{s.tender}</span>
                                <span>
                                  <Status tone={STATE[s.state].tone}>{STATE[s.state].label}</Status>
                                </span>
                                <span className="num pr-3 text-right font-medium">{s.total}</span>
                                <button type="button" aria-label="Collapse" aria-expanded onClick={() => setOpen(null)} className="grid cursor-pointer place-items-center text-[var(--ink-2)] hover:text-[var(--ink)]">
                                  <ChevronDown className="h-4 w-4 rotate-180" />
                                </button>
                              </div>
                              <div className="mx-3 flex flex-wrap items-center gap-6 border-t border-[color:var(--hairline)] py-4">
                                <dl className="grid flex-1 grid-cols-[140px_minmax(0,1fr)] gap-x-6 gap-y-1.5 text-[13px]">
                                  <dt className="text-[var(--ink-2)]">Items</dt>
                                  <dd>
                                    {s.detail.lines} lines <span className="text-[var(--ink-3)]">({s.detail.units})</span>
                                  </dd>
                                  <dt className="text-[var(--ink-2)]">Categories</dt>
                                  <dd className="flex gap-1.5">
                                    {s.detail.categories.map((c) => (
                                      <Tag key={c}>{c}</Tag>
                                    ))}
                                  </dd>
                                  <dt className="text-[var(--ink-2)]">Paid</dt>
                                  <dd className="num">{s.detail.paid}</dd>
                                  <dt className="text-[var(--ink-2)]">Cashier</dt>
                                  <dd>{s.detail.cashier}</dd>
                                </dl>
                                <div className="min-w-[200px] flex-1 text-[13px]">
                                  <p className="flex items-center gap-1.5">
                                    <span className="font-medium underline decoration-[color:var(--hairline-strong)] underline-offset-4">Note</span>
                                    <span className="text-[var(--ink-3)]">(Dec 10, 16:24)</span>
                                    <button type="button" aria-label="Edit note" className="cursor-pointer text-[var(--ink-3)] hover:text-[var(--ink)]">
                                      <Pencil className="h-3.5 w-3.5" />
                                    </button>
                                  </p>
                                  <p className="mt-1 text-[var(--ink-2)]">{s.detail.note}</p>
                                </div>
                                <Ring value={s.detail.margin} size={74} stroke={5} label={`Gross margin ${Math.round(s.detail.margin * 100)} percent`}>
                                  <span>
                                    <span className="num block text-[20px] font-semibold leading-none">{Math.round(s.detail.margin * 100)}%</span>
                                    <span className="text-[10px] text-[var(--ink-2)]">margin</span>
                                  </span>
                                </Ring>
                              </div>
                              <div className="mx-3 flex flex-wrap items-center gap-2 border-t border-[color:var(--hairline)] py-3">
                                <Btn icon={<ArrowUpRight />}>View invoice</Btn>
                                <Btn variant="tinted" icon={<Undo2 />}>
                                  Return items
                                </Btn>
                                <Btn variant="neutral" icon={<Printer />} className="ml-auto">
                                  Print receipt
                                </Btn>
                              </div>
                            </div>
                          </td>
                        </tr>
                      );
                    }
                    return (
                      <tr key={s.id} className="group">
                        <td className="py-2.5 pr-3">
                          <span className={cn("num relative", s.today ? "font-medium" : "text-[var(--ink-2)]")}>
                            {s.today && <span className="absolute -left-3 top-1/2 h-1.5 w-1.5 -translate-y-1/2 rounded-full bg-[var(--accent)]" aria-hidden />}
                            {s.when}
                          </span>
                        </td>
                        <td className="data py-2.5 pr-3 text-[12px] text-[var(--ink-2)]">{s.number}</td>
                        <td className="truncate py-2.5 pr-3" title={s.customer ?? undefined}>{s.customer ? <span className="font-medium">{s.customer}</span> : <span className="text-[var(--ink-3)]">Walk-in</span>}</td>
                        <td className="py-2.5 pr-3 text-[var(--ink-2)]">{s.tender}</td>
                        <td className="py-2.5 pr-3">
                          <Status tone={STATE[s.state].tone}>{STATE[s.state].label}</Status>
                        </td>
                        <td className={cn("num py-2.5 pr-3 text-right", s.state === "voided" && "text-[var(--ink-3)] line-through")}>{s.total}</td>
                        <td className="py-2.5">
                          <button
                            type="button"
                            aria-label={s.detail ? "Show details" : "No details in this sample"}
                            aria-expanded={false}
                            disabled={!s.detail}
                            onClick={() => setOpen(s.id)}
                            className="grid cursor-pointer place-items-center text-[var(--ink-3)] opacity-60 group-hover:opacity-100 hover:text-[var(--ink)] disabled:cursor-default"
                          >
                            <ChevronDown className="h-4 w-4" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              ))}
            </table>
          </div>
        </section>
      </div>

      {/* Right rail */}
      <aside className="space-y-5">
        <section className="panel space-y-2.5 p-3" aria-labelledby="branch-title">
          <div className="flex items-center justify-between px-2 pt-1">
            <h2 id="branch-title" className="flex items-center gap-2 text-[15px] font-semibold">
              Sharjah branch
              <MoreHorizontal className="h-4 w-4 text-[var(--ink-3)]" aria-hidden />
            </h2>
            <MicroSelect label="Period" value={branchRange} onChange={setBranchRange} options={[{ value: "Today", label: "Today" }, { value: "7D", label: "Last 7 days" }, { value: "30D", label: "Last 30 days" }]} />
          </div>
          <div className="raised px-4 py-3">
            <p className="text-[13px] text-[var(--ink-2)]">Net sales</p>
            <p className="mt-0.5 flex items-baseline gap-2">
              <span className="num text-[20px] font-semibold">AED 4,812</span>
              <Delta value="+9%" />
            </p>
          </div>
          <div className="raised flex items-center justify-between px-4 py-3">
            <div>
              <p className="text-[13px] text-[var(--ink-2)]">Payments</p>
              <p className="mt-0.5 flex items-baseline gap-2">
                <span className="num text-[20px] font-semibold">142</span>
                <Delta value="+11" />
              </p>
            </div>
            <Ring value={0.62} size={48} stroke={4.5} label="62 percent of payments by card, 38 percent cash" />
          </div>
          <dl className="space-y-2 px-2 pt-1.5 text-[13px]">
            {[
              ["Card", "2,511.00", "accent"],
              ["Cash", "1,904.00", "series"],
              ["Bank transfer", "397.00", ""],
              ["On account", "4,215.00", ""],
            ].map(([k, v, dot]) => (
              <div key={k} className="flex items-center justify-between">
                <dt className="flex items-center gap-2 text-[var(--ink-2)]">
                  <span className={cn("h-2 w-2 rounded-full", dot === "accent" ? "bg-[var(--accent)]" : dot === "series" ? "bg-[var(--series-2)]" : "bg-[var(--hairline-strong)]")} aria-hidden />
                  {k}
                </dt>
                <dd className="num">{v}</dd>
              </div>
            ))}
          </dl>
          <div className="mx-2 border-t border-[color:var(--hairline)] pt-3">
            <h3 className="mb-2.5 text-[13.5px] font-semibold">Top sellers</h3>
            <ul className="grid grid-cols-4 gap-2">
              {TOP_SELLERS.map((p) => {
                const Icon = PRODUCT_ICON[p.icon];
                return (
                  <li key={p.name} className="text-center">
                    <div className="grid aspect-square place-items-center rounded-[10px] bg-[var(--raised)] text-[var(--ink-2)] shadow-[var(--shadow-raised)]" title={p.name}>
                      <Icon className="h-6 w-6" strokeWidth={1.5} />
                    </div>
                    <p className="data mt-1.5 text-[10.5px] text-[var(--ink-2)]">{p.sold} sold</p>
                    <p className="sr-only">{p.name}</p>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>

        <section className="panel space-y-2.5 p-3" aria-labelledby="hours-title">
          <div className="flex items-center justify-between px-2 pt-1">
            <h2 id="hours-title" className="flex items-center gap-2 text-[15px] font-semibold">
              Sales by hour
              <MoreHorizontal className="h-4 w-4 text-[var(--ink-3)]" aria-hidden />
            </h2>
            <MicroSelect label="Day" value={hourRange} onChange={setHourRange} options={[{ value: "Today", label: "Today" }, { value: "Yest.", label: "Yesterday" }]} />
          </div>
          <HourCapsules data={HOURLY} />
          <div className="px-2 pt-2">
            <h3 className="mb-2 text-[13.5px] font-semibold">Running low</h3>
            <ul className="space-y-2.5">
              {STOCK_ALERTS.map((a) => (
                <li key={a.sku} className="flex items-start justify-between gap-3 text-[13px]">
                  <span className="min-w-0">
                    <span className="block truncate">{a.name}</span>
                    <span className="data text-[10.5px] text-[var(--ink-3)]">{a.sku}</span>
                  </span>
                  <span className="shrink-0 text-right">
                    {a.left === "0" ? <Status tone="bad">Out</Status> : <span className="num font-medium">{a.left} left</span>}
                    <span className="block text-[11px] text-[var(--ink-3)]">min {a.min}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </aside>
    </div>
  );
}

/** Today's sales, then each earlier day, as separate groups like the references. */
function groupRows() {
  const groups: (typeof SALES)[] = [];
  for (const s of SALES) {
    const key = s.when.split(",")[0];
    const last = groups[groups.length - 1];
    if (last && last[0]!.when.split(",")[0] === key) last.push(s);
    else groups.push([s]);
  }
  return groups;
}
