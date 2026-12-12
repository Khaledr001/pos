"use client";

import React, { useState } from "react";
import { ArrowUpRight, Calendar, CheckCircle2, ChevronLeft, ChevronRight, Download, Inbox, Info, Plus, Printer, Trash2, Undo2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Btn, Checkbox, Delta, Field, FieldSearch, FolderTabs, IconCircle, MicroSelect, Radio, Ring, Segmented, Select, Status, Switch, Tag } from "./ui";

function Sheet({ title, note, children, className }: { title: string; note?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("panel p-5", className)}>
      <h2 className="text-[15px] font-semibold">{title}</h2>
      {note && <p className="mt-1 max-w-[60ch] text-[12.5px] text-[var(--ink-2)]">{note}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid items-center gap-3 border-t border-[color:var(--hairline)] py-3 first:border-t-0 first:pt-0 sm:grid-cols-[120px_minmax(0,1fr)]">
      <p className="text-[12px] text-[var(--ink-3)]">{label}</p>
      <div className="flex flex-wrap items-center gap-2.5">{children}</div>
    </div>
  );
}

const BRANCHES = [
  { value: "shj", label: "Sharjah Main Branch", hint: "Central warehouse" },
  { value: "auh", label: "Abu Dhabi", hint: "Mussafah" },
  { value: "dxb", label: "Dubai, Al Quoz", hint: "Opens January" },
];

const SHEET_TABS = ["Details", "Stock", "Prices", "History"] as const;

export function ComponentsSheet() {
  const [q, setQ] = useState("");
  const [branch, setBranch] = useState("shj");
  const [unit, setUnit] = useState("");
  const [period, setPeriod] = useState("7D");
  const [view, setView] = useState<"day" | "week" | "month">("week");
  const [tab, setTab] = useState<(typeof SHEET_TABS)[number]>("Details");
  const [pill, setPill] = useState("All");
  const [sw, setSw] = useState({ negative: false, print: true });
  const [checks, setChecks] = useState({ a: true, b: false });
  const [tender, setTender] = useState("card");
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState(true);
  const [page, setPage] = useState(2);

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Sheet title="Buttons" note="One solid button per view, for the action the screen exists for. Tinted for the next most likely step; neutral for everything else.">
        <Row label="Variants">
          <Btn icon={<ArrowUpRight />}>View invoice</Btn>
          <Btn variant="tinted" icon={<Undo2 />}>
            Return items
          </Btn>
          <Btn variant="neutral" icon={<Printer />}>
            Print receipt
          </Btn>
          <Btn variant="ghost">Cancel</Btn>
          <Btn variant="danger" icon={<Trash2 />}>
            Void sale
          </Btn>
        </Row>
        <Row label="Sizes">
          <Btn size="sm">Small</Btn>
          <Btn>Medium</Btn>
          <Btn size="lg" icon={<Plus />}>
            New sale
          </Btn>
        </Row>
        <Row label="States">
          <Btn loading={loading} onClick={() => (setLoading(true), setTimeout(() => setLoading(false), 1600))}>
            {loading ? "Saving" : "Save changes"}
          </Btn>
          <Btn disabled>Disabled</Btn>
          <Btn variant="neutral" disabled>
            Disabled
          </Btn>
        </Row>
        <Row label="Round icons">
          <IconCircle label="Download">
            <Download />
          </IconCircle>
          <IconCircle label="Print">
            <Printer />
          </IconCircle>
          <IconCircle label="Add">
            <Plus />
          </IconCircle>
        </Row>
      </Sheet>

      <Sheet title="Search" note="The page search in the top bar finds anything: press Ctrl K, then type a name, SKU, invoice number or phone. Inside a panel, a filled pill narrows the list beneath it.">
        <Row label="In a panel">
          <div className="w-full max-w-sm">
            <FieldSearch placeholder="Search by name, SKU or barcode" value={q} onChange={setQ} />
          </div>
        </Row>
        <Row label="Results">
          <div className="pop w-full max-w-sm p-1.5">
            {[
              ["Ducab 3-core 2.5mm² cable, 100 m", "EL-CBL-3CX25-100M", "AED 412.00"],
              ["Ducab 3-core 4mm² cable, 100 m", "EL-CBL-3CX40-100M", "AED 618.00"],
            ].map(([n, sku, p], i) => (
              <div key={sku} className={cn("flex items-center justify-between gap-3 rounded-[8px] px-2.5 py-2", i === 0 && "bg-[var(--sunken)]")}>
                <span className="min-w-0">
                  <span className="block truncate text-[13px]">{n}</span>
                  <span className="data text-[10.5px] text-[var(--ink-3)]">{sku}</span>
                </span>
                <span className="num shrink-0 text-[13px] font-medium">{p}</span>
              </div>
            ))}
            <p className="border-t border-[color:var(--hairline)] px-2.5 pb-1 pt-2 text-[11.5px] text-[var(--ink-3)]">
              <kbd className="data rounded-[5px] border border-[color:var(--hairline-strong)] px-1">↵</kbd> add to sale · <kbd className="data rounded-[5px] border border-[color:var(--hairline-strong)] px-1">↑↓</kbd> move
            </p>
          </div>
        </Row>
      </Sheet>

      <Sheet title="Text fields" note="Labels sit above the field and stay visible. Help text and errors sit under the field they belong to.">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Customer name" placeholder="e.g. Al Noor Contracting" />
          <Field label="Price" prefix="AED" defaultValue="412.00" inputMode="decimal" helper="Before VAT. 5% is added on the invoice." />
          <Field label="TRN" defaultValue="10023" error="A TRN is 15 digits. This one has 5." />
          <Field label="Branch code" defaultValue="SHJ" disabled helper="Set when the branch was created." />
        </div>
      </Sheet>

      <Sheet title="Selects" note="A form select opens a floating list you can work with the keyboard. In a panel's corner, a quiet period picker.">
        <div className="grid gap-4 sm:grid-cols-2">
          <Select label="Branch" value={branch} onChange={setBranch} options={BRANCHES} />
          <Select
            label="Unit"
            value={unit}
            onChange={setUnit}
            placeholder="Choose a unit"
            helper="How the product is counted in stock."
            options={[
              { value: "pcs", label: "Pieces (pcs)" },
              { value: "m", label: "Metres (m)" },
              { value: "kg", label: "Kilograms (kg)" },
              { value: "roll", label: "Rolls (roll)" },
            ]}
          />
        </div>
        <div className="mt-4 flex items-center justify-between rounded-[14px] bg-[var(--raised)] px-4 py-3 shadow-[var(--shadow-raised)]">
          <span className="text-[14px] font-semibold">Abu Dhabi</span>
          <MicroSelect
            label="Period"
            value={period}
            onChange={setPeriod}
            options={[
              { value: "1D", label: "Today" },
              { value: "7D", label: "Last 7 days" },
              { value: "30D", label: "Last 30 days" },
              { value: "3M", label: "Last 3 months" },
            ]}
          />
        </div>
      </Sheet>

      <Sheet title="Tabs and segments" note="Folder tabs switch what a panel lists. Pills filter it. A segmented control changes how one thing is shown.">
        <Row label="Folder tabs">
          <div className="w-full">
            <FolderTabs tabs={SHEET_TABS} value={tab} onChange={setTab} label="Product sections" className="-mb-px" />
            <div className={cn("relative rounded-[14px] bg-[var(--panel)] px-4 transition-[border-radius] duration-200 py-3 text-[13px] text-[var(--ink-2)] shadow-[var(--shadow-panel-flat)]", tab === "Details" && "rounded-tl-none")}>
              {tab} for Ducab 3-core 2.5mm² cable.
            </div>
          </div>
        </Row>
        <Row label="Filter pills">
          {["All", "Paid", "On account", "Returned"].map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={pill === p}
              onClick={() => setPill(p)}
              className={cn(
                "h-8 cursor-pointer rounded-full border px-3.5 text-[12.5px] transition-colors",
                pill === p ? "border-[color:var(--ink)] bg-[var(--ink)] text-[var(--canvas)]" : "border-[color:var(--hairline-strong)] text-[var(--ink-2)] hover:border-[color:var(--ink-3)] hover:text-[var(--ink)]",
              )}
            >
              {p}
            </button>
          ))}
        </Row>
        <Row label="Segmented">
          <Segmented
            label="Group by"
            value={view}
            onChange={setView}
            options={[
              { value: "day", label: "Day" },
              { value: "week", label: "Week" },
              { value: "month", label: "Month" },
            ]}
          />
        </Row>
      </Sheet>

      <Sheet title="Choices" note="Switches act at once. Checkboxes and radios wait for the form to be saved.">
        <div className="grid gap-6 sm:grid-cols-2">
          <div className="space-y-3">
            <Switch label="Allow selling below zero stock" checked={sw.negative} onChange={(v) => setSw((s) => ({ ...s, negative: v }))} />
            <Switch label="Print a receipt after payment" checked={sw.print} onChange={(v) => setSw((s) => ({ ...s, print: v }))} />
          </div>
          <div className="space-y-3">
            <Checkbox label="Send the invoice on WhatsApp" hint="To the number on the customer's account." checked={checks.a} onChange={(v) => setChecks((c) => ({ ...c, a: v }))} />
            <Checkbox label="Deliver" checked={checks.b} onChange={(v) => setChecks((c) => ({ ...c, b: v }))} />
          </div>
          <div className="space-y-2.5 sm:col-span-2" role="radiogroup" aria-label="Refund to">
            <p className="text-[12.5px] font-medium text-[var(--ink-2)]">Refund to</p>
            <div className="flex flex-wrap gap-5">
              <Radio label="Card" checked={tender === "card"} onChange={() => setTender("card")} />
              <Radio label="Cash" checked={tender === "cash"} onChange={() => setTender("cash")} />
              <Radio label="Customer's account" checked={tender === "account"} onChange={() => setTender("account")} />
            </div>
          </div>
        </div>
      </Sheet>

      <Sheet title="Status, tags and figures" note="States are set in the data face so they line up down a column. Tags are outlined, so a category never reads as a state.">
        <Row label="Document state">
          <Status tone="good">Paid</Status>
          <Status tone="warn">On account</Status>
          <Status tone="info">Returned</Status>
          <Status tone="bad">Voided</Status>
          <Status tone="neutral">Draft</Status>
          <Status tone="accent">Needs approval</Status>
        </Row>
        <Row label="Tags">
          <Tag>Paint</Tag>
          <Tag>Sanitary</Tag>
          <Tag>Electrical</Tag>
        </Row>
        <Row label="Changes">
          <span className="inline-flex items-baseline gap-1.5">
            <span className="num text-[18px] font-semibold">AED 48,215</span>
            <Delta value="+6.2%" />
          </span>
          <span className="inline-flex items-baseline gap-1.5">
            <span className="num text-[18px] font-semibold">AED 37.55</span>
            <Delta value="−1.8%" />
          </span>
          <span className="inline-flex items-baseline gap-1.5">
            <span className="num text-[18px] font-semibold">AED 1,120</span>
            <Delta value="−12%" goodWhenDown />
            <span className="text-[12px] text-[var(--ink-3)]">returns, fewer is good</span>
          </span>
        </Row>
        <Row label="Share">
          <Ring value={0.34} size={64} label="34 percent margin">
            <span className="num text-[15px] font-semibold">34%</span>
          </Ring>
          <Ring value={0.62} size={44} stroke={4} label="62 percent by card" />
        </Row>
      </Sheet>

      <Sheet title="Dates and pages">
        <Row label="Date range">
          <button type="button" className="flex h-10 cursor-pointer items-center gap-2.5 rounded-[11px] border border-[color:var(--hairline-strong)] bg-[var(--raised)] px-3 text-[13.5px] hover:border-[color:var(--ink-3)]">
            <Calendar className="h-4 w-4 text-[var(--ink-3)]" />
            Nov 12 – Dec 11, 2026
            <span className="data rounded-[6px] bg-[var(--sunken)] px-1.5 text-[11px] text-[var(--ink-2)]">30 days</span>
          </button>
        </Row>
        <Row label="Pagination">
          <nav aria-label="Pages" className="flex items-center gap-1">
            <button type="button" aria-label="Previous page" onClick={() => setPage((p) => Math.max(1, p - 1))} className="grid h-8 w-8 cursor-pointer place-items-center rounded-[9px] text-[var(--ink-2)] hover:bg-[var(--sunken)]">
              <ChevronLeft className="h-4 w-4" />
            </button>
            {[1, 2, 3, 4].map((n) => (
              <button
                key={n}
                type="button"
                aria-current={n === page ? "page" : undefined}
                onClick={() => setPage(n)}
                className={cn("num h-8 min-w-8 cursor-pointer rounded-[9px] px-2 text-[13px]", n === page ? "bg-[var(--raised)] font-medium shadow-[var(--shadow-raised)]" : "text-[var(--ink-2)] hover:bg-[var(--sunken)]")}
              >
                {n}
              </button>
            ))}
            <span className="px-1 text-[var(--ink-3)]">…</span>
            <button type="button" className="num h-8 min-w-8 cursor-pointer rounded-[9px] px-2 text-[13px] text-[var(--ink-2)] hover:bg-[var(--sunken)]">
              24
            </button>
            <button type="button" aria-label="Next page" onClick={() => setPage((p) => p + 1)} className="grid h-8 w-8 cursor-pointer place-items-center rounded-[9px] text-[var(--ink-2)] hover:bg-[var(--sunken)]">
              <ChevronRight className="h-4 w-4" />
            </button>
            <span className="ml-3 text-[12.5px] text-[var(--ink-3)]">Showing 26–50 of 588</span>
          </nav>
        </Row>
      </Sheet>

      <Sheet title="Messages" note="Errors say what happened and how to fix it. An empty list says what to do next.">
        <div className="space-y-3">
          <div role="alert" className="flex items-start gap-3 rounded-[12px] border border-[color:var(--bad)]/30 bg-[var(--bad-tint)] px-3.5 py-3 text-[13px] text-[var(--bad)]">
            <Info className="mt-0.5 h-4 w-4 shrink-0" />
            <p>
              Only 4 rolls are left in Sharjah. <span className="underline underline-offset-2">Lower the quantity</span> or move stock from Abu Dhabi.
            </p>
          </div>
          {toast ? (
            <div className="pop flex items-center gap-3 px-3.5 py-3 text-[13px]" role="status">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--good)]" />
              <p className="flex-1">
                Sale saved as <span className="data text-[12px]">INV-SHJ-2026-004812</span>
              </p>
              <button type="button" className="cursor-pointer text-[13px] font-medium text-[var(--accent-text)]">
                Print
              </button>
              <button type="button" aria-label="Dismiss" onClick={() => setToast(false)} className="cursor-pointer text-[var(--ink-3)] hover:text-[var(--ink)]">
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <Btn variant="neutral" size="sm" onClick={() => setToast(true)}>
              Show the toast again
            </Btn>
          )}
          <div className="raised flex flex-col items-center px-6 py-8 text-center">
            <span className="grid h-11 w-11 place-items-center rounded-full bg-[var(--sunken)] text-[var(--ink-3)]">
              <Inbox className="h-5 w-5" />
            </span>
            <p className="mt-3 text-[14px] font-medium">No quotations yet</p>
            <p className="mt-1 max-w-[40ch] text-[12.5px] text-[var(--ink-2)]">A quotation holds prices for a customer until they confirm. It becomes a sale in one step.</p>
            <Btn size="sm" className="mt-4" icon={<Plus />}>
              New quotation
            </Btn>
          </div>
        </div>
      </Sheet>

      <Sheet title="Dialog" note="Raised over a dimmed canvas. The destructive action names exactly what it does." className="lg:col-span-2">
        <div className="relative grid place-items-center overflow-hidden rounded-[16px] bg-[var(--canvas)]/60 px-4 py-10">
          <div className="absolute inset-0 bg-[rgba(20,22,28,.18)]" aria-hidden />
          <div role="dialog" aria-labelledby="dlg-title" className="pop relative w-full max-w-md p-5">
            <div className="flex items-start justify-between gap-4">
              <h3 id="dlg-title" className="text-[16px] font-semibold">
                Void INV-SHJ-2026-004761?
              </h3>
              <button type="button" aria-label="Close" className="cursor-pointer text-[var(--ink-3)] hover:text-[var(--ink)]">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-2 text-[13px] text-[var(--ink-2)]">The sale stays on record as voided, its stock goes back to Sharjah, and AED 31.50 is taken off today&apos;s cash drawer.</p>
            <div className="mt-4">
              <Field label="Reason" placeholder="e.g. Rung up twice" />
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <Btn variant="ghost">Keep the sale</Btn>
              <Btn variant="danger" icon={<Trash2 />}>
                Void sale
              </Btn>
            </div>
          </div>
        </div>
      </Sheet>
    </div>
  );
}
