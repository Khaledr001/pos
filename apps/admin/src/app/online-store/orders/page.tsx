"use client";

import React, { useCallback, useState } from "react";
import Link from "next/link";
import { Eye, Globe, RefreshCw, ShieldAlert, Truck, Store, Undo2 } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { api } from "@/lib/api-client";
import { usePermission } from "@/lib/require-auth";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  SortableTh, Table, TableBody, TableContainer, TableEmpty, TableHead,
  TablePagination, TableSearch, Th, numericCell,
} from "@/components/ui/data-table";
import { MobileEmpty, MobileList, MobileRow, MobileSort, listCard } from "@/components/ui/mobile-list";
import { SelectField } from "@/components/ui/select";
import { formatMoney } from "@/lib/format";
import { useTenantSettings } from "@/lib/tenant-settings";
import { readListResult, useListData, useListQuery } from "@/lib/use-list-query";
import { Field, Notice, PageHeader, StatusBadge, errorText, humanize } from "../shared";
import { CourierPanel, type CourierShipment } from "./courier-panel";

/** How the order dialog names the gateway that took an online payment. */
const PAID_BY: Record<string, string> = {
  stripe: "by card",
  devpay: "by card (test)",
  bkash: "by bKash",
  devbkash: "by bKash (test)",
  sslcommerz: "via SSLCommerz",
  devsslcommerz: "via SSLCommerz (test)",
};

interface WebOrderRow {
  id: string;
  orderNumber: string;
  held?: boolean;
  status: string;
  paymentStatus: string;
  paymentMethod: string;
  deliveryMethod: string;
  contactName: string;
  contactPhone: string;
  total: string;
  branchName: string;
  placedAt: string | null;
  createdAt: string;
}

interface Money { amount: string; formatted: string }

interface WebOrderDetail {
  id: string;
  orderNumber: string;
  status: string;
  paymentStatus: string;
  paymentMethod: string;
  deliveryMethod: string;
  posStatus: string | null;
  contact: { fullName: string; email: string; phone: string };
  companyName: string | null;
  trn: string | null;
  shippingAddress: Record<string, string> | null;
  pickup: { branch: { name: string }; slotStart: string | null; slotEnd: string | null } | null;
  lines: { id: string; sku: string; name: string; uom: string; quantity: number; unitPrice: Money; lineTotal: Money }[];
  totals: { subtotalNet: Money; discountNet: Money; shippingNet: Money; vat: Money; total: Money };
  couponCode: string | null;
  notes: string | null;
  shipments: { courier: string; trackingNumber: string | null; trackingUrl: string | null; createdAt: string }[];
  timeline: { status: string; note: string | null; at: string }[];
  invoice: { number: string; issuedAt: string } | null;
  payments: { provider: string; providerTxnId?: string | null; method: string; amount: string; status: string }[];
  amountPaid?: { formatted: string; amount: string };
  amountDue?: { formatted: string; amount: string };
  nextStatuses: string[];
  canRefund: boolean;
  /** Held for review: a payment the gateway flagged as high risk. Nothing ships until it is released. */
  hold?: { reason: string; at: string | null } | null;
  courierShipments: CourierShipment[];
}

const FILTERS = ["", "PENDING_PAYMENT", "PLACED", "CONFIRMED", "PACKED", "SHIPPED", "READY_FOR_PICKUP", "DELIVERED", "COLLECTED", "CANCELLED"];
const HANDOVER = ["DELIVERED", "COLLECTED"];

export default function OnlineOrdersPage() {
  const { tokens } = useAuth();
  const mayWrite = usePermission("order:write");
  const mayRefund = usePermission("payment:write");

  const settings = useTenantSettings();
  const currency = settings.currency.base;
  const taxLabel = settings.tax.label;
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [courierCounts, setCourierCounts] = useState({ awaiting: 0, attention: 0 });
  const [heldCount, setHeldCount] = useState(0);
  const [releaseNote, setReleaseNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [selected, setSelected] = useState<WebOrderDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [handover, setHandover] = useState<string | null>(null);
  const [payMethod, setPayMethod] = useState("cash");
  const [cashSessionId, setCashSessionId] = useState("");
  const [payRef, setPayRef] = useState("");
  const [shipment, setShipment] = useState({ courier: "", trackingNumber: "", trackingUrl: "" });

  const PAGE_SIZE = 25;
  const auth = { accessToken: tokens?.accessToken };

  const list = useListQuery({ sortBy: "createdAt", sortOrder: "desc", filters: { status: "", courier: "", held: "" } });
  const { q, page, sortBy, sortOrder } = list;
  const status = list.filters.status;
  const courierFilter = list.filters.courier;
  const heldFilter = list.filters.held;

  const loadOrders = useCallback(
    async (signal: AbortSignal) => {
      const res = await api.get<{ items: WebOrderRow[]; total: number; countsByStatus: Record<string, number>; courierCounts?: { awaiting: number; attention: number }; heldCount?: number }>(
        "/storefront-admin/orders",
        {
          accessToken: tokens?.accessToken,
          signal,
          query: { page, pageSize: PAGE_SIZE, status: status || undefined, courier: courierFilter || undefined, held: heldFilter ? "true" : undefined, q: q.trim() || undefined, sortBy, sortOrder },
        },
      );
      setCounts(res.countsByStatus ?? {});
      setCourierCounts(res.courierCounts ?? { awaiting: 0, attention: 0 });
      setHeldCount(res.heldCount ?? 0);
      return readListResult<WebOrderRow>(res);
    },
    [tokens?.accessToken, page, status, courierFilter, heldFilter, q, sortBy, sortOrder],
  );
  const { items: rows, total, loading, initialLoading, error: loadError, reload: load } = useListData(loadOrders, list.ready);

  async function open(id: string) {
    setError(null);
    setHandover(null);
    try {
      setSelected(await api.get<WebOrderDetail>(`/storefront-admin/orders/${id}`, auth));
    } catch (err) {
      setError(errorText(err, "Failed to load the order."));
    }
  }

  async function move(to: string) {
    if (!selected) return;
    // Handing over a cash-on-delivery order needs to know how it was paid; ask first.
    if (HANDOVER.includes(to) && selected.paymentStatus !== "PAID" && handover !== to) {
      setHandover(to);
      return;
    }
    if (to === "CANCELLED" && !window.confirm(`Cancel ${selected.orderNumber}? Its stock is released straight away.`)) return;
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, unknown> = { status: to };
      if (HANDOVER.includes(to) && selected.paymentStatus !== "PAID") {
        body.payment = {
          method: payMethod,
          ...(payMethod === "cash" && cashSessionId.trim() ? { cashSessionId: cashSessionId.trim() } : {}),
          ...(payRef.trim() ? { reference: payRef.trim() } : {}),
        };
      }
      const next = await api.post<WebOrderDetail>(`/storefront-admin/orders/${selected.id}/status`, body, auth);
      setSelected(next);
      setHandover(null);
      setSuccess(`${next.orderNumber} is now ${humanize(next.status).toLowerCase()}.${next.invoice && HANDOVER.includes(to) ? ` Invoice ${next.invoice.number} issued.` : ""}`);
      void load();
    } catch (err) {
      setError(errorText(err, "That change was refused."));
    } finally {
      setBusy(false);
    }
  }

  async function addShipment() {
    if (!selected || !shipment.courier.trim()) return;
    setBusy(true);
    try {
      const next = await api.post<WebOrderDetail>(
        `/storefront-admin/orders/${selected.id}/shipments`,
        {
          courier: shipment.courier.trim(),
          ...(shipment.trackingNumber.trim() ? { trackingNumber: shipment.trackingNumber.trim() } : {}),
          ...(shipment.trackingUrl.trim() ? { trackingUrl: shipment.trackingUrl.trim() } : {}),
        },
        auth,
      );
      setSelected(next);
      setShipment({ courier: "", trackingNumber: "", trackingUrl: "" });
    } catch (err) {
      setError(errorText(err, "Could not add the shipment."));
    } finally {
      setBusy(false);
    }
  }

  async function refund() {
    const amount = selected?.amountPaid?.formatted ?? selected?.totals.total.formatted;
    if (!selected || !window.confirm(`Refund ${amount} to the way the shopper paid?`)) return;
    setBusy(true);
    try {
      const next = await api.post<WebOrderDetail>(`/storefront-admin/orders/${selected.id}/refund`, {}, auth);
      setSelected(next);
      setSuccess(next.paymentStatus === "REFUND_PENDING" ? `Refund sent for ${next.orderNumber}; the gateway is still processing it.` : `${next.orderNumber} refunded.`);
      void load();
    } catch (err) {
      setError(errorText(err, "The refund failed."));
    } finally {
      setBusy(false);
    }
  }

  async function releaseHold() {
    if (!selected || releaseNote.trim().length < 3) return;
    setBusy(true);
    try {
      const next = await api.post<WebOrderDetail>(`/storefront-admin/orders/${selected.id}/release-hold`, { note: releaseNote.trim() }, auth);
      setSelected(next);
      setReleaseNote("");
      setSuccess(`${next.orderNumber} released. It can be packed and shipped now.`);
      void load();
    } catch (err) {
      setError(errorText(err, "The hold could not be released."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Online Orders" description="Orders placed on your website. They hold stock like any other order and become a sale when handed over.">
        <Button asChild variant="ghost" size="sm"><Link href="/online-store/orders/remittance">COD remittance</Link></Button>
        <Button variant="outline" size="sm" onClick={load} disabled={loading}>
          <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} /> Refresh
        </Button>
      </PageHeader>

      {success && <Notice kind="success" message={success} onClose={() => setSuccess(null)} />}
      {error && !selected && <Notice kind="error" message={error} onClose={() => setError(null)} />}
      {loadError && (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
          <span>{loadError}</span>
          <Button variant="outline" size="sm" onClick={load}>Retry</Button>
        </div>
      )}

      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by status">
        {FILTERS.map((f) => (
          <button
            key={f || "all"}
            type="button"
            aria-pressed={status === f}
            onClick={() => list.setFilter("status", f)}
            className={cn(
              "rounded-full border px-3 py-1 text-xs cursor-pointer transition-colors",
              status === f ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground hover:text-foreground",
            )}
          >
            {f ? humanize(f) : "All"}
            {f && counts[f] ? <span className="ml-1.5 opacity-70">{counts[f]}</span> : null}
          </button>
        ))}
        {/* Courier parcels that need a person: delivered and waiting to be confirmed, or flagged. */}
        {([["awaiting", "Courier delivered", courierCounts.awaiting], ["attention", "Courier problems", courierCounts.attention]] as const).map(([value, label, n]) =>
          n > 0 || courierFilter === value ? (
            <button
              key={value}
              type="button"
              aria-pressed={courierFilter === value}
              onClick={() => list.setFilter("courier", courierFilter === value ? "" : value)}
              className={cn(
                "rounded-full border px-3 py-1 text-xs cursor-pointer transition-colors",
                courierFilter === value ? "border-amber-600 bg-amber-600 text-white" : "border-amber-500/50 text-warning hover:bg-amber-500/10",
              )}
            >
              {label}<span className="ml-1.5 opacity-80">{n}</span>
            </button>
          ) : null,
        )}
        {(heldCount > 0 || heldFilter) && (
          <button
            type="button"
            aria-pressed={!!heldFilter}
            onClick={() => list.setFilter("held", heldFilter ? "" : "1")}
            className={cn(
              "rounded-full border px-3 py-1 text-xs cursor-pointer transition-colors",
              heldFilter ? "border-destructive bg-destructive text-destructive-foreground" : "border-destructive/50 text-destructive hover:bg-destructive/10",
            )}
          >
            Held for review<span className="ml-1.5 opacity-80">{heldCount}</span>
          </button>
        )}
      </div>

      <div className="flex flex-col gap-2 sm:flex-row">
        <TableSearch
          className="sm:max-w-sm sm:flex-1"
          value={list.search}
          onChange={list.setSearch}
          label="Search online orders"
          placeholder="Order number, name, email or phone"
        />
        <MobileSort
          options={[
            { column: "createdAt", label: "Placed", firstOrder: "desc" },
            { column: "orderNumber", label: "Order" },
            { column: "total", label: "Total", firstOrder: "desc" },
          ]}
          sortBy={sortBy}
          sortOrder={sortOrder}
          onChange={list.setSort}
        />
      </div>

      <MobileList
        loading={initialLoading}
        empty={
          <MobileEmpty
            icon={Globe}
            title={q ? "No matching online orders" : `No online orders ${status ? `that are ${humanize(status).toLowerCase()}` : "yet"}`}
            description={q ? `Nothing matches "${q}".` : undefined}
          />
        }
      >
        {rows.map((r) => (
          <MobileRow
            key={r.id}
            title={<span className="font-mono">{r.orderNumber}</span>}
            subtitle={r.contactName}
            badge={<StatusBadge status={r.status} />}
            fields={[
              { label: "Total", value: formatMoney(r.total, { currency }), numeric: true },
              { label: "Phone", value: r.contactPhone },
              { label: "Placed", value: new Date(r.placedAt ?? r.createdAt).toLocaleString("en-AE") },
              { label: "Delivery", value: r.deliveryMethod === "PICKUP" ? `Pickup · ${r.branchName}` : "Courier" },
              { label: "Payment", value: humanize(r.paymentMethod) },
              { label: "Payment status", value: <StatusBadge status={r.paymentStatus} /> },
            ]}
            actions={
              <Button variant="outline" size="sm" onClick={() => void open(r.id)}>
                <Eye className="h-3.5 w-3.5" />
                View
              </Button>
            }
          />
        ))}
      </MobileList>

      <Card className={listCard}>
        <TableContainer className="hidden md:block">
          <Table>
            <TableHead>
              <tr>
                <SortableTh column="orderNumber" sortBy={sortBy} sortOrder={sortOrder} onSort={list.toggleSort}>Order</SortableTh>
                <Th>Customer</Th>
                <Th>Delivery</Th>
                <Th>Payment</Th>
                <Th>Status</Th>
                <SortableTh column="total" sortBy={sortBy} sortOrder={sortOrder} onSort={list.toggleSort} firstOrder="desc" align="right">Total ({currency})</SortableTh>
              </tr>
            </TableHead>
            <TableBody
              columns={6}
              loading={initialLoading}
              empty={
                <TableEmpty
                  columns={6}
                  icon={Globe}
                  title={q ? "No matching online orders" : `No online orders ${status ? `that are ${humanize(status).toLowerCase()}` : "yet"}`}
                  description={q ? `Nothing matches "${q}".` : undefined}
                />
              }
            >
              {rows.map((r) => (
                <tr
                  key={r.id}
                  onClick={() => void open(r.id)}
                  tabIndex={0}
                  role="button"
                  aria-label={`Open order ${r.orderNumber}`}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      void open(r.id);
                    }
                  }}
                  className={cn(
                    "cursor-pointer hover:bg-secondary/30 transition-colors focus:bg-secondary/40 focus:outline-none focus-visible:ring-1 focus-visible:ring-ring",
                    loading && "opacity-60",
                  )}
                >
                  <td className="px-4 py-3.5">
                    <div className="font-mono font-medium text-foreground">
                      {r.orderNumber}
                      {r.held && <span className="ml-2 rounded-full bg-destructive/10 px-2 py-0.5 font-sans text-[10px] font-semibold text-destructive">Held</span>}
                    </div>
                    <div className="text-muted-foreground tabular-nums">{new Date(r.placedAt ?? r.createdAt).toLocaleString("en-AE")}</div>
                  </td>
                  <td className="px-4 py-3.5"><div className="text-foreground">{r.contactName}</div><div className="text-muted-foreground">{r.contactPhone}</div></td>
                  <td className="px-4 py-3.5">
                    <span className="inline-flex items-center gap-1.5">
                      {r.deliveryMethod === "PICKUP" ? <Store aria-hidden="true" className="h-3.5 w-3.5" /> : <Truck aria-hidden="true" className="h-3.5 w-3.5" />}
                      {r.deliveryMethod === "PICKUP" ? `Pickup · ${r.branchName}` : "Courier"}
                    </span>
                  </td>
                  <td className="px-4 py-3.5"><div>{humanize(r.paymentMethod)}</div><StatusBadge status={r.paymentStatus} /></td>
                  <td className="px-4 py-3.5"><StatusBadge status={r.status} /></td>
                  <td className={cn("px-4 py-3.5 font-medium text-foreground", numericCell)}>{formatMoney(r.total)}</td>
                </tr>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
        <TablePagination page={page} pageSize={PAGE_SIZE} total={total} onPageChange={list.setPage} noun="orders" />
      </Card>

      <Dialog open={!!selected} onOpenChange={(o) => !o && setSelected(null)}>
        <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto">
          {selected && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  {selected.orderNumber} <StatusBadge status={selected.status} />
                </DialogTitle>
                <DialogDescription>
                  {humanize(selected.deliveryMethod)} · {humanize(selected.paymentMethod)} ({humanize(selected.paymentStatus).toLowerCase()})
                  {selected.posStatus ? ` · POS order ${selected.posStatus}` : ""}
                </DialogDescription>
              </DialogHeader>

              {error && <Notice kind="error" message={error} onClose={() => setError(null)} />}

              {selected.hold && (
                <div role="alert" className="space-y-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-xs">
                  <div className="flex items-start gap-2 font-medium text-destructive">
                    <ShieldAlert className="mt-px h-4 w-4 shrink-0" aria-hidden />
                    <span>Held for review. {selected.hold.reason}</span>
                  </div>
                  <p className="text-muted-foreground">Nothing can be packed, shipped or booked with a courier until someone checks the customer and releases it. If it looks wrong, cancel and refund instead.</p>
                  {mayWrite && mayRefund && (
                    <div className="flex flex-wrap items-end gap-2">
                      <div className="min-w-48 flex-1">
                        <label htmlFor="release-note" className="mb-1 block font-medium">What did you check?</label>
                        <Input id="release-note" value={releaseNote} onChange={(e) => setReleaseNote(e.target.value)} placeholder="e.g. Called the customer, confirmed the order" maxLength={500} />
                      </div>
                      <Button size="sm" disabled={busy || releaseNote.trim().length < 3} onClick={() => void releaseHold()}>
                        Release hold
                      </Button>
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 text-xs">
                <div className="space-y-1">
                  <div className="font-semibold text-foreground">Customer</div>
                  <div>{selected.contact.fullName}</div>
                  <div className="text-muted-foreground">{selected.contact.email} · {selected.contact.phone}</div>
                  {selected.companyName && <div className="text-muted-foreground">{selected.companyName}{selected.trn ? ` · TRN ${selected.trn}` : ""}</div>}
                </div>
                <div className="space-y-1">
                  <div className="font-semibold text-foreground">{selected.pickup ? "Pickup" : "Deliver to"}</div>
                  {selected.pickup ? (
                    <div>{selected.pickup.branch.name}{selected.pickup.slotStart ? ` · ${new Date(selected.pickup.slotStart).toLocaleString("en-AE")}` : ""}</div>
                  ) : selected.shippingAddress ? (
                    <div className="text-muted-foreground">
                      {[selected.shippingAddress.building, selected.shippingAddress.street, selected.shippingAddress.area, humanize(selected.shippingAddress.emirate ?? "")].filter(Boolean).join(", ")}
                      {selected.shippingAddress.landmark ? ` (${selected.shippingAddress.landmark})` : ""}
                    </div>
                  ) : null}
                </div>
              </div>

              <table className="w-full text-left text-xs">
                <thead className="border-b border-border text-muted-foreground">
                  <tr><th className="py-2 font-medium">Item</th><th className="py-2 font-medium text-right">Qty</th><th className="py-2 font-medium text-right">Unit</th><th className="py-2 font-medium text-right">Total</th></tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {selected.lines.map((l) => (
                    <tr key={l.id}>
                      <td className="py-2"><div className="text-foreground">{l.name}</div><div className="font-mono text-muted-foreground">{l.sku}</div></td>
                      <td className="py-2 text-right">{l.quantity} {l.uom}</td>
                      <td className="py-2 text-right">{l.unitPrice.formatted}</td>
                      <td className="py-2 text-right">{l.lineTotal.formatted}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="ml-auto w-64 space-y-1 text-xs">
                <Row label="Subtotal (net)" value={selected.totals.subtotalNet.formatted} />
                {selected.totals.discountNet.amount !== "0.00" && <Row label={`Discount${selected.couponCode ? ` (${selected.couponCode})` : ""}`} value={`− ${selected.totals.discountNet.formatted}`} />}
                {selected.totals.shippingNet.amount !== "0.00" && <Row label="Delivery (net)" value={selected.totals.shippingNet.formatted} />}
                <Row label={taxLabel} value={selected.totals.vat.formatted} />
                <Row label="Total" value={selected.totals.total.formatted} strong />
                {selected.invoice && <Row label="Tax invoice" value={selected.invoice.number} />}
                {selected.payments
                  .filter((p) => p.provider !== "cod" && (p.status === "PAID" || p.status === "REFUNDED" || p.status === "REFUND_PENDING"))
                  .map((p, i) => (
                    <Row
                      key={i}
                      label={`${p.status === "REFUNDED" ? "Refunded" : p.status === "REFUND_PENDING" ? "Refund in progress" : "Paid"} ${PAID_BY[p.provider] ?? "online"}${p.providerTxnId ? ` · ${p.providerTxnId}` : ""}`}
                      value={formatMoney(p.amount)}
                    />
                  ))}
                {selected.paymentStatus === "PARTIALLY_PAID" && selected.amountDue && <Row label="Cash to collect" value={selected.amountDue.formatted} strong />}
              </div>

              {selected.notes && <p className="rounded-lg bg-secondary/50 p-3 text-xs">{selected.notes}</p>}

              {selected.deliveryMethod === "COURIER" && (
                <CourierPanel
                  order={selected}
                  token={tokens?.accessToken}
                  mayWrite={mayWrite}
                  onOrder={(next) => {
                    setSelected(next);
                    void load();
                  }}
                  onError={setError}
                  onSuccess={setSuccess}
                  manualShipment={
                    !["CANCELLED", "REFUNDED", "DELIVERED"].includes(selected.status) ? (
                      <div className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-4">
                        <Input placeholder="Courier" value={shipment.courier} onChange={(e) => setShipment((s) => ({ ...s, courier: e.target.value }))} />
                        <Input placeholder="Tracking number" value={shipment.trackingNumber} onChange={(e) => setShipment((s) => ({ ...s, trackingNumber: e.target.value }))} />
                        <Input placeholder="Tracking link" value={shipment.trackingUrl} onChange={(e) => setShipment((s) => ({ ...s, trackingUrl: e.target.value }))} />
                        <Button size="sm" variant="outline" disabled={busy || !shipment.courier.trim()} onClick={() => void addShipment()}>Add shipment</Button>
                      </div>
                    ) : null
                  }
                />
              )}

              <div className="space-y-1 text-xs">
                <div className="font-semibold text-foreground">Timeline</div>
                {selected.timeline.map((t, i) => (
                  <div key={i} className="flex gap-2"><span className="w-36 shrink-0 text-muted-foreground">{new Date(t.at).toLocaleString("en-AE")}</span><span>{humanize(t.status)}{t.note ? ` — ${t.note}` : ""}</span></div>
                ))}
              </div>

              {handover && (
                <div className="space-y-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3">
                  <div className="text-xs font-semibold text-foreground">How was this {formatMoney(selected.totals.total.amount, { currency })} cash-on-delivery order paid?</div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <Field label="Method">
                      <SelectField
                        size="sm"
                        label="Method"
                        value={payMethod}
                        onValueChange={(v) => setPayMethod(v)}
                        options={[{ value: "cash", label: "Cash (into a till)" }, { value: "card", label: "Card at the counter" }, { value: "bank_transfer", label: "Bank transfer (courier remittance)" }]}
                      />
                    </Field>
                    {payMethod === "cash" && (
                      <Field label="Cash session" hint="The open drawer the cash goes into.">
                        <Input value={cashSessionId} onChange={(e) => setCashSessionId(e.target.value)} placeholder="Session id" />
                      </Field>
                    )}
                    <Field label="Reference"><Input value={payRef} onChange={(e) => setPayRef(e.target.value)} placeholder="Optional" /></Field>
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" disabled={busy} onClick={() => void move(handover)}>Confirm {humanize(handover).toLowerCase()} and invoice</Button>
                    <Button size="sm" variant="outline" onClick={() => setHandover(null)}>Back</Button>
                  </div>
                </div>
              )}

              <DialogFooter className="flex-wrap gap-2">
                {mayWrite && !handover && selected.nextStatuses.filter((s) => !selected.hold || s === "CANCELLED").map((s) => (
                  <Button key={s} size="sm" variant={s === "CANCELLED" ? "destructive" : HANDOVER.includes(s) ? "default" : "outline"} disabled={busy} onClick={() => void move(s)}>
                    {s === "CANCELLED" ? "Cancel order" : `Mark ${humanize(s).toLowerCase()}`}
                  </Button>
                ))}
                {mayWrite && mayRefund && selected.canRefund && (
                  <Button size="sm" variant="destructive" disabled={busy} onClick={() => void refund()}>
                    <Undo2 className="h-3.5 w-3.5" /> Refund payment
                  </Button>
                )}
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={cn("flex justify-between", strong && "border-t border-border pt-1 font-semibold text-foreground")}>
      <span className="text-muted-foreground">{label}</span><span>{value}</span>
    </div>
  );
}
