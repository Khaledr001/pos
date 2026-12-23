"use client";

import React, { useState, useCallback, useEffect } from "react";
import Link from "next/link";
import { CREDIT_NOTE_REASON_LABELS, type CreditNoteReason, type SaleStatus } from "@devsfleet/shared-types";
import {
  RefreshCw, CreditCard, Banknote, Receipt, ShoppingCart,
  Printer, AlertCircle, FileText, Ban, Undo2, X,
  ScanLine,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { api, apiDownload, printBlob } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { formatMoney } from "@/lib/format";
import { useTenantSettings } from "@/lib/tenant-settings";
import { readListResult, useListData, useListQuery } from "@/lib/use-list-query";
import { DateRangeFilter } from "../_components/date-range-filter";
import { ExportMenu } from "../_components/export-menu";
import { Button } from "@/components/ui/button";
import { SelectField } from "@/components/ui/select";
import { Card } from "@/components/ui/card";
import {
  SortableTh, Table, TableBody, TableContainer, TableEmpty, TableHead,
  TablePagination, TableSearch, Th, numericCell,
} from "@/components/ui/data-table";
import { MobileEmpty, MobileList, MobileRow, MobileSort, listCard } from "@/components/ui/mobile-list";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
  DialogDescription, DialogFooter,
} from "@/components/ui/dialog";
import { usePermission } from "@/lib/require-auth";
import { EinvoiceStatusBadge } from "@/components/einvoice/status-badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { SENT_INVOICE_HINT, type EinvoiceRef } from "@/lib/einvoice";
import {
  ReturnSaleDialog,
  VoidSaleDialog,
  saleActionState,
  type ActionableSale,
} from "./sale-actions";

// ── Types ─────────────────────────────────────────────────────────────────

interface SalePayment {
  method: string;
  amount: string;
}

interface SaleItem {
  id: string;
  productName: string;
  variantName: string;
  productSku: string;
  quantity: string;
  unitPrice: string;
  discountPercent: string;
  taxPercent: string;
  total: string;
  /** How much of this line has already gone back — caps a further return. */
  returnedQuantity?: string;
}

/** `GET /sales/:id` — the full document, lines and payments included. */
interface SaleDetail extends Sale {
  items?: SaleItem[];
  discountAmount?: string;
  notes?: string | null;
  voidedAt?: string | null;
}

interface Sale {
  id: string;
  saleNumber?: string;
  invoiceNumber?: string;
  occurredAt?: string;
  createdAt?: string;
  customerName?: string | null;
  customer?: { name: string } | null;
  branchName?: string;
  branchCode?: string;
  branch?: { code: string; name: string };
  cashierName?: string;
  subtotal?: string;
  taxAmount?: string;
  total: string;
  paidAmount?: string;
  dueAmount?: string;
  status: string;
  payments?: SalePayment[];
  /** Distinct tender types — what the list endpoint sends instead of `payments`. */
  paymentMethods?: string[];
  /** Set when this document is itself a return (a credit note) — it can be neither voided nor returned. */
  returnOfSaleId?: string | null;
  /** "invoice" or "credit_note". Older payloads omit it; `returnOfSaleId` then says the same thing. */
  documentType?: "invoice" | "credit_note";
  creditReason?: CreditNoteReason | null;
  creditReasonNote?: string | null;
  /** The invoice a credit note refers to. */
  originalSaleNumber?: string | null;
  /** Where this document stands with the e-invoicing network, when it is subject to it. */
  einvoice?: EinvoiceRef | null;
}

const isCreditNote = (sale: Pick<Sale, "documentType" | "returnOfSaleId"> | null | undefined): boolean =>
  sale?.documentType === "credit_note" || (!sale?.documentType && !!sale?.returnOfSaleId);

const PAYMENT_ICONS: Record<string, React.ReactNode> = {
  cash: <Banknote className="h-3.5 w-3.5 text-success" />,
  card: <CreditCard className="h-3.5 w-3.5 text-primary-text" />,
  credit: <Receipt className="h-3.5 w-3.5 text-warning" />,
  split: <CreditCard className="h-3.5 w-3.5 text-violet-500" />,
};

const SALE_STATUS_OPTIONS: { value: SaleStatus; label: string }[] = [
  { value: "completed", label: "Completed" },
  { value: "partially_returned", label: "Partly returned" },
  { value: "returned", label: "Returned" },
  { value: "voided", label: "Voided" },
];

// ── Component ─────────────────────────────────────────────────────────────

export default function SalesPage() {
  const mayScan = usePermission("sale:create");
  const { tokens } = useAuth();
  const settings = useTenantSettings();
  const currency = settings.currency.base;

  const LIMIT = 50;
  // `cashSessionId` arrives from the cash drawers page; `drawer` is only its
  // session number, carried along so the chip can say which drawer it is.
  const list = useListQuery({
    sortBy: "occurredAt",
    sortOrder: "desc",
    filters: { cashSessionId: "", drawer: "", from: "", to: "", branch: "", status: "" },
  });
  const drawerFilter = list.filters.cashSessionId;
  const { q, page, sortBy, sortOrder } = list;
  const { from, to, branch, status } = list.filters;

  /** What the list shows, minus paging — the export downloads exactly this. */
  const filterQuery = {
    q: q.trim() || undefined,
    cashSessionId: drawerFilter || undefined,
    from: from || undefined,
    to: to || undefined,
    branchId: branch || undefined,
    status: status || undefined,
    sortBy,
    sortOrder,
  };

  const loadSales = useCallback(
    async (signal: AbortSignal) =>
      readListResult<Sale>(
        await api.get<unknown>("/sales", {
          accessToken: tokens?.accessToken,
          signal,
          query: { ...filterQuery, page, limit: LIMIT },
        }),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tokens?.accessToken, q, page, sortBy, sortOrder, drawerFilter, from, to, branch, status],
  );
  const { items: sales, total, loading, initialLoading, error: loadError, reload: fetchSales } =
    useListData(loadSales, list.ready);
  const [actionError, setError] = useState<string | null>(null);
  const error = actionError ?? loadError;

  // Only the branches this person can see come back, so a single-branch
  // cashier never gets a picker with one choice in it.
  const [branches, setBranches] = useState<{ id: string; name: string; code: string }[]>([]);
  useEffect(() => {
    if (!tokens?.accessToken) return;
    api
      .get<{ items: { id: string; name: string; code: string }[] }>("/branches", { accessToken: tokens.accessToken, query: { limit: 200 } })
      .then((res) => setBranches(res.items ?? []))
      .catch(() => undefined);
  }, [tokens?.accessToken]);

  // Row click → the full invoice. Fetched fresh rather than reusing the list
  // row, which carries no lines at all.
  const [selected, setSelected] = useState<SaleDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  /** Which invoice is downloading, so only its own button shows a spinner. */
  const [downloading, setDownloading] = useState<string | null>(null);

  const openSale = useCallback(async (sale: Sale) => {
    setDetailLoading(true);
    // Shown immediately from the list row so the dialog is never blank while
    // the lines load.
    setSelected(sale);
    try {
      const full = await api.get<SaleDetail>(`/sales/${sale.id}`, {
        accessToken: tokens?.accessToken,
      });
      setSelected(full);
    } catch (err: any) {
      setError(err?.message || "Failed to load the invoice.");
      setSelected(null);
    } finally {
      setDetailLoading(false);
    }
  }, [tokens]);

  /**
   * Void and return.
   *
   * Both are gated on a permission AND on the sale's own state — a voided
   * sale cannot be returned, a partly-returned one cannot be voided. The
   * rules live in `saleActionState` next to the dialogs, so the button and
   * the service cannot drift apart.
   */
  const mayVoid = usePermission("sale:void");
  const mayReturn = usePermission("sale:return");
  const [voiding, setVoiding] = useState(false);
  const [returning, setReturning] = useState(false);
  const actions = saleActionState(selected as ActionableSale | null);

  /**
   * After either one lands, the sale AND the list are both stale: its status,
   * its returned quantities and the page's totals all moved. Re-reading the
   * detail keeps the open dialog honest about what is still returnable.
   */
  const refreshAfterAction = useCallback(async () => {
    const id = selected?.id;
    void fetchSales();
    if (!id) return;
    try {
      const full = await api.get<SaleDetail>(`/sales/${id}`, {
        accessToken: tokens?.accessToken,
      });
      setSelected(full);
    } catch {
      // The action itself succeeded; a failed re-read is not worth an alarm.
      setSelected(null);
    }
  }, [selected?.id, tokens]);

  const [printing, setPrinting] = useState<string | null>(null);

  const printInvoice = useCallback(async (sale: Sale) => {
    setPrinting(sale.id);
    setError(null);
    try {
      const { blob } = await apiDownload(`/sales/${sale.id}/invoice`, {
        accessToken: tokens?.accessToken,
      });
      printBlob(blob, `${isCreditNote(sale) ? "Credit note" : "Invoice"} ${sale.saleNumber || sale.id}`);
    } catch (err: any) {
      setError(err?.message || "Failed to load the invoice for printing.");
    } finally {
      setPrinting(null);
    }
  }, [tokens]);

  const formatTime = (iso?: string) => {
    if (!iso) return "—";
    try {
      return new Date(iso).toLocaleString("en-AE", { dateStyle: "short", timeStyle: "short" });
    } catch { return iso; }
  };

  // A sale with no payment rows is a credit sale, not a cash one.
  const primaryPaymentMethod = (sale: Sale): string => {
    const methods = [
      ...new Set((sale.paymentMethods ?? sale.payments?.map((p) => p.method) ?? []).map((m) => m.toLowerCase())),
    ];
    if (methods.length === 0) return "credit";
    return methods.length > 1 ? "split" : methods[0]!;
  };

  const taxHeader = settings.tax.label;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">Sales & Tax Invoices</h1>
            <Badge variant="secondary">UAE FTA Compliant</Badge>
            {total > 0 && <Badge variant="outline">{total} Total</Badge>}
          </div>
          <p className="mt-1.5 text-sm text-muted-foreground">
            Finalized sales from POS terminals with snapshot pricing, VAT calculation, and payment splits.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {mayScan && (
            <Button asChild variant="outline" size="sm">
              <Link href="/scans/sale">
                <ScanLine className="h-3.5 w-3.5" aria-hidden />
                Scan invoice
              </Link>
            </Button>
          )}
          <ExportMenu path="/sales/export" query={filterQuery} filenameBase="sales" onError={setError} />
          <Button variant="outline" size="sm" onClick={() => { setError(null); fetchSales(); }} disabled={loading}>
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
            Refresh
          </Button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">{error}</div>
      )}

      <div className="flex flex-col gap-2 sm:flex-row">
        <TableSearch
          value={list.search}
          onChange={list.setSearch}
          label="Search sales"
          placeholder="Search by invoice number, customer, or branch..."
          className="flex-1"
        />
        <MobileSort
          options={[
            { column: "occurredAt", label: "Date", firstOrder: "desc" },
            { column: "total", label: "Total", firstOrder: "desc" },
            { column: "saleNumber", label: "Invoice #" },
          ]}
          sortBy={sortBy}
          sortOrder={sortOrder}
          onChange={list.setSort}
        />
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <DateRangeFilter
          from={from}
          to={to}
          onChange={(range) => {
            list.setFilter("from", range.from);
            list.setFilter("to", range.to);
          }}
        />
        {(branches.length > 1 || branch) && (
          <SelectField
            value={branch}
            onValueChange={(v) => list.setFilter("branch", v)}
            label="Branch"
            className="w-full sm:w-56"
            options={[{ value: "", label: "All branches" }, ...branches.map((b) => ({ value: b.id, label: b.name }))]}
          />
        )}
        <SelectField
          value={status}
          onValueChange={(v) => list.setFilter("status", v)}
          label="Status"
          className="w-full sm:w-48"
          options={[{ value: "", label: "Any status" }, ...SALE_STATUS_OPTIONS]}
        />
      </div>

      {drawerFilter && (
        <div className="flex items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 py-1 pl-3 pr-1 font-medium text-primary-text">
            Drawer {list.filters.drawer || "session"}
            <button
              type="button"
              onClick={() => {
                list.setFilter("cashSessionId", "");
                list.setFilter("drawer", "");
              }}
              aria-label="Show sales from every drawer"
              className="flex size-5 cursor-pointer items-center justify-center rounded-full hover:bg-primary/20"
            >
              <X className="size-3" />
            </button>
          </span>
          <span className="text-muted-foreground">Only sales rung up on this drawer session.</span>
        </div>
      )}

      <MobileList
        loading={initialLoading}
        empty={
          <MobileEmpty
            icon={ShoppingCart}
            title="No sales found"
            description={list.q ? `No invoices match "${list.q}".` : "Sales are created from the POS terminal."}
          />
        }
      >
        {sales.map((sale) => (
          <MobileRow
            key={sale.id}
            title={sale.saleNumber || sale.invoiceNumber || "—"}
            subtitle={`${isCreditNote(sale) ? "Credit note · " : ""}${sale.customerName || sale.customer?.name || "Walk-in Customer"}`}
            badge={
              <Badge variant={sale.status === "completed" ? "success" : sale.status === "void" ? "destructive" : "secondary"}>
                {sale.status}
              </Badge>
            }
            fields={[
              { label: "Total", value: formatMoney(sale.total, { currency }), numeric: true },
              { label: "Subtotal", value: formatMoney(sale.subtotal), numeric: true },
              { label: taxHeader, value: formatMoney(sale.taxAmount), numeric: true },
              { label: "Payment", value: <span className="capitalize">{primaryPaymentMethod(sale)}</span> },
              ...(sale.einvoice ? [{ label: "E-invoice", value: <EinvoiceStatusBadge status={sale.einvoice.status} /> }] : []),
              { label: "Date", value: formatTime(sale.occurredAt || sale.createdAt) },
              { label: "Branch", value: sale.branchName || sale.branch?.name || sale.branchCode || "—" },
            ]}
            actions={
              <>
                <Button variant="outline" size="sm" onClick={() => void openSale(sale)}>
                  <FileText className="h-3.5 w-3.5" />
                  View
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void printInvoice(sale)}
                  disabled={printing === sale.id}
                  aria-label={`Print ${isCreditNote(sale) ? "credit note" : "invoice"} ${sale.saleNumber || ""}`}
                >
                  <Printer className="h-3.5 w-3.5" />
                  {printing === sale.id ? "…" : "Print"}
                </Button>
              </>
            }
          />
        ))}
      </MobileList>

      <Card className={listCard}>
        <TableContainer className="hidden md:block">
          <Table>
            <TableHead>
              <tr>
                <SortableTh column="saleNumber" sortBy={sortBy} sortOrder={sortOrder} onSort={list.toggleSort}>Invoice #</SortableTh>
                <Th>Customer</Th>
                <Th>Branch</Th>
                <SortableTh column="occurredAt" sortBy={sortBy} sortOrder={sortOrder} onSort={list.toggleSort} firstOrder="desc">Date & Time</SortableTh>
                <Th>Payment</Th>
                <Th align="right">Subtotal</Th>
                <Th align="right">{taxHeader}</Th>
                <SortableTh column="total" sortBy={sortBy} sortOrder={sortOrder} onSort={list.toggleSort} firstOrder="desc" align="right">Total ({currency})</SortableTh>
                <Th align="center">Status</Th>
                <Th align="right"><span className="sr-only">Actions</span></Th>
              </tr>
            </TableHead>
            <TableBody
              columns={10}
              loading={initialLoading}
              empty={
                <TableEmpty
                  columns={10}
                  icon={ShoppingCart}
                  title="No sales found"
                  description={list.q ? `No invoices match "${list.q}".` : "Sales are created from the POS terminal."}
                />
              }
            >
              {sales.map((sale) => {
                const method = primaryPaymentMethod(sale);
                return (
                  <tr
                    key={sale.id}
                    onClick={() => void openSale(sale)}
                    /**
                     * The whole row opens the invoice for a mouse; the
                     * invoice number is the real button, for a keyboard
                     * and a screen reader. A `tr` with role="button" can't
                     * also hold the Print button — a control inside a
                     * control is announced as one blob.
                     */
                    className={cn(
                      "cursor-pointer hover:bg-secondary/30 transition-colors focus-within:bg-secondary/30",
                      loading && "opacity-60",
                    )}
                  >
                    <td className="px-4 py-3.5 font-mono font-medium text-foreground whitespace-nowrap">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void openSale(sale);
                        }}
                        aria-label={`Open invoice ${sale.saleNumber || sale.invoiceNumber || ""}`}
                        className="cursor-pointer rounded-md underline decoration-dotted underline-offset-2 hover:decoration-solid focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                      >
                        {sale.saleNumber || sale.invoiceNumber || "—"}
                      </button>
                      {(isCreditNote(sale) || sale.einvoice) && (
                        <span className="mt-1 flex flex-wrap items-center gap-1 font-sans">
                          {isCreditNote(sale) && <Badge variant="warning">Credit note</Badge>}
                          {sale.einvoice && <EinvoiceStatusBadge status={sale.einvoice.status} className="text-[10px]" />}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3.5 font-medium text-foreground max-w-45 truncate" title={sale.customerName || sale.customer?.name || undefined}>
                      {sale.customerName || sale.customer?.name || "Walk-in Customer"}
                    </td>
                    <td className="px-4 py-3.5">
                      <Badge variant="secondary" className="font-mono">
                        {sale.branchCode || sale.branch?.code || sale.branchName || "HQ"}
                      </Badge>
                    </td>
                    <td className="px-4 py-3.5 text-muted-foreground whitespace-nowrap tabular-nums">
                      {formatTime(sale.occurredAt || sale.createdAt)}
                    </td>
                    <td className="px-4 py-3.5">
                      <span className="inline-flex items-center gap-1.5 font-medium text-foreground capitalize">
                        {PAYMENT_ICONS[method] ?? <CreditCard className="h-3.5 w-3.5 text-muted-foreground" />}
                        {method}
                      </span>
                    </td>
                    <td className={cn("px-4 py-3.5 text-muted-foreground", numericCell)}>
                      {formatMoney(sale.subtotal)}
                    </td>
                    <td className={cn("px-4 py-3.5 text-muted-foreground", numericCell)}>
                      {formatMoney(sale.taxAmount)}
                    </td>
                    <td className={cn("px-4 py-3.5 font-bold text-foreground", numericCell)}>
                      {formatMoney(sale.total)}
                    </td>
                    <td className="px-4 py-3.5 text-center">
                      <Badge variant={sale.status === "completed" ? "success" : sale.status === "void" ? "destructive" : "secondary"}>
                        {sale.status}
                      </Badge>
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      <Button
                        variant="outline"
                        size="sm"
                        // Stops the row's own click firing underneath, which
                        // would open the dialog on every print.
                        onClick={(e) => {
                          e.stopPropagation();
                          void printInvoice(sale);
                        }}
                        disabled={printing === sale.id}
                        aria-label={`Print ${isCreditNote(sale) ? "credit note" : "invoice"} ${sale.saleNumber || ""}`}
                      >
                        <Printer className="h-3.5 w-3.5" />
                        {printing === sale.id ? "…" : "Print"}
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
        <TablePagination page={page} pageSize={LIMIT} total={total} onPageChange={list.setPage} noun="invoices" />
      </Card>

      <Dialog open={selected !== null} onOpenChange={(open) => !open && setSelected(null)}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-raised text-foreground shadow-raised">
                <FileText className="h-4 w-4" />
              </div>
              <div>
                <DialogTitle className="font-mono">
                  {selected?.saleNumber || selected?.invoiceNumber || (isCreditNote(selected) ? "Credit note" : "Invoice")}
                </DialogTitle>
                <DialogDescription>
                  {isCreditNote(selected) ? "Tax credit note · " : ""}
                  {formatTime(selected?.occurredAt || selected?.createdAt)}
                  {selected?.branchName ? ` · ${selected.branchName}` : ""}
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          {selected?.voidedAt && (
            <div className="flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>This sale was voided. The invoice is kept, and downloads stamped as voided.</span>
            </div>
          )}

          {isCreditNote(selected) && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-warning">
              <p className="font-semibold">
                Credit note{selected?.originalSaleNumber ? <> against <span className="font-mono">{selected.originalSaleNumber}</span></> : null}
              </p>
              {(selected?.creditReason || selected?.creditReasonNote) && (
                <p className="mt-0.5">
                  {selected?.creditReason ? (CREDIT_NOTE_REASON_LABELS[selected.creditReason] ?? selected.creditReason) : ""}
                  {selected?.creditReason && selected?.creditReasonNote ? " — " : ""}
                  {selected?.creditReasonNote ?? ""}
                </p>
              )}
            </div>
          )}

          {selected?.einvoice && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border p-3 text-xs">
              <span className="font-semibold uppercase tracking-wider text-[11px] text-muted-foreground">E-invoice</span>
              <EinvoiceStatusBadge status={selected.einvoice.status} />
              <Link href={`/einvoicing?doc=${selected.einvoice.id}`} className="ml-auto text-primary-text underline-offset-2 underline underline-offset-2 decoration-primary-text/40 hover:decoration-primary-text">
                View in e-invoice register
              </Link>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-border p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Customer</p>
              <p className="mt-1 text-sm font-medium text-foreground">
                {selected?.customerName || selected?.customer?.name || "Walk-in Customer"}
              </p>
            </div>
            <div className="rounded-xl border border-border p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Tender</p>
              <div className="mt-1 space-y-0.5">
                {(selected?.payments ?? []).length === 0 ? (
                  <p className="text-sm text-muted-foreground">—</p>
                ) : (
                  selected?.payments?.map((p, i) => (
                    <p key={i} className="text-sm text-foreground capitalize">
                      {p.method.replace("_", " ")}{" "}
                      <span className="font-mono text-muted-foreground">
                        {formatMoney(p.amount, { currency })}
                      </span>
                    </p>
                  ))
                )}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-border overflow-hidden">
            {detailLoading && !selected?.items ? (
              <p className="px-4 py-6 text-center text-xs text-muted-foreground">Loading lines…</p>
            ) : (selected?.items ?? []).length === 0 ? (
              <p className="px-4 py-6 text-center text-xs text-muted-foreground">
                No line detail available for this invoice.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-secondary/50 text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 font-medium">Item</th>
                      <th className="px-3 py-2 text-right font-medium">Qty</th>
                      <th className="px-3 py-2 text-right font-medium">Unit</th>
                      <th className="px-3 py-2 text-right font-medium">Tax %</th>
                      <th className="px-3 py-2 text-right font-medium">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {selected?.items?.map((item) => (
                      <tr key={item.id}>
                        <td className="px-3 py-2">
                          <div className="font-medium text-foreground">
                            {item.productName}
                            {item.variantName && item.variantName !== "Default"
                              ? ` — ${item.variantName}`
                              : ""}
                          </div>
                          <div className="font-mono text-[10px] text-muted-foreground">{item.productSku}</div>
                        </td>
                        <td className="px-3 py-2 text-right font-mono">{item.quantity}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{formatMoney(item.unitPrice)}</td>
                        <td className="px-3 py-2 text-right font-mono text-muted-foreground">
                          {Number(item.taxPercent)}%
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-semibold">
                          {formatMoney(item.total)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="ml-auto w-full max-w-xs space-y-1 text-xs">
            <Row label="Subtotal" value={selected?.subtotal} currency={currency} />
            {Number(selected?.discountAmount ?? "0") > 0 && (
              <Row label="Discount" value={`-${selected?.discountAmount}`} currency={currency} />
            )}
            <Row label={settings.tax.label} value={selected?.taxAmount} currency={currency} />
            <div className="flex justify-between border-t border-border pt-1.5 text-sm font-bold text-foreground">
              <span>Total</span>
              <span className="font-mono">
                {formatMoney(selected?.total ?? "0", { currency })}
              </span>
            </div>
            {Number(selected?.dueAmount ?? "0") > 0 && (
              <div className="flex justify-between text-warning font-medium">
                <span>Balance due</span>
                <span className="font-mono">
                  {formatMoney(selected!.dueAmount!, { currency })}
                </span>
              </div>
            )}
          </div>

          {/* Why an action is unavailable, rather than a button that 403s.
              Only shown when the operator holds the permission — someone who
              cannot void has no use for the reason this particular sale
              could not be voided. */}
          {((mayVoid && actions.voidBlockedReason) ||
            (mayReturn && actions.returnBlockedReason)) && (
            <p className="flex items-start gap-1.5 rounded-lg border border-border bg-secondary/40 p-2 text-[11px] text-muted-foreground">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                {(mayVoid && actions.voidBlockedReason) ||
                  (mayReturn && actions.returnBlockedReason)}
              </span>
            </p>
          )}

          <DialogFooter className="gap-2 sm:justify-between">
            <div className="flex flex-wrap gap-2">
              {mayReturn && actions.canReturn && (
                <Button variant="outline" onClick={() => setReturning(true)}>
                  <Undo2 className="h-4 w-4" />
                  Issue credit note
                </Button>
              )}
              {mayVoid && actions.voidBlockedBySentInvoice && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    {/* A disabled button swallows hover; the span is what the tooltip hangs on. */}
                    <span tabIndex={0} className="inline-flex" aria-label={SENT_INVOICE_HINT}>
                      <Button variant="outline" disabled className="pointer-events-none">
                        <Ban className="h-4 w-4" />
                        Void sale
                      </Button>
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>{SENT_INVOICE_HINT}</TooltipContent>
                </Tooltip>
              )}
              {mayVoid && actions.canVoid && (
                <Button
                  variant="outline"
                  onClick={() => setVoiding(true)}
                  className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
                >
                  <Ban className="h-4 w-4" />
                  Void sale
                </Button>
              )}
            </div>

            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setSelected(null)}>Close</Button>
              <Button
                onClick={() => selected && void printInvoice(selected)}
                disabled={!selected || printing === selected?.id}
                className="gap-2"
              >
                <Printer className="h-4 w-4" />
                {printing === selected?.id ? "Opening print…" : isCreditNote(selected) ? "Print Credit Note" : "Print Tax Invoice"}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <VoidSaleDialog
        sale={selected as ActionableSale | null}
        open={voiding}
        onClose={() => setVoiding(false)}
        onDone={() => void refreshAfterAction()}
        onRefused={() => void refreshAfterAction()}
        accessToken={tokens?.accessToken}
      />

      <ReturnSaleDialog
        sale={selected as ActionableSale | null}
        open={returning}
        onClose={() => setReturning(false)}
        onDone={() => void refreshAfterAction()}
        accessToken={tokens?.accessToken}
      />
    </div>
  );
}

/** One right-aligned totals line. A dash rather than "NaN" when absent. */
function Row({ label, value, currency }: { label: string; value?: string; currency: string }) {
  return (
    <div className="flex justify-between text-muted-foreground">
      <span>{label}</span>
      <span className="font-mono tabular-nums">
        {formatMoney(value, { currency })}
      </span>
    </div>
  );
}
