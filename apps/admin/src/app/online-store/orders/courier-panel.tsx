"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, FileDown, PackageCheck, RefreshCw, RotateCcw, Truck, X } from "lucide-react";
import { api, apiDownload, saveBlob } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { formatMoney } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, errorText } from "../shared";

export interface CourierShipment {
  id: string;
  provider: string;
  courier: string;
  accountLabel: string | null;
  status: string;
  statusLabel: string;
  rawStatus: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
  codAmount: string;
  codCollected: string | null;
  courierFee: string | null;
  currency: string | null;
  handoverState: "none" | "awaiting" | "done";
  needsAttention: boolean;
  attentionReason: string | null;
  lastError: string | null;
  remittedAt: string | null;
  remittanceRef: string | null;
  createdAt: string;
  can: { cancel: boolean; refresh: boolean; label: boolean; simulate: boolean; confirmDelivery: boolean; returnReceived: boolean };
  events: { status: string | null; rawStatus: string | null; note: string | null; source: string; at: string }[];
}

interface Preview {
  accounts: { id: string; label: string; courier: string; courierName: string; mode: string; hasPickup: boolean; codDecimals: number; canQuote: boolean }[];
  suggestedAccountId: string | null;
  parcel: { recipientName: string; phone: string; address: string; area?: string };
  weightKg: number;
  codAmount: string;
  currency: string;
  isCod: boolean;
}

const STATUS_TONE: Record<string, string> = {
  booked: "bg-sky-500/10 text-sky-700 dark:text-sky-400",
  picked_up: "bg-sky-500/10 text-sky-700 dark:text-sky-400",
  in_transit: "bg-sky-500/10 text-sky-700 dark:text-sky-400",
  out_for_delivery: "bg-indigo-500/10 text-indigo-700 dark:text-indigo-400",
  on_hold: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  delivered: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  partially_delivered: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  return_in_transit: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  returned: "bg-rose-500/10 text-rose-700 dark:text-rose-400",
  failed: "bg-rose-500/10 text-rose-700 dark:text-rose-400",
  cancelled: "bg-muted text-muted-foreground",
  booking_unknown: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
};

const SIMULATE = [
  ["picked_up", "Picked up"],
  ["in_transit", "In transit"],
  ["out_for_delivery", "Out for delivery"],
  ["on_hold", "On hold"],
  ["delivered", "Delivered"],
  ["return_in_transit", "Returning"],
  ["returned", "Returned"],
] as const;

/**
 * Courier parcels for one web order: book with a connected courier, follow the
 * parcel, print its label, confirm delivery (which makes the sale) or take a
 * return back. Typing a courier and tracking number by hand stays available
 * for a courier the shop has not connected.
 */
export function CourierPanel<T extends { id: string; status: string; courierShipments: CourierShipment[] }>({
  order,
  token,
  mayWrite,
  onOrder,
  onError,
  onSuccess,
  manualShipment,
}: {
  order: T;
  token: string | undefined;
  mayWrite: boolean;
  onOrder: (next: T) => void;
  onError: (message: string) => void;
  onSuccess: (message: string) => void;
  /** The original "type it in" form, shown under "Shipped another way?". */
  manualShipment: React.ReactNode;
}) {
  const auth = { accessToken: token };
  const [busy, setBusy] = useState<string | null>(null);
  const [booking, setBooking] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [form, setForm] = useState({ accountId: "", weightKg: "", collectCod: true, note: "" });
  const [price, setPrice] = useState<string | null>(null);
  const [returnNote, setReturnNote] = useState("");
  const [showManual, setShowManual] = useState(false);

  const bookable = ["PLACED", "CONFIRMED", "PACKED"].includes(order.status);
  const live = order.courierShipments.find((s) => s.provider !== "manual" && !["failed", "cancelled"].includes(s.status));
  const courierParcels = order.courierShipments.filter((s) => s.provider !== "manual");

  useEffect(() => {
    setBooking(false);
    setPreview(null);
    setPrice(null);
  }, [order.id]);

  async function run<R>(key: string, fn: () => Promise<R>, done?: (r: R) => string | null) {
    setBusy(key);
    try {
      const result = await fn();
      const message = done?.(result);
      if (message) onSuccess(message);
      return result;
    } catch (err) {
      onError(errorText(err, "The courier action failed."));
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function startBooking() {
    const p = await run("preview", () => api.get<Preview>(`/storefront-admin/orders/${order.id}/courier/preview`, auth));
    if (!p) return;
    setPreview(p);
    setForm({ accountId: p.suggestedAccountId ?? "", weightKg: String(p.weightKg || ""), collectCod: p.isCod, note: "" });
    setPrice(null);
    setBooking(true);
  }

  const body = () => ({
    accountId: form.accountId,
    ...(form.weightKg.trim() ? { weightKg: Number(form.weightKg) } : {}),
    collectCod: form.collectCod,
    ...(form.note.trim() ? { note: form.note.trim() } : {}),
  });

  async function getPrice() {
    const r = await run("quote", () => api.post<{ fee: string | null }>(`/storefront-admin/orders/${order.id}/courier/quote`, { accountId: form.accountId, weightKg: form.weightKg ? Number(form.weightKg) : undefined, collectCod: form.collectCod }, auth));
    if (r) setPrice(r.fee);
  }

  async function book() {
    const next = await run("book", () => api.post<T>(`/storefront-admin/orders/${order.id}/courier/book`, body(), auth));
    if (!next) return;
    onOrder(next);
    setBooking(false);
    const shipment = next.courierShipments[0];
    onSuccess(shipment?.status === "booking_unknown" ? "The courier did not answer in time. The platform is checking whether the booking was made." : `Booked${shipment?.trackingNumber ? `: ${shipment.trackingNumber}` : ""}.`);
  }

  async function act(shipment: CourierShipment, action: "cancel" | "refresh", confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return;
    const next = await run(`${action}:${shipment.id}`, () => api.post<T>(`/storefront-admin/orders/${order.id}/courier/shipments/${shipment.id}/${action}`, {}, auth));
    if (next) onOrder(next);
  }

  async function simulate(shipment: CourierShipment, status: string) {
    const next = await run(`simulate:${shipment.id}`, () => api.post<T>(`/storefront-admin/orders/${order.id}/courier/shipments/${shipment.id}/simulate`, { status }, auth));
    if (next) onOrder(next);
  }

  async function confirmDelivery(shipment: CourierShipment) {
    const next = await run(
      `confirm:${shipment.id}`,
      () => api.post<T>(`/storefront-admin/orders/${order.id}/courier/confirm-delivery`, { shipmentId: shipment.id }, auth),
      () => "Delivery confirmed. The sale and tax invoice are made.",
    );
    if (next) onOrder(next);
  }

  async function returnReceived(shipment: CourierShipment) {
    if (!window.confirm("Take this parcel back? The order is cancelled and its stock goes back on the shelf.")) return;
    const next = await run(
      `return:${shipment.id}`,
      () => api.post<T>(`/storefront-admin/orders/${order.id}/courier/return-received`, { shipmentId: shipment.id, ...(returnNote.trim() ? { note: returnNote.trim() } : {}) }, auth),
      () => "Return received. The order is cancelled and its stock released.",
    );
    if (next) {
      onOrder(next);
      setReturnNote("");
    }
  }

  async function openLabel(shipment: CourierShipment) {
    await run(`label:${shipment.id}`, async () => {
      const { blob, filename } = await apiDownload(`/storefront-admin/orders/${order.id}/courier/shipments/${shipment.id}/label`, auth);
      saveBlob(blob, filename ?? `label-${shipment.trackingNumber ?? shipment.id}.pdf`);
    });
  }

  const account = preview?.accounts.find((a) => a.id === form.accountId);

  return (
    <section className="space-y-3 text-xs" aria-labelledby="courier-heading">
      <div className="flex items-center justify-between gap-2">
        <h3 id="courier-heading" className="font-semibold text-foreground">Courier</h3>
        {mayWrite && bookable && !live && !booking && (
          <Button size="sm" disabled={busy !== null} onClick={() => void startBooking()}>
            <Truck className="h-3.5 w-3.5" aria-hidden /> Book courier
          </Button>
        )}
      </div>

      {booking && preview && (
        <div className="space-y-3 rounded-xl border border-border bg-secondary/30 p-3">
          {preview.accounts.length === 0 ? (
            <p>
              No courier is connected yet. Connect one in <Link className="text-primary underline" href="/settings/couriers">Settings → Couriers</Link> (the test courier needs no account).
            </p>
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Courier">
                  <select className="h-9 w-full rounded-md border border-input bg-background px-2" value={form.accountId} onChange={(e) => { setForm({ ...form, accountId: e.target.value }); setPrice(null); }}>
                    {preview.accounts.map((a) => <option key={a.id} value={a.id}>{a.label} ({a.courierName}{a.mode === "sandbox" ? ", test" : ""})</option>)}
                  </select>
                </Field>
                <Field label="Weight (kg)" hint="From the cart; change it to the packed weight.">
                  <Input inputMode="decimal" value={form.weightKg} onChange={(e) => { setForm({ ...form, weightKg: e.target.value }); setPrice(null); }} />
                </Field>
              </div>
              <div className="rounded-md bg-background p-2.5">
                <p className="font-medium">{preview.parcel.recipientName} · {preview.parcel.phone}</p>
                <p className="text-muted-foreground">{preview.parcel.address}{preview.parcel.area ? `, ${preview.parcel.area}` : ""}</p>
              </div>
              {preview.isCod && (
                <label className="flex items-start gap-2">
                  <input type="checkbox" className="mt-0.5 h-4 w-4" checked={form.collectCod} onChange={(e) => setForm({ ...form, collectCod: e.target.checked })} />
                  <span>
                    Courier collects <strong>{formatMoney(preview.codAmount, { currency: preview.currency })}</strong> cash on delivery
                    <span className="block text-muted-foreground">Untick only if the shopper already paid another way.</span>
                  </span>
                </label>
              )}
              <Field label="Note for the courier (optional)">
                <Input maxLength={300} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="Call before delivery" />
              </Field>
              {account && !account.hasPickup && account.courier !== "sandbox" && (
                <p className="flex gap-1.5 text-amber-700 dark:text-amber-400"><AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden /> This account has no pickup address yet. Add it in Settings → Couriers.</p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" disabled={busy !== null || !form.accountId} onClick={() => void book()}>{busy === "book" ? "Booking…" : "Book"}</Button>
                {account?.canQuote && <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void getPrice()}>Get price</Button>}
                {price !== null && <span className="text-muted-foreground">Courier charges {formatMoney(price, { currency: preview.currency })}</span>}
                <Button size="sm" variant="ghost" onClick={() => setBooking(false)}>Cancel</Button>
              </div>
            </>
          )}
        </div>
      )}

      {courierParcels.map((s) => (
        <div key={s.id} className={cn("space-y-2 rounded-xl border p-3", s.needsAttention ? "border-amber-500/40" : "border-border")}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-foreground">{s.courier}</span>
            {s.accountLabel && <span className="text-muted-foreground">· {s.accountLabel}</span>}
            <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", STATUS_TONE[s.status] ?? "bg-muted")}>{s.statusLabel}</span>
            {s.trackingNumber && (
              <span className="font-mono">
                {s.trackingUrl ? <a className="text-primary underline" href={s.trackingUrl} target="_blank" rel="noreferrer">{s.trackingNumber}</a> : s.trackingNumber}
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
            <span>COD {formatMoney(s.codAmount, { currency: s.currency ?? undefined })}{s.codCollected !== null ? ` · collected ${formatMoney(s.codCollected, { currency: s.currency ?? undefined })}` : ""}</span>
            {s.courierFee !== null && <span>Fee {formatMoney(s.courierFee, { currency: s.currency ?? undefined })}</span>}
            {s.remittedAt && <span>Paid out ({s.remittanceRef})</span>}
          </div>
          {s.needsAttention && s.attentionReason && <p className="flex gap-1.5 text-amber-700 dark:text-amber-400"><AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden /> {s.attentionReason}</p>}
          {s.lastError && !s.needsAttention && s.status !== "delivered" && <p className="text-muted-foreground">{s.lastError}</p>}

          {s.can.confirmDelivery && mayWrite && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg bg-emerald-500/10 p-2.5">
              <PackageCheck className="h-4 w-4 text-emerald-700 dark:text-emerald-400" aria-hidden />
              <span className="flex-1">The courier reports this parcel delivered. Confirm to make the sale and tax invoice{Number(s.codAmount) > 0 ? "; the cash is recorded as the courier's remittance" : ""}.</span>
              <Button size="sm" disabled={busy !== null} onClick={() => void confirmDelivery(s)}><CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> Confirm delivered</Button>
            </div>
          )}

          {mayWrite && (
            <div className="flex flex-wrap items-center gap-2">
              {s.can.label && <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void openLabel(s)}><FileDown className="h-3.5 w-3.5" aria-hidden /> Label</Button>}
              {s.can.refresh && <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void act(s, "refresh")}><RefreshCw className={cn("h-3.5 w-3.5", busy === `refresh:${s.id}` && "animate-spin")} aria-hidden /> Check now</Button>}
              {s.can.cancel && <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void act(s, "cancel", "Cancel this booking with the courier?")}><X className="h-3.5 w-3.5" aria-hidden /> Cancel booking</Button>}
              {s.can.simulate && (
                <select
                  aria-label="Test courier: move this parcel to"
                  className="h-8 rounded-md border border-dashed border-input bg-background px-2"
                  value=""
                  disabled={busy !== null}
                  onChange={(e) => e.target.value && void simulate(s, e.target.value)}
                >
                  <option value="">Test courier: move to…</option>
                  {SIMULATE.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              )}
            </div>
          )}

          {s.can.returnReceived && mayWrite && (
            <div className="flex flex-wrap items-end gap-2 rounded-lg bg-rose-500/5 p-2.5">
              <div className="min-w-48 flex-1">
                <Field label={s.status === "returned" ? "Parcel back at the shop?" : "Taking it back before the courier reports a return?"}>
                  <Input value={returnNote} onChange={(e) => setReturnNote(e.target.value)} placeholder={s.status === "returned" ? "Note (optional)" : "Why (required)"} />
                </Field>
              </div>
              <Button size="sm" variant="outline" disabled={busy !== null || (s.status !== "returned" && !returnNote.trim())} onClick={() => void returnReceived(s)}><RotateCcw className="h-3.5 w-3.5" aria-hidden /> Return received</Button>
            </div>
          )}

          {s.events.length > 0 && (
            <details>
              <summary className="cursor-pointer text-muted-foreground">Courier timeline ({s.events.length})</summary>
              <ol className="mt-2 space-y-1">
                {s.events.map((e, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="w-36 shrink-0 text-muted-foreground tabular-nums">{new Date(e.at).toLocaleString("en-AE")}</span>
                    <span>{e.note ?? e.rawStatus ?? e.status}{e.source !== "system" ? <span className="text-muted-foreground"> · {e.source}</span> : null}</span>
                  </li>
                ))}
              </ol>
            </details>
          )}
        </div>
      ))}

      {order.courierShipments.filter((s) => s.provider === "manual").map((s) => (
        <div key={s.id}>{s.courier}{s.trackingNumber ? ` · ${s.trackingNumber}` : ""}{s.trackingUrl ? <> · <a className="text-primary underline" href={s.trackingUrl} target="_blank" rel="noreferrer">track</a></> : null} <span className="text-muted-foreground">(entered by hand)</span></div>
      ))}

      {courierParcels.length === 0 && !booking && order.courierShipments.length === 0 && <p className="text-muted-foreground">Not booked yet.</p>}

      {mayWrite && (
        <div>
          <button type="button" className="cursor-pointer text-muted-foreground underline" onClick={() => setShowManual(!showManual)}>
            {showManual ? "Hide" : "Shipped another way? Enter a tracking number by hand"}
          </button>
          {showManual && <div className="mt-2">{manualShipment}</div>}
        </div>
      )}
    </section>
  );
}
