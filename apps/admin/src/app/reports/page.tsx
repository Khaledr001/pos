"use client";

import React, { useEffect, useState, useCallback } from "react";
import {
  TrendingUp,
  Coins,
  Boxes,
  RefreshCw,
  ShieldCheck,
  Layers,
  X,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useTenantSettings } from "@/lib/tenant-settings";
import { api } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { Segmented } from "@/components/ui/segmented";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { SelectField } from "@/components/ui/select";
import { BarChart } from "@/components/ui/bar-chart";

interface FinancialSummary {
  range: { from: string; to: string };
  revenue: string;
  cost: string;
  grossProfit: string;
  grossMarginPercent: string;
  expenses: string;
  netProfit: string;
  unitsSold: string;
  taxCollected: string;
}

interface TopProduct {
  variantId: string;
  sku: string;
  productName: string;
  quantity: string;
  revenue: string;
}

interface InventorySummary {
  totals: {
    variants: number;
    units: string;
    value: string;
    outOfStock: number;
  };
  lowStock: unknown[];
}

interface SalesReport {
  summary?: { saleCount: number; total: string; tax: string; averageSale: string };
  daily: Array<{ date: string; saleCount: number; total: string }>;
}

interface Branch {
  id: string;
  name: string;
}

const RANGES = { "7d": 6, "30d": 29, "90d": 89 } as const;
type RangeKey = keyof typeof RANGES;
/** "custom" is a period that arrived in a link — the assistant's "Open" — rather than a preset. */
type RangeChoice = RangeKey | "custom";

const RANK_BY = { revenue: "Revenue", quantity: "Units sold", margin: "Margin" } as const;
type RankBy = keyof typeof RANK_BY;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A calendar date `days` before today at the business. Not `toISOString()`,
 * which is UTC: in Dubai that is still yesterday until 04:00, and "the last
 * 7 days" would leave out this morning's trading.
 */
function isoDaysAgo(days: number, timeZone: string): string {
  // en-CA formats as YYYY-MM-DD.
  const today = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

function money(value: string | undefined): string {
  return Number(value ?? "0").toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export default function ReportsPage() {
  const { tokens } = useAuth();
  const timeZone = useTenantSettings().locale.timezone;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [financial, setFinancial] = useState<FinancialSummary | null>(null);
  const [topProducts, setTopProducts] = useState<TopProduct[]>([]);
  const [invSummary, setInvSummary] = useState<InventorySummary | null>(null);
  const [salesReport, setSalesReport] = useState<SalesReport | null>(null);
  const [range, setRange] = useState<{ key: RangeChoice; from: string; to: string }>({ key: "30d", from: "", to: "" });
  const [branch, setBranch] = useState("");
  const [rankBy, setRankBy] = useState<RankBy>("revenue");
  const [topLimit, setTopLimit] = useState(5);
  const [branches, setBranches] = useState<Branch[]>([]);
  // False until the URL is read, so a linked period does not load the
  // default 30 days first and then flash over to the right figures.
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const from = params.get("from") ?? "";
    const to = params.get("to") ?? "";
    if (ISO_DATE.test(from) && ISO_DATE.test(to) && from <= to) setRange({ key: "custom", from, to });
    setBranch(params.get("branch") ?? "");
    const by = params.get("by");
    if (by && by in RANK_BY) setRankBy(by as RankBy);
    const limit = Number(params.get("limit"));
    if (Number.isInteger(limit) && limit >= 1 && limit <= 50) setTopLimit(limit);
    setReady(true);
  }, []);

  // The URL follows what is on screen, so a refresh or a shared link shows the same report.
  useEffect(() => {
    if (!ready) return;
    const params = new URLSearchParams();
    if (range.key === "custom") {
      params.set("from", range.from);
      params.set("to", range.to);
    }
    if (branch) params.set("branch", branch);
    if (rankBy !== "revenue") params.set("by", rankBy);
    if (topLimit !== 5) params.set("limit", String(topLimit));
    const query = params.toString();
    const next = `${window.location.pathname}${query ? `?${query}` : ""}`;
    if (next !== `${window.location.pathname}${window.location.search}`) window.history.replaceState(window.history.state, "", next);
  }, [ready, range, branch, rankBy, topLimit]);

  useEffect(() => {
    if (!tokens?.accessToken) return;
    api
      .get<{ items: Branch[] }>("/branches", { accessToken: tokens.accessToken, query: { limit: 200 } })
      .then((res) => setBranches(res.items ?? []))
      .catch(() => undefined);
  }, [tokens?.accessToken]);

  const fetchReports = useCallback(async () => {
    if (!tokens?.accessToken || !ready) return;
    setLoading(true);
    setError(null);

    const custom = range.key === "custom";
    const to = custom ? range.to : isoDaysAgo(0, timeZone);
    const from = custom ? range.from : isoDaysAgo(RANGES[range.key as RangeKey], timeZone);
    const branchId = branch || undefined;

    try {
      const [finRes, topRes, invRes, salesRes] = await Promise.allSettled([
        api.get<FinancialSummary>("/reports/financial", {
          accessToken: tokens.accessToken,
          query: { from, to, branchId },
        }),
        api.get<{ items: TopProduct[] }>("/reports/top-products", {
          accessToken: tokens.accessToken,
          query: { from, to, branchId, by: rankBy, limit: topLimit },
        }),
        api.get<InventorySummary>("/reports/inventory", { accessToken: tokens.accessToken, query: { branchId } }),
        api.get<SalesReport>("/reports/sales", { accessToken: tokens.accessToken, query: { from, to, branchId } }),
      ]);

      if (finRes.status === "fulfilled") setFinancial(finRes.value);
      else setError((prev) => prev ?? finRes.reason?.message ?? "Failed to load financial figures.");

      if (topRes.status === "fulfilled") setTopProducts(topRes.value?.items ?? []);
      if (invRes.status === "fulfilled") setInvSummary(invRes.value);
      setSalesReport(salesRes.status === "fulfilled" ? salesRes.value : null);
    } finally {
      setLoading(false);
    }
  }, [tokens, ready, range, branch, rankBy, topLimit, timeZone]);

  useEffect(() => {
    fetchReports();
  }, [fetchReports]);

  const sales = salesReport?.summary;

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">Analytics & Financial Reports</h1>
            <Badge variant="secondary">FTA Compliant Audits</Badge>
          </div>
          <p className="mt-1.5 text-sm text-muted-foreground">
            Revenue tracking, margin calculations, weighted-average stock valuation, and tax summaries.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {(branches.length > 1 || branch) && (
            <SelectField
              value={branch}
              onValueChange={setBranch}
              label="Branch"
              size="sm"
              className="w-full sm:w-52"
              options={[{ value: "", label: "All branches" }, ...branches.map((b) => ({ value: b.id, label: b.name }))]}
            />
          )}
          {range.key === "custom" && (
            <span className="inline-flex h-9 items-center gap-1.5 rounded-full bg-raised py-1 pl-3.5 pr-1 text-[13px] font-medium text-foreground shadow-raised">
              <span className="tabular">{range.from === range.to ? range.from : `${range.from} to ${range.to}`}</span>
              <button
                type="button"
                onClick={() => setRange({ key: "30d", from: "", to: "" })}
                aria-label="Clear this period and show the last 30 days"
                className="flex size-7 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            </span>
          )}
          <Segmented<RangeChoice>
            label="Report period"
            value={range.key}
            onChange={(key) => setRange({ key, from: "", to: "" })}
            options={(Object.keys(RANGES) as RangeKey[]).map((r) => ({
              value: r,
              label: r === "7d" ? "Last 7 days" : r === "30d" ? "Last 30 days" : "Last 90 days",
            }))}
          />
          <Button variant="outline" size="sm" onClick={fetchReports} disabled={loading}>
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
            Refresh
          </Button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
          {error}
        </div>
      )}

      {financial && (
        <p className="text-xs text-muted-foreground">
          Showing {financial.range.from} to {financial.range.to}
        </p>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="hover:shadow-md transition-all">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">Gross Revenue</span>
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-500/10 text-info">
                <TrendingUp className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-3">
              <span className="tabular text-2xl font-bold text-foreground">
                {loading ? "—" : `AED ${money(financial?.revenue)}`}
              </span>
              <p className="text-[11px] text-muted-foreground mt-1">
                {financial ? `${financial.unitsSold} units sold` : "No data for this range"}
              </p>
            </div>
          </CardContent>
        </Card>

        <Card className="hover:shadow-md transition-all">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">Stock Valuation (Cost)</span>
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/10 text-success">
                <Boxes className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-3">
              <span className="tabular text-2xl font-bold text-foreground">
                {loading ? "—" : `AED ${money(invSummary?.totals.value)}`}
              </span>
              <p className="text-[11px] text-muted-foreground mt-1">
                Weighted average unit cost
              </p>
            </div>
          </CardContent>
        </Card>

        <Card className="hover:shadow-md transition-all">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">Est. Gross Margin</span>
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/10 text-warning">
                <Coins className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-3">
              <span className="tabular text-2xl font-bold text-foreground">
                {loading ? "—" : financial ? `${financial.grossMarginPercent}%` : "—"}
              </span>
              <p className="text-[11px] text-muted-foreground mt-1">
                {financial ? `AED ${money(financial.grossProfit)} margin` : "No data for this range"}
              </p>
            </div>
          </CardContent>
        </Card>

        <Card className="hover:shadow-md transition-all">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">VAT Output</span>
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet-500/10 text-violet-600 dark:text-violet-400">
                <ShieldCheck className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-3">
              <span className="tabular text-2xl font-bold text-foreground">
                {loading ? "—" : `AED ${money(financial?.taxCollected)}`}
              </span>
              <p className="text-[11px] text-muted-foreground mt-1">
                FTA tax return audit ready
              </p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Daily sales — the same figures the assistant's sales summary reads. */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Daily sales</CardTitle>
          <CardDescription className="text-xs mt-1">
            {loading
              ? "Loading…"
              : sales && sales.saleCount > 0
                ? `${sales.saleCount} ${sales.saleCount === 1 ? "sale" : "sales"} · AED ${money(sales.total)} including VAT · average sale AED ${money(sales.averageSale)}`
                : "No sales in this period."}
          </CardDescription>
        </CardHeader>
        {!loading && salesReport && salesReport.daily.length > 0 && (
          <CardContent>
            <BarChart
              label="Sales per day"
              height="h-36"
              data={salesReport.daily.map((d) => ({ label: d.date.slice(5), value: Number(d.total) }))}
            />
          </CardContent>
        )}
      </Card>

      {/* Main Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Top Selling Products */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-base">Top Performing Products</CardTitle>
                <CardDescription className="text-xs mt-1">Best sellers in the selected range</CardDescription>
              </div>
              <SelectField
                value={rankBy}
                onValueChange={(v) => setRankBy(v as RankBy)}
                label="Rank top products by"
                size="sm"
                className="w-36"
                options={(Object.keys(RANK_BY) as RankBy[]).map((k) => ({ value: k, label: `By ${RANK_BY[k].toLowerCase()}` }))}
              />
            </div>
          </CardHeader>
          <CardContent>
            {loading ? (
              <p className="py-6 text-center text-xs text-muted-foreground">Loading...</p>
            ) : topProducts.length === 0 ? (
              <div className="py-8 text-center">
                <Layers className="mx-auto h-8 w-8 text-muted-foreground/30" />
                <p className="mt-2 text-xs text-muted-foreground">No sales in this range yet.</p>
              </div>
            ) : (
              <div className="divide-y divide-border">
                {topProducts.map((p, idx) => (
                  <div key={p.variantId} className="flex items-center justify-between py-3.5 first:pt-0 last:pb-0">
                    <div className="flex items-center gap-3">
                      <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-secondary text-xs font-bold font-mono text-muted-foreground">
                        #{idx + 1}
                      </span>
                      <div>
                        <p className="text-xs font-semibold text-foreground">{p.productName}</p>
                        <p className="text-[10px] font-mono text-muted-foreground">SKU: {p.sku}</p>
                      </div>
                    </div>
                    <div className="text-right">
                      <p className="text-xs font-mono font-bold text-foreground">AED {money(p.revenue)}</p>
                      <p className="text-[10px] text-muted-foreground">{p.quantity} units sold</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Financial & Stock Health Breakdown */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-base">Inventory Health & Cost Analysis</CardTitle>
                <CardDescription className="text-xs mt-1">Real-time valuation vs stock risk metrics</CardDescription>
              </div>
              <Badge variant="outline">Real-time DB</Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-xl border border-border p-4 space-y-3 bg-secondary/20">
              <div className="flex justify-between items-center text-xs">
                <span className="text-muted-foreground">Active Catalog Items</span>
                <span className="font-semibold text-foreground">
                  {loading ? "—" : `${invSummary?.totals.variants ?? 0} SKUs`}
                </span>
              </div>
              <div className="flex justify-between items-center text-xs">
                <span className="text-muted-foreground">Low Stock Warnings</span>
                <Badge variant="warning">
                  {loading ? "—" : `${invSummary?.lowStock.length ?? 0} Products below reorder level`}
                </Badge>
              </div>
              <div className="flex justify-between items-center text-xs">
                <span className="text-muted-foreground">Out of Stock</span>
                <span className="font-semibold text-muted-foreground">
                  {loading ? "—" : `${invSummary?.totals.outOfStock ?? 0} SKUs`}
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-border p-4 space-y-2.5">
              <p className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 text-success" />
                Accounting & Compliance Verification
              </p>
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                All receipts and credit notes maintain append-only ledgers. Profit margins are calculated using strict decimal fixed-point arithmetic to prevent floating-point drift.
              </p>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
