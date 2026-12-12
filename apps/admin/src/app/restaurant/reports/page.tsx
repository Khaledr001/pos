"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AlertCircle, Ban, CookingPot, Gift, RefreshCw, Timer, Trash, Users } from "lucide-react";
import { Money } from "@devsfleet/shared-utils";
import { api } from "@/lib/api-client";
import { formatMoney } from "@/lib/format";
import { usePermission } from "@/lib/require-auth";
import { useTenantSettings } from "@/lib/tenant-settings";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { SelectField } from "@/components/ui/select";
import { DateRangePicker, presetRange, type DateRange } from "@/components/ui/date-range-picker";

// ── What the API answers ─────────────────────────────────────────────────────

interface Range {
  from: string;
  to: string;
  days: number;
}

interface Group {
  checks: number;
  covers: number;
  netSales: string;
  averageCheck: string | null;
  perCover: string | null;
}

interface SalesReport {
  range: Range;
  summary: Group & { serviceCharge: string; tips: string; refundCount: number; refunds: string };
  byOrderType: Array<Group & { orderType: string; serviceCharge: string; tips: string }>;
  byHour: Array<Group & { hour: number }>;
  byWaiter: Array<Group & { userId: string | null; name: string | null; serviceCharge: string; tips: string }>;
}

interface Tally {
  count: number;
  value: string;
}

interface VoidsReport {
  range: Range;
  summary: { voidedAfterSending: Tally; removedBeforeSending: Tally; comps: Tally; voidedSales: Tally };
  byPerson: Array<{ name: string | null; voids: number; voidValue: string; comps: number; compValue: string }>;
  entries: Array<{
    kind: "void" | "comp" | "sale_void";
    id: string;
    at: string;
    item: string | null;
    quantity: string | null;
    value: string;
    reason: string | null;
    sent: boolean;
    wasMade: boolean;
    place: string | null;
    document: string | null;
    by: string | null;
    approvedBy: string | null;
  }>;
}

interface TablesReport {
  range: Range;
  summary: {
    tables: number;
    seatings: number;
    covers: number;
    netSales: string;
    averageMinutes: number | null;
    turnsPerTablePerDay: string | null;
    perSeating: string | null;
    perCover: string | null;
  };
  tables: Array<{
    tableId: string;
    label: string | null;
    seatings: number;
    covers: number;
    averageMinutes: number | null;
    netSales: string;
    perSeating: string | null;
    perCover: string | null;
  }>;
}

interface FoodCostReport {
  range: Range;
  summary: {
    revenue: string;
    costedRevenue: string;
    cost: string;
    foodCostPercent: string | null;
    waste: string;
    wastePercent: string | null;
    unpricedLines: number;
    unpricedWaste: number;
  };
  dishes: Array<{ variantId: string; name: string; quantity: string; revenue: string; cost: string; foodCostPercent: string | null; unpricedLines: number }>;
  waste: Array<{ variantId: string; name: string; unit: string; quantity: string; value: string; unpriced: boolean }>;
}

interface Branch {
  id: string;
  name: string;
}

const ALL = "all";

const ORDER_TYPE_LABEL: Record<string, string> = { dine_in: "Dine-in", takeaway: "Takeaway", delivery: "Delivery" };

const ENTRY_LABEL: Record<VoidsReport["entries"][number]["kind"], string> = { void: "Void", comp: "Comp", sale_void: "Sale voided" };

const plainQty = (v: string | null) => (v === null ? "—" : v.includes(".") ? v.replace(/0+$/, "").replace(/\.$/, "") : v);

const minutes = (m: number | null) => (m === null ? "—" : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`);

const hourLabel = (h: number) => `${String(h).padStart(2, "0")}:00`;

const TIME_FMT = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const DAY_FMT = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });
const day = (iso: string) => DAY_FMT.format(new Date(`${iso}T00:00:00`));

/**
 * Restaurant reports: what the dining room sold and when, who served it,
 * what was voided or given away and by whose say-so, how hard the tables
 * worked, and what the food cost against what it sold for.
 *
 * Food cost shows what ingredients cost, so it needs `report:financial`, the
 * same as the margin report; the rest needs `report:read`.
 */
export default function RestaurantReportsPage() {
  const settings = useTenantSettings();
  const currency = settings.currency.base;
  const seesCost = usePermission("report:financial");

  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState(ALL);
  const [range, setRange] = useState<DateRange>(() => presetRange("last-30"));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sales, setSales] = useState<SalesReport | null>(null);
  const [voids, setVoids] = useState<VoidsReport | null>(null);
  const [tables, setTables] = useState<TablesReport | null>(null);
  const [food, setFood] = useState<FoodCostReport | null>(null);

  useEffect(() => {
    void api
      .get<{ items: Branch[] }>("/branches", { query: { limit: 200 } })
      .then((list) => setBranches(list?.items ?? []))
      .catch(() => setBranches([]));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    // "All time" in the picker is an empty range; the API then reports its
    // own default window, and the page says which days it actually shows.
    const query = {
      ...(branchId !== ALL ? { branchId } : {}),
      ...(range.from ? { from: range.from } : {}),
      ...(range.to ? { to: range.to } : {}),
    };
    const [s, v, t, f] = await Promise.allSettled([
      api.get<SalesReport>("/restaurant/reports/sales", { query }),
      api.get<VoidsReport>("/restaurant/reports/voids", { query: { ...query, limit: 100 } }),
      api.get<TablesReport>("/restaurant/reports/tables", { query }),
      seesCost ? api.get<FoodCostReport>("/restaurant/reports/food-cost", { query }) : Promise.resolve(null),
    ]);
    setSales(s.status === "fulfilled" ? s.value : null);
    setVoids(v.status === "fulfilled" ? v.value : null);
    setTables(t.status === "fulfilled" ? t.value : null);
    setFood(f.status === "fulfilled" ? f.value : null);
    const failed = [s, v, t, f].find((r): r is PromiseRejectedResult => r.status === "rejected");
    if (failed) setError(failed.reason instanceof Error ? failed.reason.message : "Some reports could not be loaded.");
    setLoading(false);
  }, [branchId, range, seesCost]);

  useEffect(() => {
    void load();
  }, [load]);

  const money = (v: string | null | undefined) => formatMoney(v, { currency });
  const shown = sales?.range ?? tables?.range ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Restaurant Reports</h1>
          <p className="mt-1.5 max-w-2xl text-sm text-muted-foreground">
            Sales by order type, hour and waiter; voids and comps; table turnover; and food cost from your recipes. Days are your business&apos;s days, in{" "}
            {settings.locale.timezone}.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 lg:shrink-0 lg:flex-nowrap">
          <div className="w-full sm:w-56">
            <SelectField
              size="sm"
              label="Branch"
              value={branchId}
              onValueChange={setBranchId}
              options={[{ value: ALL, label: "All branches" }, ...branches.map((b) => ({ value: b.id, label: b.name }))]}
            />
          </div>
          <DateRangePicker value={range} onChange={setRange} label="Period" align="end" className="w-full sm:w-64" />
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} /> Refresh
          </Button>
        </div>
      </div>

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          {error}
        </div>
      )}

      {shown && (
        <p className="text-xs text-muted-foreground">
          Showing {day(shown.from)} to {day(shown.to)} · {shown.days} day{shown.days === 1 ? "" : "s"}
        </p>
      )}

      {/* Headline figures */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <Stat label="Net sales" value={loading ? "—" : money(sales?.summary.netSales)} hint="After discounts, before VAT and service charge" />
        <Stat label="Checks" value={loading ? "—" : String(sales?.summary.checks ?? 0)} hint={`Average ${money(sales?.summary.averageCheck)}`} />
        <Stat label="Covers" value={loading ? "—" : String(sales?.summary.covers ?? 0)} hint={`${money(sales?.summary.perCover)} per cover`} />
        <Stat label="Service charge" value={loading ? "—" : money(sales?.summary.serviceCharge)} hint="Before VAT" />
        <Stat label="Tips" value={loading ? "—" : money(sales?.summary.tips)} hint="Paid on top; not sales" />
        <Stat
          label="Refunds"
          value={loading ? "—" : money(sales?.summary.refunds)}
          hint={`${sales?.summary.refundCount ?? 0} credit note${sales?.summary.refundCount === 1 ? "" : "s"}`}
        />
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card className="p-5 xl:col-span-2">
          <SectionTitle title="Sales by hour" detail="Net sales in each hour of the day, all days in the period added together." />
          <HourChart rows={sales?.byHour ?? []} loading={loading} money={money} />
        </Card>

        <Card className="p-5">
          <SectionTitle title="By order type" />
          {(sales?.byOrderType.length ?? 0) === 0 ? (
            <Empty loading={loading} text="No restaurant sales in this period." />
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-muted-foreground">
                  <th className="pb-2 font-medium">Type</th>
                  <th className="pb-2 text-right font-medium">Checks</th>
                  <th className="pb-2 text-right font-medium">Net sales</th>
                  <th className="pb-2 text-right font-medium">Avg check</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {sales!.byOrderType.map((r) => (
                  <tr key={r.orderType}>
                    <td className="py-2.5 font-medium text-foreground">{ORDER_TYPE_LABEL[r.orderType] ?? r.orderType}</td>
                    <td className="py-2.5 text-right tabular-nums">{r.checks}</td>
                    <td className="py-2.5 text-right tabular-nums">{money(r.netSales)}</td>
                    <td className="py-2.5 text-right tabular-nums text-muted-foreground">{money(r.averageCheck)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>

      {/* Waiters */}
      <Card className="p-5">
        <SectionTitle
          title="By waiter"
          icon={Users}
          detail="A bill counts for the waiter who opened it, whoever took the payment. A counter sale counts for the cashier."
        />
        {(sales?.byWaiter.length ?? 0) === 0 ? (
          <Empty loading={loading} text="Nobody served in this period." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="text-left text-xs text-muted-foreground">
                  <th className="pb-2 font-medium">Name</th>
                  <th className="pb-2 text-right font-medium">Checks</th>
                  <th className="pb-2 text-right font-medium">Covers</th>
                  <th className="pb-2 text-right font-medium">Net sales</th>
                  <th className="pb-2 text-right font-medium">Avg check</th>
                  <th className="pb-2 text-right font-medium">Service charge</th>
                  <th className="pb-2 text-right font-medium">Tips</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {sales!.byWaiter.map((r) => (
                  <tr key={r.userId ?? "unknown"}>
                    <td className="py-2.5 font-medium text-foreground">{r.name ?? <span className="text-muted-foreground">Unknown</span>}</td>
                    <td className="py-2.5 text-right tabular-nums">{r.checks}</td>
                    <td className="py-2.5 text-right tabular-nums">{r.covers}</td>
                    <td className="py-2.5 text-right tabular-nums">{money(r.netSales)}</td>
                    <td className="py-2.5 text-right tabular-nums text-muted-foreground">{money(r.averageCheck)}</td>
                    <td className="py-2.5 text-right tabular-nums">{money(r.serviceCharge)}</td>
                    <td className="py-2.5 text-right tabular-nums">{money(r.tips)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Tables */}
      <Card className="p-5">
        <SectionTitle title="Table turnover" icon={Timer} detail="A seating is a bill on a table that was paid and closed in the period." />
        <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <MiniStat
            label="Turns per table per day"
            value={tables?.summary.turnsPerTablePerDay ?? "—"}
            hint={`${tables?.summary.seatings ?? 0} seatings · ${tables?.summary.tables ?? 0} tables`}
          />
          <MiniStat label="Average time seated" value={minutes(tables?.summary.averageMinutes ?? null)} />
          <MiniStat label="Per seating" value={money(tables?.summary.perSeating)} />
          <MiniStat label="Per cover" value={money(tables?.summary.perCover)} hint={`${tables?.summary.covers ?? 0} covers`} />
        </div>
        {(tables?.tables.length ?? 0) === 0 ? (
          <Empty loading={loading} text="No table was sat in this period." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="text-left text-xs text-muted-foreground">
                  <th className="pb-2 font-medium">Table</th>
                  <th className="pb-2 text-right font-medium">Seatings</th>
                  <th className="pb-2 text-right font-medium">Covers</th>
                  <th className="pb-2 text-right font-medium">Avg time</th>
                  <th className="pb-2 text-right font-medium">Net sales</th>
                  <th className="pb-2 text-right font-medium">Per seating</th>
                  <th className="pb-2 text-right font-medium">Per cover</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {tables!.tables.map((r) => (
                  <tr key={r.tableId}>
                    <td className="py-2.5 font-medium text-foreground">{r.label ?? "—"}</td>
                    <td className="py-2.5 text-right tabular-nums">{r.seatings}</td>
                    <td className="py-2.5 text-right tabular-nums">{r.covers}</td>
                    <td className="py-2.5 text-right tabular-nums text-muted-foreground">{minutes(r.averageMinutes)}</td>
                    <td className="py-2.5 text-right tabular-nums">{money(r.netSales)}</td>
                    <td className="py-2.5 text-right tabular-nums">{money(r.perSeating)}</td>
                    <td className="py-2.5 text-right tabular-nums">{money(r.perCover)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Voids and comps */}
      <Card className="p-5">
        <SectionTitle
          title="Voids and comps"
          icon={Ban}
          detail="What came off a bill after it reached the kitchen, what was given away, and sales voided at the till. Values are menu prices."
        />
        <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <MiniStat
            label="Voided after sending"
            value={money(voids?.summary.voidedAfterSending.value)}
            hint={`${voids?.summary.voidedAfterSending.count ?? 0} item${voids?.summary.voidedAfterSending.count === 1 ? "" : "s"}`}
          />
          <MiniStat
            label="Comps"
            value={money(voids?.summary.comps.value)}
            hint={`${voids?.summary.comps.count ?? 0} item${voids?.summary.comps.count === 1 ? "" : "s"}`}
          />
          <MiniStat
            label="Sales voided"
            value={money(voids?.summary.voidedSales.value)}
            hint={`${voids?.summary.voidedSales.count ?? 0} sale${voids?.summary.voidedSales.count === 1 ? "" : "s"}, with VAT`}
          />
          <MiniStat
            label="Removed before sending"
            value={String(voids?.summary.removedBeforeSending.count ?? 0)}
            hint="Order corrections; nothing was cooked"
          />
        </div>

        {(voids?.byPerson.length ?? 0) > 0 && (
          <div className="mb-5 overflow-x-auto">
            <p className="mb-2 text-xs font-medium text-muted-foreground">By person</p>
            <table className="w-full min-w-[480px] text-sm">
              <thead>
                <tr className="text-left text-xs text-muted-foreground">
                  <th className="pb-2 font-medium">Name</th>
                  <th className="pb-2 text-right font-medium">Voids</th>
                  <th className="pb-2 text-right font-medium">Void value</th>
                  <th className="pb-2 text-right font-medium">Comps</th>
                  <th className="pb-2 text-right font-medium">Comp value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {voids!.byPerson.map((r, i) => (
                  <tr key={`${r.name ?? "unknown"}-${i}`}>
                    <td className="py-2 font-medium text-foreground">{r.name ?? "Unknown"}</td>
                    <td className="py-2 text-right tabular-nums">{r.voids}</td>
                    <td className="py-2 text-right tabular-nums">{money(r.voidValue)}</td>
                    <td className="py-2 text-right tabular-nums">{r.comps}</td>
                    <td className="py-2 text-right tabular-nums">{money(r.compValue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {(voids?.entries.length ?? 0) === 0 ? (
          <Empty loading={loading} text="Nothing voided or comped in this period." />
        ) : (
          <div className="overflow-x-auto">
            <p className="mb-2 text-xs font-medium text-muted-foreground">Latest {voids!.entries.length}</p>
            <table className="w-full min-w-[880px] text-sm">
              <thead>
                <tr className="text-left text-xs text-muted-foreground">
                  <th className="pb-2 font-medium">When</th>
                  <th className="pb-2 font-medium">What</th>
                  <th className="pb-2 font-medium">Item or sale</th>
                  <th className="pb-2 text-right font-medium">Value</th>
                  <th className="pb-2 pl-6 font-medium">Why</th>
                  <th className="pb-2 font-medium">By</th>
                  <th className="pb-2 font-medium">Approved by</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {voids!.entries.map((e) => (
                  <tr key={`${e.kind}-${e.id}`} className={cn(e.kind === "void" && !e.sent && "text-muted-foreground")}>
                    <td className="whitespace-nowrap py-2.5 tabular-nums">{TIME_FMT.format(new Date(e.at))}</td>
                    <td className="py-2.5">
                      <div className="flex flex-wrap items-center gap-1">
                        <Badge variant={e.kind === "comp" ? "secondary" : "outline"}>
                          {ENTRY_LABEL[e.kind]}
                        </Badge>
                        {e.kind === "void" && !e.sent && <span className="text-[11px]">before sending</span>}
                        {e.wasMade && <span className="text-[11px] text-muted-foreground">was made</span>}
                      </div>
                    </td>
                    <td className="py-2.5">
                      <span className="font-medium text-foreground">
                        {e.item ? `${plainQty(e.quantity)} × ${e.item}` : e.document ?? "—"}
                      </span>
                      {e.place && <span className="block text-[11px] text-muted-foreground">{e.kind === "sale_void" ? `Order ${e.place}` : `Table ${e.place}`}</span>}
                    </td>
                    <td className="py-2.5 text-right tabular-nums">{money(e.value)}</td>
                    <td className="max-w-[240px] py-2.5 pl-6">{e.reason ?? "—"}</td>
                    <td className="py-2.5">{e.by ?? "—"}</td>
                    <td className="py-2.5">{e.approvedBy ?? (e.kind === "sale_void" || (e.kind === "void" && !e.sent) ? "—" : "No approval")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Food cost */}
      {seesCost && (
        <Card className="p-5">
          <SectionTitle
            title="Food cost"
            icon={CookingPot}
            detail="What the recipes say the dishes sold should have cost, at the ingredient costs when each sale was made. Waste is valued at what it cost when it was thrown away."
          />
          <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <MiniStat label="Food cost" value={food?.summary.foodCostPercent ? `${food.summary.foodCostPercent}%` : "—"} hint={`${money(food?.summary.cost)} of ingredients`} />
            <MiniStat label="Dish sales" value={money(food?.summary.revenue)} hint="Dishes with a recipe, net of returns" />
            <MiniStat
              label="Waste"
              value={money(food?.summary.waste)}
              hint={food?.summary.wastePercent ? `${food.summary.wastePercent}% of dish sales` : "Written off in the period"}
            />
            <MiniStat
              label="Without a cost"
              value={String((food?.summary.unpricedLines ?? 0) + (food?.summary.unpricedWaste ?? 0))}
              hint="Lines left out because an ingredient had no cost"
            />
          </div>

          <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            <div className="overflow-x-auto">
              <p className="mb-2 text-xs font-medium text-muted-foreground">Dishes</p>
              {(food?.dishes.length ?? 0) === 0 ? (
                <Empty loading={loading} text="No dish with a recipe was sold in this period." />
              ) : (
                <table className="w-full min-w-[440px] text-sm">
                  <thead>
                    <tr className="text-left text-xs text-muted-foreground">
                      <th className="pb-2 font-medium">Dish</th>
                      <th className="pb-2 text-right font-medium">Sold</th>
                      <th className="pb-2 text-right font-medium">Sales</th>
                      <th className="pb-2 text-right font-medium">Cost</th>
                      <th className="pb-2 text-right font-medium">Food cost</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {food!.dishes.map((d) => (
                      <tr key={d.variantId}>
                        <td className="py-2.5 font-medium text-foreground">
                          {d.name}
                          {d.unpricedLines > 0 && <span className="block text-[11px] font-normal text-muted-foreground">{d.unpricedLines} line(s) without a cost</span>}
                        </td>
                        <td className="py-2.5 text-right tabular-nums">{plainQty(d.quantity)}</td>
                        <td className="py-2.5 text-right tabular-nums">{money(d.revenue)}</td>
                        <td className="py-2.5 text-right tabular-nums">{money(d.cost)}</td>
                        <td className="py-2.5 text-right tabular-nums">{d.foodCostPercent ? `${d.foodCostPercent}%` : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="overflow-x-auto">
              <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <Trash className="h-3.5 w-3.5" /> Waste
              </p>
              {(food?.waste.length ?? 0) === 0 ? (
                <Empty loading={loading} text="Nothing written off in this period." />
              ) : (
                <table className="w-full min-w-[360px] text-sm">
                  <thead>
                    <tr className="text-left text-xs text-muted-foreground">
                      <th className="pb-2 font-medium">Item</th>
                      <th className="pb-2 text-right font-medium">Quantity</th>
                      <th className="pb-2 text-right font-medium">Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {food!.waste.map((w) => (
                      <tr key={w.variantId}>
                        <td className="py-2.5 font-medium text-foreground">{w.name}</td>
                        <td className="py-2.5 text-right tabular-nums">
                          {plainQty(w.quantity)} {w.unit}
                        </td>
                        <td className="py-2.5 text-right tabular-nums">{w.unpriced ? <span className="text-muted-foreground">No cost</span> : money(w.value)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}

// ── Pieces ───────────────────────────────────────────────────────────────────

function SectionTitle({ title, detail, icon: Icon }: { title: string; detail?: string; icon?: React.ComponentType<{ className?: string }> }) {
  return (
    <div className="mb-4">
      <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
        {Icon && <Icon className="h-4 w-4 text-muted-foreground" />}
        {title}
      </h2>
      {detail && <p className="mt-1 text-xs text-muted-foreground">{detail}</p>}
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card className="p-4">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="mt-2 text-xl font-bold tabular-nums text-foreground">{value}</p>
      {hint && <p className="mt-1 text-[11px] text-muted-foreground">{hint}</p>}
    </Card>
  );
}

function MiniStat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-border bg-secondary/20 p-3.5">
      <p className="text-[11px] font-medium text-muted-foreground">{label}</p>
      <p className="mt-1 text-lg font-semibold tabular-nums text-foreground">{value}</p>
      {hint && <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Empty({ loading, text }: { loading: boolean; text: string }) {
  return <p className="py-6 text-center text-sm text-muted-foreground">{loading ? "Loading…" : text}</p>;
}

/**
 * One series, so one hue and no legend. The hours run from the first one
 * that traded to the last, with the quiet hours between kept at zero so the
 * shape of the day reads true. Only the busiest hour is labelled; hovering
 * or focusing any bar gives its figures, and the table beneath has them all.
 */
function HourChart({ rows, loading, money }: { rows: SalesReport["byHour"]; loading: boolean; money: (v: string | null) => string }) {
  const [active, setActive] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);

  const hours = useMemo(() => {
    if (rows.length === 0) return [];
    const byHour = new Map(rows.map((r) => [r.hour, r]));
    const first = Math.min(...rows.map((r) => r.hour));
    const last = Math.max(...rows.map((r) => r.hour));
    return Array.from({ length: last - first + 1 }, (_, i) => {
      const hour = first + i;
      return byHour.get(hour) ?? { hour, checks: 0, covers: 0, netSales: "0.00", averageCheck: null, perCover: null };
    });
  }, [rows]);

  if (hours.length === 0) return <Empty loading={loading} text="No restaurant sales in this period." />;

  // Geometry only: bar heights are drawn in pixels, never added up as money.
  const values = hours.map((h) => Math.max(0, Money.toNumber(Money.toMinor(h.netSales), 2)));
  const max = Math.max(...values, 0);
  const peak = values.indexOf(max);
  const labelEvery = hours.length > 12 ? 3 : hours.length > 6 ? 2 : 1;
  const shown = active === null ? null : hours[active];

  return (
    <div>
      <div className="mb-2 flex min-h-[20px] items-center justify-between gap-3 text-xs">
        <span className="text-muted-foreground" aria-live="polite">
          {shown
            ? `${hourLabel(shown.hour)}–${hourLabel((shown.hour + 1) % 24)} · ${money(shown.netSales)} · ${shown.checks} check${shown.checks === 1 ? "" : "s"} · ${shown.covers} cover${shown.covers === 1 ? "" : "s"}`
            : "Hover over or focus a bar for its figures."}
        </span>
        <button type="button" onClick={() => setAsTable((v) => !v)} className="shrink-0 cursor-pointer font-medium text-primary-text hover:underline">
          {asTable ? "Show chart" : "Show as table"}
        </button>
      </div>

      {asTable ? (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th className="pb-2 font-medium">Hour</th>
              <th className="pb-2 text-right font-medium">Checks</th>
              <th className="pb-2 text-right font-medium">Covers</th>
              <th className="pb-2 text-right font-medium">Net sales</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {hours.map((h) => (
              <tr key={h.hour}>
                <td className="py-2 tabular-nums">{hourLabel(h.hour)}</td>
                <td className="py-2 text-right tabular-nums">{h.checks}</td>
                <td className="py-2 text-right tabular-nums">{h.covers}</td>
                <td className="py-2 text-right tabular-nums">{money(h.netSales)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div role="group" aria-label="Net sales by hour of the day">
          <div className="relative flex h-48 items-end gap-0.5 border-b border-border pt-6">
            {hours.map((h, i) => {
              const height = max > 0 ? (values[i]! / max) * 100 : 0;
              return (
                <button
                  key={h.hour}
                  type="button"
                  aria-label={`${hourLabel(h.hour)}: ${money(h.netSales)}, ${h.checks} checks`}
                  onMouseEnter={() => setActive(i)}
                  onMouseLeave={() => setActive(null)}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive(null)}
                  // The hit area is the whole column, taller and wider than the bar.
                  className="group relative flex h-full flex-1 cursor-default items-end justify-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {i === peak && max > 0 && (
                    <span className="pointer-events-none absolute left-1/2 -translate-x-1/2 whitespace-nowrap text-[10px] font-medium tabular-nums text-foreground" style={{ bottom: `calc(${height}% + 4px)` }}>
                      {money(h.netSales)}
                    </span>
                  )}
                  <span
                    className={cn(
                      "block w-full max-w-[28px] rounded-t-[4px] bg-primary transition-opacity",
                      active !== null && active !== i ? "opacity-40" : "opacity-100",
                      values[i] === 0 && "bg-transparent",
                    )}
                    style={{ height: `${height}%` }}
                  />
                </button>
              );
            })}
          </div>
          <div className="mt-1.5 flex gap-0.5">
            {hours.map((h, i) => (
              <span key={h.hour} className="flex-1 text-center text-[10px] tabular-nums text-muted-foreground">
                {i % labelEvery === 0 ? hourLabel(h.hour) : ""}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
