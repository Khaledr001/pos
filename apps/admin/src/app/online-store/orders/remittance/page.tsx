"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowLeft, Download, HandCoins } from "lucide-react";
import type { CourierAccountView } from "@devsfleet/shared-types";
import { useAuth } from "@/lib/auth-context";
import { api, saveBlob } from "@/lib/api-client";
import { usePermission } from "@/lib/require-auth";
import { formatMoney } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Field, Loading, Notice, PageHeader, errorText } from "../../shared";

interface Row {
  shipmentId: string;
  orderId: string;
  orderNumber: string;
  courier: string;
  trackingNumber: string | null;
  deliveredAt: string | null;
  codAmount: string;
  codCollected: string | null;
  courierFee: string | null;
  currency: string | null;
  net: string;
  mismatch: boolean;
  remittedAt: string | null;
  remittanceRef: string | null;
}

interface Report {
  items: Row[];
  totals: { due: string; collected: string; fees: string; net: string };
}

/**
 * Cash on delivery, courier by courier: what each courier collected for the
 * shop, what it charged, and which parcels its payouts have covered. Tick the
 * parcels a payout covers and record its reference.
 */
export default function RemittancePage() {
  const { tokens } = useAuth();
  // Both hooks every render: `a && b` would skip the second hook whenever the first is false.
  const mayWriteOrders = usePermission("order:write");
  const mayWritePayments = usePermission("payment:write");
  const mayMark = mayWriteOrders && mayWritePayments;
  const auth = useMemo(() => ({ accessToken: tokens?.accessToken }), [tokens]);
  const [accounts, setAccounts] = useState<CourierAccountView[]>([]);
  const [accountId, setAccountId] = useState("");
  const [state, setState] = useState<"unremitted" | "remitted" | "all">("unremitted");
  const [report, setReport] = useState<Report | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [list, r] = await Promise.all([
        api.get<CourierAccountView[]>("/couriers/accounts", auth),
        api.get<Report>("/couriers/remittance", { ...auth, query: { state, accountId: accountId || undefined } }),
      ]);
      setAccounts(list);
      setReport(r);
      setPicked(new Set());
    } catch (err) {
      setError(errorText(err, "Failed to load the remittance report."));
    }
  }, [auth, state, accountId]);

  useEffect(() => {
    void load();
  }, [load]);

  const currency = report?.items[0]?.currency ?? undefined;
  const pickable = report?.items.filter((r) => !r.remittedAt) ?? [];
  const pickedTotal = (report?.items ?? []).filter((r) => picked.has(r.shipmentId)).reduce((sum, r) => sum + Number(r.net), 0);

  async function mark() {
    if (picked.size === 0 || !reference.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ marked: number }>("/couriers/remittance/mark", { shipmentIds: [...picked], reference: reference.trim() }, auth);
      setSuccess(`${r.marked} parcel(s) recorded as paid out under ${reference.trim()}.`);
      setReference("");
      void load();
    } catch (err) {
      setError(errorText(err, "Could not record the payout."));
    } finally {
      setBusy(false);
    }
  }

  function exportCsv() {
    if (!report) return;
    const header = ["Order", "Courier", "Tracking", "Delivered", "COD due", "COD collected", "Courier fee", "Net", "Paid out", "Payout ref"];
    const lines = report.items.map((r) => [r.orderNumber, r.courier, r.trackingNumber ?? "", r.deliveredAt ?? "", r.codAmount, r.codCollected ?? "", r.courierFee ?? "", r.net, r.remittedAt ?? "", r.remittanceRef ?? ""]);
    const csv = [header, ...lines].map((cols) => cols.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
    saveBlob(new Blob([csv], { type: "text/csv" }), `cod-remittance-${state}.csv`);
  }

  if (!report) return <Loading label="Loading the remittance report..." />;

  return (
    <div className="space-y-6">
      <PageHeader title="COD remittance" description="Cash couriers collected on delivery, what they charged, and which payouts have covered it.">
        <Button asChild variant="ghost" size="sm"><Link href="/online-store/orders"><ArrowLeft className="h-4 w-4" aria-hidden /> Online orders</Link></Button>
        <Button variant="outline" size="sm" onClick={exportCsv}><Download className="h-4 w-4" aria-hidden /> Export CSV</Button>
      </PageHeader>
      {success && <Notice kind="success" message={success} onClose={() => setSuccess(null)} />}
      {error && <Notice kind="error" message={error} onClose={() => setError(null)} />}

      <div className="flex flex-wrap items-end gap-3">
        <Field label="Courier account">
          <select className="h-9 rounded-md border border-input bg-background px-2 text-sm" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            <option value="">All</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
          </select>
        </Field>
        <div className="flex rounded-lg border border-border p-0.5" role="group" aria-label="Show">
          {(["unremitted", "remitted", "all"] as const).map((s) => (
            <button key={s} type="button" aria-pressed={state === s} onClick={() => setState(s)} className={`min-h-9 cursor-pointer rounded-md px-3 text-sm ${state === s ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}>
              {s === "unremitted" ? "Waiting for payout" : s === "remitted" ? "Paid out" : "All"}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
        {([["COD due", report.totals.due], ["Collected", report.totals.collected], ["Courier fees", report.totals.fees], ["Net to receive", report.totals.net]] as const).map(([label, value]) => (
          <Card key={label} className="p-4">
            <div className="text-xs text-muted-foreground">{label}</div>
            <div className="text-lg font-semibold tabular-nums">{formatMoney(value, { currency })}</div>
          </Card>
        ))}
      </div>

      {mayMark && state !== "remitted" && pickable.length > 0 && (
        <Card className="flex flex-wrap items-end gap-3 p-4">
          <HandCoins className="mb-2 h-5 w-5 text-muted-foreground" aria-hidden />
          <div className="min-w-56 flex-1">
            <Field label="Payout reference" hint="From the courier's payment statement or bank transfer.">
              <Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="e.g. SF-PAY-2026-11-28" />
            </Field>
          </div>
          <Button disabled={busy || picked.size === 0 || !reference.trim()} onClick={() => void mark()}>
            Record payout for {picked.size} parcel(s) · {formatMoney(pickedTotal.toFixed(2), { currency })}
          </Button>
        </Card>
      )}

      <Card className="overflow-x-auto p-0">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-border text-xs text-muted-foreground">
            <tr>
              {mayMark && state !== "remitted" && (
                <th className="px-3 py-2">
                  <input
                    type="checkbox"
                    aria-label="Select all waiting for payout"
                    className="h-4 w-4"
                    checked={pickable.length > 0 && pickable.every((r) => picked.has(r.shipmentId))}
                    onChange={(e) => setPicked(e.target.checked ? new Set(pickable.map((r) => r.shipmentId)) : new Set())}
                  />
                </th>
              )}
              <th className="px-3 py-2">Order</th>
              <th className="px-3 py-2">Courier</th>
              <th className="px-3 py-2">Delivered</th>
              <th className="px-3 py-2 text-right">COD due</th>
              <th className="px-3 py-2 text-right">Collected</th>
              <th className="px-3 py-2 text-right">Fee</th>
              <th className="px-3 py-2 text-right">Net</th>
              <th className="px-3 py-2">Payout</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {report.items.length === 0 && (
              <tr><td colSpan={9} className="px-3 py-8 text-center text-muted-foreground">Nothing here. Delivered courier parcels appear once the courier reports them.</td></tr>
            )}
            {report.items.map((r) => (
              <tr key={r.shipmentId}>
                {mayMark && state !== "remitted" && (
                  <td className="px-3 py-2">
                    {!r.remittedAt && (
                      <input
                        type="checkbox"
                        aria-label={`Include ${r.orderNumber}`}
                        className="h-4 w-4"
                        checked={picked.has(r.shipmentId)}
                        onChange={(e) => {
                          const next = new Set(picked);
                          if (e.target.checked) next.add(r.shipmentId);
                          else next.delete(r.shipmentId);
                          setPicked(next);
                        }}
                      />
                    )}
                  </td>
                )}
                <td className="px-3 py-2 font-mono">{r.orderNumber}</td>
                <td className="px-3 py-2">{r.courier}<div className="font-mono text-xs text-muted-foreground">{r.trackingNumber}</div></td>
                <td className="px-3 py-2 tabular-nums text-muted-foreground">{r.deliveredAt ? new Date(r.deliveredAt).toLocaleDateString("en-AE") : "—"}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatMoney(r.codAmount)}</td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {r.codCollected !== null ? formatMoney(r.codCollected) : "—"}
                  {r.mismatch && <AlertTriangle className="ml-1 inline h-3.5 w-3.5 text-warning" aria-label="Collected amount differs from what was due" />}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{r.courierFee !== null ? formatMoney(r.courierFee) : "—"}</td>
                <td className="px-3 py-2 text-right font-medium tabular-nums">{formatMoney(r.net)}</td>
                <td className="px-3 py-2 text-xs">{r.remittedAt ? `${new Date(r.remittedAt).toLocaleDateString("en-AE")} · ${r.remittanceRef}` : <span className="text-muted-foreground">Waiting</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
