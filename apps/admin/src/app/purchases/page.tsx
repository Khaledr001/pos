"use client";

import React, { useEffect, useState, useCallback } from "react";
import {
  Package,
  Plus,
  RefreshCw,
  X,
  AlertCircle,
  CheckCircle2,
  Search,
  Trash2,
  Send,
  Ban,
  PackageCheck,
  ScanLine,
} from "lucide-react";
import Link from "next/link";
import { usePermission } from "@/lib/require-auth";
import { useAuth } from "@/lib/auth-context";
import { api } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { formatMoney } from "@/lib/format";
import { useTenantSettings } from "@/lib/tenant-settings";
import { readListResult, useListData, useListQuery } from "@/lib/use-list-query";
import { DateRangeFilter } from "../_components/date-range-filter";
import { ExportMenu } from "../_components/export-menu";
import {
  SortableTh, Table, TableBody, TableContainer, TableEmpty, TableHead,
  TablePagination, TableSearch, Th, numericCell,
} from "@/components/ui/data-table";
import { MobileEmpty, MobileList, MobileRow, MobileSort, listCard } from "@/components/ui/mobile-list";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { SelectField, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DatePicker } from "@/components/ui/date-picker";

interface Branch { id: string; name: string; code: string; }
interface Supplier { id: string; name: string; company?: string | null; }
interface VariantResult { id: string; sku: string; productName: string; variantName: string | null; }

/** A packaging a variant can be bought in — "Box" holding 1000 pieces. */
interface Packaging {
  id: string;
  unitId: string;
  unitName: string;
  unitAbbr: string;
  conversionFactor: string;
  isPurchasable: boolean;
}

type POStatus = "draft" | "sent" | "partial" | "received" | "cancelled";

interface PurchaseOrder {
  id: string;
  poNumber: string;
  status: POStatus;
  supplierName: string;
  total: string;
  expectedDate: string | null;
  createdAt: string;
}

interface POLine {
  id: string;
  variantId: string;
  productName: string;
  productSku: string;
  /** In the ORDERED unit. Two boxes is "2". */
  quantity: string;
  /** In BASE units — see the schema comment. Do not subtract from `quantity`. */
  receivedQuantity: string;
  unitId: string | null;
  unitConversionFactor: string;
  unitAbbr: string | null;
  /** Outstanding, expressed in the ordered unit. Computed by the API. */
  remaining: string;
  /** The same, in base units. */
  remainingBase: string;
  unitPrice: string;
}

interface PODetail {
  id: string;
  poNumber: string;
  status: POStatus;
  branchId: string;
  supplierId: string;
  total: string;
  shippingAmount: string;
  items: POLine[];
}

const STATUS_TONE: Record<POStatus, "secondary" | "warning" | "outline" | "success" | "destructive"> = {
  draft: "secondary",
  sent: "warning",
  partial: "outline",
  received: "success",
  cancelled: "destructive",
};

function money(value: string | null | undefined): string {
  return formatMoney(value ?? "0");
}

export default function PurchasesPage() {
  const { tokens } = useAuth();
  const mayReceive = usePermission("purchase:receive");

  const currency = useTenantSettings().currency.base;
  const [branches, setBranches] = useState<Branch[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);

  const PAGE_SIZE = 50;
  const list = useListQuery({ sortBy: "createdAt", sortOrder: "desc", filters: { status: "", from: "", to: "" } });
  const { q, page, sortBy, sortOrder } = list;
  const statusFilter = list.filters.status;
  const { from, to } = list.filters;

  /** What the list shows, minus paging — the export downloads exactly this. */
  const filterQuery = {
    q: q.trim() || undefined,
    status: statusFilter || undefined,
    from: from || undefined,
    to: to || undefined,
    sortBy,
    sortOrder,
  };
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [creating, setCreating] = useState(false);
  const [receivingId, setReceivingId] = useState<string | null>(null);

  const loadOrders = useCallback(
    async (signal: AbortSignal) =>
      readListResult<PurchaseOrder>(
        await api.get<unknown>("/purchases", {
          accessToken: tokens?.accessToken,
          signal,
          query: { ...filterQuery, page, pageSize: PAGE_SIZE },
        }),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tokens?.accessToken, q, statusFilter, page, sortBy, sortOrder, from, to],
  );
  const {
    items: orders, total, loading, initialLoading, error: loadError, reload: fetchOrders,
  } = useListData(loadOrders, list.ready);

  useEffect(() => {
    if (!tokens?.accessToken) return;
    Promise.allSettled([
      api.get<Branch[]>("/branches", { accessToken: tokens.accessToken }),
      // The API's default page is 25; the order form's supplier picker needs them all.
      api.get<{ items: Supplier[] }>("/suppliers", { accessToken: tokens.accessToken, query: { pageSize: 200, sortBy: "name", sortOrder: "asc" } }),
    ]).then(([branchRes, supplierRes]) => {
      if (branchRes.status === "fulfilled") setBranches((branchRes.value as any)?.items ?? branchRes.value ?? []);
      if (supplierRes.status === "fulfilled") setSuppliers((supplierRes.value as any)?.items ?? []);
    });
  }, [tokens]);

  const runAction = async (order: PurchaseOrder, action: "send" | "cancel") => {
    setBusyId(order.id);
    setActionError(null);
    try {
      await api.post(`/purchases/${order.id}/${action}`, undefined, { accessToken: tokens?.accessToken });
      setActionSuccess(`Order ${order.poNumber} ${action === "send" ? "sent" : "cancelled"}.`);
      fetchOrders();
    } catch (err: any) {
      setActionError(err?.message || `Failed to ${action} the order.`);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">Purchase Orders</h1>
            {total > 0 && <Badge variant="secondary">{total} orders</Badge>}
          </div>
          <p className="mt-1.5 text-sm text-muted-foreground">
            Order from a supplier, receive the delivery, see what it actually cost landed.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <Select value={statusFilter || "all"} onValueChange={(val) => list.setFilter("status", val === "all" ? "" : val)}>
            <SelectTrigger className="w-37.5 h-9 text-xs" aria-label="Filter by status">
              <SelectValue placeholder="All statuses" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              {(["draft", "sent", "partial", "received", "cancelled"] as const).map((s) => (
                <SelectItem key={s} value={s}>
                  {s.charAt(0).toUpperCase() + s.slice(1)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <ExportMenu path="/purchases/export" query={filterQuery} filenameBase="purchase-orders" onError={setActionError} />
          <Button variant="outline" size="sm" onClick={fetchOrders} disabled={loading}>
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
            Refresh
          </Button>
          {mayReceive && (
            <Button asChild variant="outline" size="sm">
              <Link href="/scans/purchase">
                <ScanLine className="h-3.5 w-3.5" aria-hidden />
                Scan invoice
              </Link>
            </Button>
          )}
          <Button size="sm" onClick={() => { setActionError(null); setCreating(true); }}>
            <Plus className="h-4 w-4" />
            New Order
          </Button>
        </div>
      </div>

      {actionSuccess && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-success">
          <div className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4" /><span>{actionSuccess}</span></div>
          <button onClick={() => setActionSuccess(null)} className="cursor-pointer" aria-label="Dismiss"><X className="h-3.5 w-3.5" /></button>
        </div>
      )}
      {actionError && (
        <div className="flex items-center justify-between rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
          <div className="flex items-center gap-2"><AlertCircle className="h-4 w-4" /><span>{actionError}</span></div>
          <button onClick={() => setActionError(null)} className="cursor-pointer" aria-label="Dismiss"><X className="h-3.5 w-3.5" /></button>
        </div>
      )}
      {loadError && (
        <div className="flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
          <AlertCircle className="h-4 w-4" /><span>{loadError}</span>
        </div>
      )}

      <div className="flex flex-col gap-2 sm:flex-row">
        <TableSearch
          value={list.search}
          onChange={list.setSearch}
          label="Search purchase orders"
          placeholder="Search by PO number or supplier..."
          className="flex-1"
        />
        <MobileSort
          options={[
            { column: "createdAt", label: "Created", firstOrder: "desc" },
            { column: "expectedDate", label: "Expected" },
            { column: "total", label: "Total", firstOrder: "desc" },
            { column: "poNumber", label: "PO #" },
          ]}
          sortBy={sortBy}
          sortOrder={sortOrder}
          onChange={list.setSort}
        />
      </div>

      <DateRangeFilter
        from={from}
        to={to}
        onChange={(range) => {
          list.setFilter("from", range.from);
          list.setFilter("to", range.to);
        }}
      />

      <MobileList
        loading={initialLoading}
        empty={
          <MobileEmpty
            icon={Package}
            title="No purchase orders found"
            description={q || statusFilter ? "No purchase orders match your search or filter." : "Order stock from a supplier to get started."}
          />
        }
      >
        {orders.map((o) => {
          const mayReceive = o.status === "draft" || o.status === "sent" || o.status === "partial";
          const mayCancel = o.status === "draft" || o.status === "sent";
          return (
            <MobileRow
              key={o.id}
              title={<span className="font-mono">{o.poNumber}</span>}
              subtitle={o.supplierName}
              badge={<Badge variant={STATUS_TONE[o.status]} className="capitalize">{o.status}</Badge>}
              fields={[
                { label: "Supplier", value: o.supplierName },
                { label: "Total", value: formatMoney(o.total ?? "0", { currency }), numeric: true },
                { label: "Created", value: new Date(o.createdAt).toLocaleDateString(undefined, { dateStyle: "medium" }) },
                {
                  label: "Expected",
                  value: o.expectedDate ? new Date(o.expectedDate).toLocaleDateString(undefined, { dateStyle: "medium" }) : "—",
                },
              ]}
              actions={
                o.status === "draft" || mayReceive || mayCancel ? (
                  <>
                    {o.status === "draft" && (
                      <Button size="sm" variant="outline" disabled={busyId === o.id} onClick={() => runAction(o, "send")}>
                        <Send className="h-3.5 w-3.5" /> Send
                      </Button>
                    )}
                    {mayReceive && (
                      <Button size="sm" variant="outline" disabled={busyId === o.id} onClick={() => setReceivingId(o.id)}>
                        <PackageCheck className="h-3.5 w-3.5" /> Receive
                      </Button>
                    )}
                    {mayCancel && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyId === o.id}
                        onClick={() => runAction(o, "cancel")}
                        className="text-destructive hover:text-destructive"
                      >
                        <Ban className="h-3.5 w-3.5" /> Cancel
                      </Button>
                    )}
                  </>
                ) : undefined
              }
            />
          );
        })}
      </MobileList>

      <Card className={listCard}>
        <TableContainer className="hidden md:block">
          <Table>
            <TableHead>
              <tr>
                <SortableTh column="poNumber" sortBy={sortBy} sortOrder={sortOrder} onSort={list.toggleSort}>PO #</SortableTh>
                <Th>Supplier</Th>
                <SortableTh column="createdAt" sortBy={sortBy} sortOrder={sortOrder} onSort={list.toggleSort} firstOrder="desc">Created</SortableTh>
                <SortableTh column="expectedDate" sortBy={sortBy} sortOrder={sortOrder} onSort={list.toggleSort}>Expected</SortableTh>
                <SortableTh column="total" sortBy={sortBy} sortOrder={sortOrder} onSort={list.toggleSort} firstOrder="desc" align="right">Total ({currency})</SortableTh>
                <Th align="center">Status</Th>
                <Th align="right"><span className="sr-only">Actions</span></Th>
              </tr>
            </TableHead>
            <TableBody
              columns={7}
              loading={initialLoading}
              empty={
                <TableEmpty
                  columns={7}
                  icon={Package}
                  title="No purchase orders found"
                  description={q || statusFilter ? "No purchase orders match your search or filter." : "Order stock from a supplier to get started."}
                />
              }
            >
              {orders.map((o) => (
                <tr key={o.id} className={cn("hover:bg-secondary/30 transition-colors", loading && "opacity-60")}>
                  <td className="px-4 py-3.5 font-mono font-medium text-foreground whitespace-nowrap">{o.poNumber}</td>
                  <td className="px-4 py-3.5 text-foreground">{o.supplierName}</td>
                  <td className="px-4 py-3.5 text-muted-foreground whitespace-nowrap tabular-nums">
                    {new Date(o.createdAt).toLocaleDateString(undefined, { dateStyle: "medium" })}
                  </td>
                  <td className="px-4 py-3.5 text-muted-foreground whitespace-nowrap tabular-nums">
                    {o.expectedDate ? new Date(o.expectedDate).toLocaleDateString(undefined, { dateStyle: "medium" }) : "—"}
                  </td>
                  <td className={cn("px-4 py-3.5 font-semibold", numericCell)}>{money(o.total)}</td>
                  <td className="px-4 py-3.5 text-center">
                    <Badge variant={STATUS_TONE[o.status]} className="capitalize">{o.status}</Badge>
                  </td>
                  <td className="px-4 py-3.5 text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      {o.status === "draft" && (
                        <Button size="sm" variant="outline" disabled={busyId === o.id} onClick={() => runAction(o, "send")}>
                          <Send className="h-3 w-3" /> Send
                        </Button>
                      )}
                      {(o.status === "draft" || o.status === "sent" || o.status === "partial") && (
                        <Button size="sm" variant="outline" disabled={busyId === o.id} onClick={() => setReceivingId(o.id)}>
                          <PackageCheck className="h-3 w-3" /> Receive
                        </Button>
                      )}
                      {(o.status === "draft" || o.status === "sent") && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busyId === o.id}
                          onClick={() => runAction(o, "cancel")}
                          aria-label={`Cancel ${o.poNumber}`}
                          className="text-muted-foreground hover:text-destructive"
                        >
                          <Ban className="h-3 w-3" />
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
        <TablePagination page={page} pageSize={PAGE_SIZE} total={total} onPageChange={list.setPage} noun="orders" />
      </Card>

      <CreateOrderDialog
        open={creating}
        branches={branches}
        suppliers={suppliers}
        onClose={() => setCreating(false)}
        onCreated={(message) => {
          setCreating(false);
          setActionSuccess(message);
          fetchOrders();
        }}
      />

      <ReceiveDialog
        orderId={receivingId}
        onClose={() => setReceivingId(null)}
        onReceived={(message) => {
          setReceivingId(null);
          setActionSuccess(message);
          fetchOrders();
        }}
      />
    </div>
  );
}

function CreateOrderDialog({
  open,
  branches,
  suppliers,
  onClose,
  onCreated,
}: {
  open: boolean;
  branches: Branch[];
  suppliers: Supplier[];
  onClose: () => void;
  onCreated: (message: string) => void;
}) {
  const { tokens } = useAuth();
  const [branchId, setBranchId] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [shippingAmount, setShippingAmount] = useState("0");
  const [expectedDate, setExpectedDate] = useState("");
  const [notes, setNotes] = useState("");
  const [items, setItems] = useState<
    Array<{
      key: string;
      variantId: string;
      sku: string;
      productName: string;
      quantity: string;
      unitPrice: string;
      /** "" = the product's base unit. */
      unitId: string;
      packagings: Packaging[];
    }>
  >([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [results, setResults] = useState<VariantResult[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setBranchId(branches[0]?.id ?? "");
    setSupplierId(suppliers[0]?.id ?? "");
    setShippingAmount("0");
    setExpectedDate("");
    setNotes("");
    setItems([]);
    setSearchQuery("");
    setResults([]);
    setError(null);
  }, [open, branches, suppliers]);

  useEffect(() => {
    if (!searchQuery.trim() || !tokens?.accessToken) {
      setResults([]);
      return;
    }
    const handle = setTimeout(() => {
      api
        .get<VariantResult[]>("/products/search", { accessToken: tokens.accessToken, query: { q: searchQuery, limit: 8 } })
        .then(setResults)
        .catch(() => setResults([]));
    }, 250);
    return () => clearTimeout(handle);
  }, [searchQuery, tokens]);

  /**
   * Deliberately NOT deduped by variant: ordering ten boxes and five loose
   * pieces of the same screw is one order with two lines, and refusing the
   * second made that unexpressable.
   */
  const addItem = async (variant: VariantResult) => {
    const key = `${variant.id}:${Date.now()}`;
    setItems((prev) => [
      ...prev,
      {
        key,
        variantId: variant.id,
        sku: variant.sku,
        productName: variant.productName,
        quantity: "1",
        unitPrice: "0",
        unitId: "",
        packagings: [],
      },
    ]);
    setSearchQuery("");
    setResults([]);

    try {
      const packagings = await api.get<Packaging[]>(
        `/products/variants/${variant.id}/units`,
        { accessToken: tokens?.accessToken },
      );
      setItems((prev) =>
        prev.map((i) =>
          i.key === key ? { ...i, packagings: packagings.filter((p) => p.isPurchasable) } : i,
        ),
      );
    } catch {
      // A variant with no packagings is the common case, and a failed lookup
      // should not block ordering it in its base unit.
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supplierId) { setError("Choose a supplier."); return; }
    if (items.length === 0) { setError("Add at least one item."); return; }
    setSubmitting(true);
    setError(null);
    try {
      await api.post(
        "/purchases",
        {
          branchId: branchId || undefined,
          supplierId,
          lines: items.map((i) => ({
            variantId: i.variantId,
            quantity: Number(i.quantity),
            unitPrice: i.unitPrice.trim() || "0",
            // Omitted = the product's base unit, matching the API contract.
            ...(i.unitId ? { unitId: i.unitId } : {}),
          })),
          shippingAmount: shippingAmount.trim() || "0",
          expectedDate: expectedDate || undefined,
          notes: notes || undefined,
        },
        { accessToken: tokens?.accessToken },
      );
      onCreated("Purchase order created.");
    } catch (err: any) {
      setError(err?.message || "Failed to create the purchase order.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-raised text-foreground shadow-raised">
              <Package className="h-4 w-4" />
            </div>
            <div>
              <DialogTitle>New Purchase Order</DialogTitle>
              <DialogDescription>Created as a draft — send it once you&apos;re ready.</DialogDescription>
            </div>
          </div>
        </DialogHeader>

        {error && (
          <div className="flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
            <AlertCircle className="h-4 w-4 shrink-0" /><span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="purchases-supplier" className="block text-xs font-medium text-foreground mb-1.5">Supplier *</label>
              <Select value={supplierId} onValueChange={setSupplierId}>
                <SelectTrigger id="purchases-supplier" className="h-9 text-xs">
                  <SelectValue placeholder="— Select Supplier —" />
                </SelectTrigger>
                <SelectContent>
                  {suppliers.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <label htmlFor="purchases-receiving-branch" className="block text-xs font-medium text-foreground mb-1.5">Receiving Branch</label>
              <Select value={branchId} onValueChange={setBranchId}>
                <SelectTrigger id="purchases-receiving-branch" className="h-9 text-xs">
                  <SelectValue placeholder="— Select Branch —" />
                </SelectTrigger>
                <SelectContent>
                  {branches.map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.name} ({b.code})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <label htmlFor="purchases-expected-date" className="block text-xs font-medium text-foreground mb-1.5">Expected Date</label>
              <DatePicker id="purchases-expected-date" value={expectedDate} onChange={setExpectedDate} placeholder="Not set" />
            </div>
            <div>
              <label htmlFor="purchases-shipping-freight" className="block text-xs font-medium text-foreground mb-1.5">Shipping / Freight</label>
              <Input id="purchases-shipping-freight" type="number" min="0" step="0.01" value={shippingAmount} onChange={(e) => setShippingAmount(e.target.value)} className="font-mono" />
            </div>
          </div>

          <div className="relative">
            <label htmlFor="purchases-add-items" className="block text-xs font-medium text-foreground mb-1.5">Add items</label>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input id="purchases-add-items" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder="Search by name or SKU..." className="pl-9" />
            </div>
            {results.length > 0 && (
              <div className="absolute z-10 mt-1 w-full rounded-lg border border-border bg-popover shadow-lg max-h-48 overflow-y-auto">
                {results.map((r) => (
                  <button key={r.id} type="button" onClick={() => addItem(r)} className="flex w-full items-center justify-between px-3 py-2 text-left text-xs hover:bg-secondary/50 cursor-pointer">
                    <span className="font-medium text-foreground truncate">{r.productName}</span>
                    <span className="font-mono text-muted-foreground ml-2 shrink-0">{r.sku}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {items.length > 0 && (
            <div className="rounded-xl border border-border divide-y divide-border">
              {items.map((item, idx) => {
                const pack = item.packagings.find((p) => p.unitId === item.unitId);
                return (
                  <div key={item.key} className="flex items-center gap-2 px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-foreground truncate">{item.productName}</p>
                      <p className="text-[10px] font-mono text-muted-foreground">
                        {item.sku}
                        {/* What the order actually puts on the shelf, so nobody
                            has to multiply 2 x 1000 in their head. */}
                        {pack && Number(item.quantity) > 0 && (
                          <span className="ml-1.5 text-muted-foreground/80">
                            = {(Number(item.quantity) * Number(pack.conversionFactor)).toLocaleString()} base units
                          </span>
                        )}
                      </p>
                    </div>
                    <Input
                      type="number" min="0.0001" step="0.0001" value={item.quantity}
                      onChange={(e) => { const v = e.target.value; setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, quantity: v } : it))); }}
                      className="w-20 font-mono" placeholder="Qty"
                      aria-label={`Quantity for ${item.productName}`}
                    />
                    <SelectField
                      size="sm"
                      value={item.unitId}
                      onValueChange={(v) => setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, unitId: v } : it)))}
                      disabled={item.packagings.length === 0}
                      label={`Unit for ${item.productName}`}
                      className="w-24 shrink-0"
                      options={[
                        { value: "", label: "Base unit" },
                        ...item.packagings.map((p) => ({
                          value: p.unitId,
                          label: `${p.unitAbbr} ×${Number(p.conversionFactor).toLocaleString()}`,
                        })),
                      ]}
                    />
                    <Input
                      type="number" min="0" step="0.01" value={item.unitPrice}
                      onChange={(e) => { const v = e.target.value; setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, unitPrice: v } : it))); }}
                      className="w-24 font-mono"
                      placeholder={pack ? `Per ${pack.unitAbbr}` : "Cost"}
                      aria-label={`Cost per ${pack ? pack.unitAbbr : "unit"} for ${item.productName}`}
                    />
                    <button type="button" onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))} className="text-muted-foreground hover:text-destructive cursor-pointer" aria-label={`Remove ${item.productName}`}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          <div>
            <label htmlFor="purchases-notes" className="block text-xs font-medium text-foreground mb-1.5">Notes</label>
            <Input id="purchases-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={submitting}>{submitting ? "Creating..." : "Create Order"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface ReceiptResult {
  grnNumber: string;
  items: Array<{
    productName: string;
    sku: string;
    /** In the received unit. */
    quantity: string;
    unitAbbr: string | null;
    unitConversionFactor: string;
    /** Per BASE unit — per piece, not per box. */
    landedUnitCost: string;
  }>;
}

function ReceiveDialog({
  orderId,
  onClose,
  onReceived,
}: {
  orderId: string | null;
  onClose: () => void;
  onReceived: (message: string) => void;
}) {
  const { tokens } = useAuth();
  const currency = useTenantSettings().currency.base;
  const [order, setOrder] = useState<PODetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [lines, setLines] = useState<
    Array<{
      purchaseOrderItemId: string;
      variantId: string;
      productName: string;
      sku: string;
      /** Outstanding, in the ORDERED unit — what the input is measured in. */
      remaining: string;
      quantity: string;
      /** Always BASE units, whatever unit the line is received in. */
      damagedQuantity: string;
      unitAbbr: string | null;
      conversionFactor: string;
    }>
  >([]);
  const [shippingAmount, setShippingAmount] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<ReceiptResult | null>(null);

  useEffect(() => {
    if (!orderId) {
      setOrder(null);
      return;
    }
    setLoading(true);
    setError(null);
    setReceipt(null);
    api
      .get<PODetail>(`/purchases/${orderId}`, { accessToken: tokens?.accessToken })
      .then((data) => {
        setOrder(data);
        setLines(
          data.items
            .filter((item) => Number(item.remaining) > 0)
            .map((item) => ({
              purchaseOrderItemId: item.id,
              variantId: item.variantId,
              productName: item.productName,
              sku: item.productSku,
              // Straight from the API: `receivedQuantity` is in base units
              // while `quantity` is in the ordered unit, so subtracting one
              // from the other here would be wrong by the pack size.
              remaining: item.remaining,
              quantity: item.remaining,
              damagedQuantity: "0",
              unitAbbr: item.unitAbbr,
              conversionFactor: item.unitConversionFactor,
            })),
        );
        setShippingAmount("");
        setInvoiceNumber("");
      })
      .catch((err) => setError(err?.message || "Failed to load the order."))
      .finally(() => setLoading(false));
  }, [orderId, tokens]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!order) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await api.post<ReceiptResult>(
        "/purchases/receive",
        {
          purchaseOrderId: order.id,
          branchId: order.branchId,
          lines: lines
            .filter((l) => Number(l.quantity) > 0)
            .map((l) => ({
              purchaseOrderItemId: l.purchaseOrderItemId,
              variantId: l.variantId,
              quantity: Number(l.quantity),
              damagedQuantity: Number(l.damagedQuantity) || 0,
            })),
          ...(shippingAmount.trim() ? { shippingAmount: shippingAmount.trim() } : {}),
          ...(invoiceNumber ? { supplierInvoiceNumber: invoiceNumber } : {}),
        },
        { accessToken: tokens?.accessToken },
      );
      // Shown before closing, not passed straight to onReceived — landed
      // cost per line is the whole reason this receipt exists to be seen.
      setReceipt(result);
    } catch (err: any) {
      setError(err?.message || "Failed to record the delivery.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={orderId !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-raised text-foreground shadow-raised">
              <PackageCheck className="h-4 w-4" />
            </div>
            <div>
              <DialogTitle>Receive Delivery{order ? ` — ${order.poNumber}` : ""}</DialogTitle>
              <DialogDescription>Moves stock and spreads freight across lines by value.</DialogDescription>
            </div>
          </div>
        </DialogHeader>

        {error && (
          <div className="flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
            <AlertCircle className="h-4 w-4 shrink-0" /><span>{error}</span>
          </div>
        )}

        {receipt ? (
          <div className="space-y-4">
            <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-success">
              <CheckCircle2 className="h-4 w-4" /><span>Receipt {receipt.grnNumber} recorded. Stock and cost updated.</span>
            </div>
            <div className="rounded-xl border border-border divide-y divide-border">
              {receipt.items.map((item) => (
                <div key={`${item.sku}-${item.quantity}`} className="flex items-center justify-between px-3 py-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-medium text-foreground truncate">{item.productName}</p>
                    <p className="text-[10px] font-mono text-muted-foreground">
                      {item.sku} · {item.quantity} {item.unitAbbr ?? ""} received
                      {Number(item.unitConversionFactor) !== 1 && (
                        <span className="ml-1.5 text-muted-foreground/80">
                          ({(Number(item.quantity) * Number(item.unitConversionFactor)).toLocaleString()} base units)
                        </span>
                      )}
                    </p>
                  </div>
                  <div className="text-right">
                    {/* Per BASE unit — per piece, not per box. Saying so
                        matters most on exactly the lines where they differ. */}
                    <p className="text-[10px] text-muted-foreground">Landed cost per base unit</p>
                    <p className="font-mono font-semibold text-foreground">{currency} {money(item.landedUnitCost)}</p>
                  </div>
                </div>
              ))}
            </div>
            <DialogFooter>
              <Button type="button" onClick={() => onReceived(`Delivery received against ${order?.poNumber}.`)}>
                Done
              </Button>
            </DialogFooter>
          </div>
        ) : loading ? (
          <p className="py-8 text-center text-xs text-muted-foreground">Loading...</p>
        ) : lines.length === 0 ? (
          <p className="py-8 text-center text-xs text-muted-foreground">Nothing left to receive on this order.</p>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="rounded-xl border border-border divide-y divide-border">
              {lines.map((line, idx) => {
                const packed = Number(line.conversionFactor) !== 1;
                return (
                  <div key={line.purchaseOrderItemId} className="flex items-center gap-2 px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-foreground truncate">{line.productName}</p>
                      <p className="text-[10px] font-mono text-muted-foreground">
                        {line.sku} · {line.remaining} {line.unitAbbr ?? ""} remaining
                        {packed && Number(line.quantity) > 0 && (
                          <span className="ml-1.5 text-muted-foreground/80">
                            → {(Number(line.quantity) * Number(line.conversionFactor)).toLocaleString()} base units
                          </span>
                        )}
                      </p>
                    </div>
                    <div>
                      <label
                        htmlFor={`recv-${line.purchaseOrderItemId}`}
                        className="block text-[10px] text-muted-foreground"
                      >
                        {/* Naming the unit is the whole point: "2" means two
                            boxes here and two pieces on the next line. */}
                        Receiving{line.unitAbbr ? ` (${line.unitAbbr})` : ""}
                      </label>
                      <Input
                        id={`recv-${line.purchaseOrderItemId}`}
                        type="number" min="0" step="0.0001" value={line.quantity}
                        onChange={(e) => { const v = e.target.value; setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, quantity: v } : l))); }}
                        className="w-20 font-mono"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor={`dmg-${line.purchaseOrderItemId}`}
                        className="block text-[10px] text-muted-foreground"
                      >
                        {/* Always base units — one broken screw is 1, even on
                            a line received by the box. */}
                        Damaged (pieces)
                      </label>
                      <Input
                        id={`dmg-${line.purchaseOrderItemId}`}
                        type="number" min="0" step="0.0001" value={line.damagedQuantity}
                        onChange={(e) => { const v = e.target.value; setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, damagedQuantity: v } : l))); }}
                        className="w-20 font-mono"
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="purchases-freight-on-this-delivery" className="block text-xs font-medium text-foreground mb-1.5">Freight on this delivery</label>
                <Input id="purchases-freight-on-this-delivery" type="number" min="0" step="0.01" value={shippingAmount} onChange={(e) => setShippingAmount(e.target.value)} placeholder="Uses order's figure if blank" className="font-mono" />
              </div>
              <div>
                <label htmlFor="purchases-supplier-invoice" className="block text-xs font-medium text-foreground mb-1.5">Supplier Invoice #</label>
                <Input id="purchases-supplier-invoice" value={invoiceNumber} onChange={(e) => setInvoiceNumber(e.target.value)} placeholder="Optional" />
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
              <Button type="submit" disabled={submitting}>{submitting ? "Recording..." : "Confirm Delivery"}</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
