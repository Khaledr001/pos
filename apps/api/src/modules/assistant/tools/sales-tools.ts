import { z } from "zod";
import type { ReportsService } from "../../reports/reports.service.js";
import type { SalesService } from "../../sales/sales.service.js";
import {
  BranchInput,
  PANEL_PAGE_SIZE,
  PeriodInput,
  SUMMARY_ROWS,
  clean,
  defineTool,
  link,
  localDateTime,
  money,
  plural,
  qty,
  resolveBranch,
  resolvePeriod,
  where,
  type AssistantTool,
  type ToolContext,
} from "./tool.js";

interface SalesReport {
  range: { from: string; to: string };
  summary: { saleCount: number; gross: string; discount: string; tax: string; total: string; averageSale: string } | undefined;
  daily: Array<{ date: string; saleCount: number; total: string }>;
  tender: Array<{ method: string; total: string; count: number }>;
}

interface TopProductsReport {
  items: Array<{
    variantId: string;
    sku: string;
    productName: string;
    quantity: string;
    revenue: string;
    margin: string;
    marginPercent: string | null;
    saleCount: number;
  }>;
}

interface SaleRow {
  id: string;
  saleNumber: string;
  occurredAt: string | Date;
  total: string;
  dueAmount: string;
  status: string;
  documentType: "invoice" | "credit_note";
  branchName: string | null;
  customerName: string | null;
  cashierName: string | null;
  paymentMethods: string[] | null;
}

const Range = z.object({ ...PeriodInput, branch: BranchInput });
type RangeInput = z.infer<typeof Range>;

function range(input: RangeInput, ctx: ToolContext) {
  const branch = resolveBranch(input.branch, ctx);
  const period = resolvePeriod(input, ctx.today);
  return { branch, period, query: { branchId: branch?.id, from: period.from, to: period.to } };
}

export function salesTools(deps: { reports: ReportsService; sales: SalesService }): AssistantTool[] {
  const salesSummary = defineTool({
    name: "sales_summary",
    description:
      "Sales totals for a period: number of sales, gross, discounts, tax, net total, average sale, the best and worst days, and takings by payment method. Excludes voided sales; returns net out.",
    input: Range,
    permissions: ["report:read"],
    step: "Added up sales",
    topic: "sales totals",
    async run(input, ctx) {
      const { branch, period, query } = range(input, ctx);
      const report = (await deps.reports.sales(query)) as SalesReport;
      const s = report.summary;
      if (!s || s.saleCount === 0) {
        return { summary: `No sales ${where(branch, ctx)} for ${period.label} (${period.from} to ${period.to}).`, detail: "no sales" };
      }
      const days = [...report.daily].sort((a, b) => Number(b.total) - Number(a.total));
      const best = days[0];
      const worst = days.length > 1 ? days[days.length - 1] : undefined;
      const tender = report.tender
        .filter((t) => t.count > 0)
        .map((t) => `${t.method} ${money(t.total)}`)
        .join(", ");
      return {
        summary: [
          `Sales ${where(branch, ctx)} for ${period.label} (${period.from} to ${period.to}):`,
          `- ${plural(s.saleCount, "sale")}, net total ${money(s.total, ctx.currency)} (gross ${money(s.gross)}, discounts ${money(s.discount)}, tax ${money(s.tax)})`,
          `- average sale ${money(s.averageSale, ctx.currency)}`,
          best ? `- best day ${best.date}: ${money(best.total)} from ${plural(best.saleCount, "sale")}` : null,
          worst ? `- quietest day with sales ${worst.date}: ${money(worst.total)}` : null,
          tender ? `- by payment method: ${tender}` : null,
          `- ${plural(report.daily.length, "day")} with sales; the daily chart is in the panel.`,
        ]
          .filter(Boolean)
          .join("\n"),
        detail: `${money(s.total, ctx.currency)} · ${plural(s.saleCount, "sale")}`,
        result: {
          kind: "sales_summary",
          label: `Sales ${where(branch, ctx)} · ${period.label}`,
          query: { ...input, from: period.from, to: period.to, period: undefined },
          itemIds: [],
          total: s.saleCount,
        },
      };
    },
    panel: {
      kind: "sales_summary",
      async page(input, _page, ctx) {
        const { query } = range(input, ctx);
        const report = (await deps.reports.sales(query)) as SalesReport;
        const href = link("/reports", { from: query.from, to: query.to, branch: query.branchId });
        return {
          columns: [
            { key: "date", label: "Day" },
            { key: "count", label: "Sales", align: "end" },
            { key: "total", label: "Total", align: "end" },
          ],
          rows: report.daily.map((d) => ({ id: d.date, date: d.date, count: d.saleCount, total: money(d.total) })),
          total: report.daily.length,
          chart: report.daily.map((d) => ({ label: d.date.slice(5), value: Number(d.total) })),
          href,
        };
      },
    },
  });

  const TopProducts = Range.extend({
    by: z.enum(["revenue", "quantity", "margin"]).optional().describe("Rank by revenue (default), units sold, or margin."),
    limit: z.number().int().min(1).max(50).optional().describe("How many, default 10."),
  });

  const topProducts = defineTool({
    name: "top_products",
    description: "Best-selling products in a period, ranked by revenue, units sold or margin. Includes margin, so it needs cost access.",
    input: TopProducts,
    permissions: ["report:financial"],
    step: "Ranked products",
    topic: "best sellers and margins",
    async run(input, ctx) {
      const { branch, period, query } = range(input, ctx);
      const by = input.by ?? "revenue";
      const report = (await deps.reports.topProducts({ ...query, by, limit: input.limit ?? 10 })) as TopProductsReport;
      const lines = report.items
        .slice(0, Math.min(input.limit ?? 10, 10))
        .map((r, i) => `${i + 1}. ${clean(r.productName)} [SKU ${clean(r.sku, 30)}] · revenue ${money(r.revenue)} · ${qty(r.quantity)} units · margin ${money(r.margin)}${r.marginPercent ? ` (${r.marginPercent}%)` : ""}`);
      return {
        summary:
          report.items.length === 0
            ? `No products sold ${where(branch, ctx)} for ${period.label}.`
            : `Top products by ${by} ${where(branch, ctx)} for ${period.label} (${period.from} to ${period.to}), amounts in ${ctx.currency}:\n${lines.join("\n")}`,
        detail: plural(report.items.length, "product"),
        result: report.items.length
          ? {
              kind: "top_products",
              label: `Top products by ${by} ${where(branch, ctx)} · ${period.label}`,
              query: { ...input, by, from: period.from, to: period.to, period: undefined },
              itemIds: report.items.map((r) => r.variantId),
              total: report.items.length,
            }
          : undefined,
      };
    },
    panel: {
      kind: "top_products",
      async page(input, _page, ctx) {
        const { query } = range(input, ctx);
        const by = input.by ?? "revenue";
        const limit = input.limit ?? 10;
        const report = (await deps.reports.topProducts({ ...query, by, limit })) as TopProductsReport;
        const href = link("/reports", { from: query.from, to: query.to, branch: query.branchId, by, limit });
        return {
          columns: [
            { key: "name", label: "Product" },
            { key: "quantity", label: "Units", align: "end" },
            { key: "revenue", label: "Revenue", align: "end" },
            { key: "margin", label: "Margin", align: "end" },
          ],
          rows: report.items.map((r) => ({
            id: r.variantId,
            name: clean(r.productName, 120),
            quantity: qty(r.quantity),
            revenue: money(r.revenue),
            margin: r.marginPercent ? `${money(r.margin)} · ${r.marginPercent}%` : money(r.margin),
          })),
          total: report.items.length,
          chart: report.items.slice(0, 10).map((r) => ({ label: clean(r.productName, 18), value: Number(r.revenue) })),
          href,
        };
      },
    },
  });

  const profitSummary = defineTool({
    name: "profit_summary",
    description: "Revenue, cost of goods, gross profit and margin, recorded expenses and profit after expenses, and VAT collected, for a period.",
    input: Range,
    permissions: ["report:financial"],
    feature: "financialReports",
    step: "Worked out profit",
    topic: "profit and cost figures",
    async run(input, ctx) {
      const { branch, period, query } = range(input, ctx);
      const r = (await deps.reports.financial(query)) as {
        revenue: string;
        cost: string;
        grossProfit: string;
        grossMarginPercent: string | null;
        expenses: string;
        netProfit: string;
        taxCollected: string;
      };
      return {
        summary: [
          `Profit ${where(branch, ctx)} for ${period.label} (${period.from} to ${period.to}), in ${ctx.currency}:`,
          `- revenue (before tax) ${money(r.revenue)}`,
          `- cost of goods sold ${money(r.cost)}`,
          `- gross profit ${money(r.grossProfit)}${r.grossMarginPercent ? ` (${r.grossMarginPercent}% margin)` : ""}`,
          `- recorded expenses ${money(r.expenses)}`,
          `- profit after recorded expenses ${money(r.netProfit)} (not statutory net profit: payroll and rent live outside this system unless entered as expenses)`,
          `- tax collected ${money(r.taxCollected)}`,
        ].join("\n"),
        detail: `gross profit ${money(r.grossProfit, ctx.currency)}`,
      };
    },
  });

  const FindSales = z.object({
    ...PeriodInput,
    branch: BranchInput,
    query: z.string().trim().max(100).optional().describe("A sale number, or words from the customer's name."),
    status: z.enum(["completed", "voided", "returned", "partially_returned"]).optional(),
    unpaidOnly: z.boolean().optional().describe("Only sales with money still owed."),
  });
  type FindSalesInput = z.infer<typeof FindSales>;

  const salesPage = async (input: FindSalesInput, pageNo: number, ctx: ToolContext) => {
    const branch = resolveBranch(input.branch, ctx);
    const dated = input.period || input.from || input.to ? resolvePeriod(input, ctx.today) : undefined;
    const page = (await deps.sales.list({
      page: pageNo,
      limit: PANEL_PAGE_SIZE,
      branchId: branch?.id,
      from: dated?.from,
      to: dated?.to,
      q: input.query || undefined,
      status: input.status as never,
      sortBy: "occurredAt",
      sortOrder: "desc",
    } as never)) as { items: SaleRow[]; meta: { total: number } };
    const items = input.unpaidOnly ? page.items.filter((s) => Number(s.dueAmount) > 0) : page.items;
    return { branch, dated, items, total: input.unpaidOnly ? items.length : page.meta.total };
  };

  const findSales = defineTool({
    name: "find_sales",
    description: "Look up individual sales and returns, newest first: by sale number, customer name, period, branch or status.",
    input: FindSales,
    permissions: ["sale:read"],
    step: "Looked up sales",
    topic: "individual sales",
    async run(input, ctx) {
      const { branch, dated, items, total } = await salesPage(input, 1, ctx);
      const lines = items
        .slice(0, SUMMARY_ROWS)
        .map(
          (s) =>
            `- ${clean(s.saleNumber, 30)} id:${s.id} · ${localDateTime(s.occurredAt, ctx.timeZone)} · ${money(s.total, ctx.currency)}${Number(s.dueAmount) > 0 ? ` (owes ${money(s.dueAmount)})` : ""} · ${s.status}${s.documentType === "credit_note" ? " · return" : ""}${s.customerName ? ` · ${clean(s.customerName, 40)}` : ""}${s.branchName ? ` · ${clean(s.branchName, 30)}` : ""}`,
        );
      const scope = `${where(branch, ctx)}${dated ? ` for ${dated.label}` : ""}`;
      return {
        summary: total === 0 ? `No sales found ${scope}.` : `${plural(total, "sale")} found ${scope}, newest first:\n${lines.join("\n")}`,
        detail: plural(total, "sale"),
        result: total
          ? { kind: "sales", label: `Sales ${scope}`, query: { ...input, from: dated?.from, to: dated?.to, period: undefined }, itemIds: items.map((s) => s.id), total }
          : undefined,
      };
    },
    panel: {
      kind: "sales",
      async page(input, pageNo, ctx) {
        const { branch, dated, items, total } = await salesPage(input, pageNo, ctx);
        return {
          columns: [
            { key: "number", label: "Sale" },
            { key: "when", label: "When" },
            { key: "customer", label: "Customer" },
            { key: "status", label: "Status" },
            { key: "total", label: "Total", align: "end" },
          ],
          rows: items.map((s) => ({
            id: s.id,
            number: s.saleNumber,
            when: localDateTime(s.occurredAt, ctx.timeZone),
            customer: s.customerName ? clean(s.customerName, 60) : "Walk-in",
            status: s.documentType === "credit_note" ? "return" : s.status,
            total: money(s.total),
          })),
          total,
          href: link("/sales", { q: input.query, from: dated?.from, to: dated?.to, branch: branch?.id, status: input.status }),
        };
      },
    },
  });

  const GetSale = z.object({ saleId: z.string().uuid().describe("The sale's id, from find_sales.") });

  const getSale = defineTool({
    name: "get_sale",
    description: "One sale in full: its lines, discounts, tax, payments and what is still owed.",
    input: GetSale,
    permissions: ["sale:read"],
    step: "Opened a sale",
    topic: "sale details",
    async run(input, ctx) {
      const sale = (await deps.sales.findById(input.saleId)) as {
        saleNumber: string;
        occurredAt: string | Date;
        status: string;
        documentType: string;
        subtotal: string;
        discountAmount: string;
        taxAmount: string;
        total: string;
        paidAmount: string;
        dueAmount: string;
        items: Array<{ productName: string; productSku: string; quantity: string; unitPrice: string; total: string }>;
        payments: Array<{ method: string; amount: string }>;
      };
      const lines = sale.items
        .slice(0, 15)
        .map((l) => `- ${clean(l.productName, 60)} [SKU ${clean(l.productSku, 30)}] ${qty(l.quantity)} × ${money(l.unitPrice)} = ${money(l.total)}`);
      return {
        summary: [
          `${sale.documentType === "credit_note" ? "Return" : "Sale"} ${clean(sale.saleNumber, 30)} on ${localDateTime(sale.occurredAt, ctx.timeZone)}, status ${sale.status}, in ${ctx.currency}:`,
          ...lines,
          sale.items.length > 15 ? `- …and ${sale.items.length - 15} more lines` : null,
          `Subtotal ${money(sale.subtotal)}, discount ${money(sale.discountAmount)}, tax ${money(sale.taxAmount)}, total ${money(sale.total)}.`,
          `Paid ${money(sale.paidAmount)}${sale.payments.length ? ` (${sale.payments.map((p) => `${p.method} ${money(p.amount)}`).join(", ")})` : ""}; still owed ${money(sale.dueAmount)}.`,
        ]
          .filter(Boolean)
          .join("\n"),
        detail: clean(sale.saleNumber, 30),
      };
    },
  });

  return [salesSummary, topProducts, profitSummary, findSales, getSale];
}
