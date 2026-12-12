"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Copy, KeyRound, Plug, Power, Star, Trash2, Truck } from "lucide-react";
import type { CourierAccountView, CourierCapabilities, CourierCredentialField, CourierPickup } from "@devsfleet/shared-types";
import { useAuth } from "@/lib/auth-context";
import { api, getApiOrigin } from "@/lib/api-client";
import { usePermission } from "@/lib/require-auth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Field, Loading, Notice, PageHeader, errorText } from "../../online-store/shared";

interface CatalogEntry {
  code: string;
  name: string;
  country: string;
  currency: string;
  available: boolean;
  credentials: CourierCredentialField[];
  capabilities: CourierCapabilities;
  setupHint: string;
}

interface Zone { code: string; name: string }
interface Branch { id: string; name: string }

const EMPTY_PICKUP: CourierPickup = { contactName: "", phone: "", address: "", zone: "", area: "", city: "" };

type Form = {
  id?: string;
  courier: string;
  label: string;
  mode: "sandbox" | "live";
  branchId: string;
  isDefault: boolean;
  pickup: CourierPickup;
  externalStoreId: string;
  credentials: Record<string, string>;
};

/**
 * Settings → Couriers: the delivery companies this business books parcels
 * with. Credentials are write-only (the server never sends them back); a
 * courier that calls us back gets a webhook address and a secret, shown once,
 * to paste into its panel. One account per pickup point.
 */
export default function CouriersSettingsPage() {
  const { tokens } = useAuth();
  const mayWrite = usePermission("settings:write");
  const auth = useMemo(() => ({ accessToken: tokens?.accessToken }), [tokens]);

  const [catalog, setCatalog] = useState<{ country: string | null; couriers: CatalogEntry[] } | null>(null);
  const [accounts, setAccounts] = useState<CourierAccountView[]>([]);
  const [zones, setZones] = useState<Zone[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [secret, setSecret] = useState<{ label: string; secret: string; url: string | null } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [cat, list, store, br] = await Promise.all([
        api.get<{ country: string | null; couriers: CatalogEntry[] }>("/couriers/catalog", auth),
        api.get<CourierAccountView[]>("/couriers/accounts", auth),
        api.get<{ settings?: { region?: { zones?: Zone[] } } }>("/storefront-admin/settings", auth).catch(() => null),
        api.get<{ items: Branch[] }>("/branches", { ...auth, query: { limit: 200 } }).catch(() => ({ items: [] as Branch[] })),
      ]);
      setCatalog(cat);
      setAccounts(list);
      setZones(store?.settings?.region?.zones ?? []);
      setBranches(br.items);
    } catch (err) {
      setError(errorText(err, "Failed to load couriers."));
    } finally {
      setLoading(false);
    }
  }, [auth]);

  useEffect(() => {
    void load();
  }, [load]);

  const byCode = useMemo(() => new Map((catalog?.couriers ?? []).map((c) => [c.code, c])), [catalog]);
  // The shop's own country first; the test courier everywhere; the rest under "other countries".
  const offered = (catalog?.couriers ?? []).filter((c) => c.country === "any" || !catalog?.country || c.country === catalog.country);
  const elsewhere = (catalog?.couriers ?? []).filter((c) => !offered.includes(c));
  const webhookUrl = (path: string | null) => (path ? `${getApiOrigin()}/api/v1${path}` : null);

  function startConnect(code: string) {
    const c = byCode.get(code);
    if (!c) return;
    setForm({
      courier: code,
      label: accounts.some((a) => a.courier === code) ? `${c.name} — ${branches[0]?.name ?? "second pickup"}` : c.name,
      mode: code === "sandbox" ? "sandbox" : "live",
      branchId: branches.length === 1 ? branches[0]!.id : "",
      isDefault: accounts.length === 0,
      pickup: { ...EMPTY_PICKUP, zone: zones[0]?.code ?? "" },
      externalStoreId: "",
      credentials: {},
    });
  }

  function startEdit(a: CourierAccountView) {
    setForm({
      id: a.id,
      courier: a.courier,
      label: a.label,
      mode: a.mode,
      branchId: a.branchId ?? "",
      isDefault: a.isDefault,
      pickup: a.pickup ?? { ...EMPTY_PICKUP, zone: zones[0]?.code ?? "" },
      externalStoreId: a.externalStoreId ?? "",
      credentials: {},
    });
  }

  async function save() {
    if (!form) return;
    const c = byCode.get(form.courier);
    const needsPickup = form.courier !== "sandbox";
    const pickup = needsPickup && form.pickup.contactName.trim() ? { ...form.pickup, area: form.pickup.area || undefined, city: form.pickup.city || undefined } : null;
    const credentials = Object.fromEntries(Object.entries(form.credentials).filter(([, v]) => v.trim()));
    const body = {
      label: form.label.trim(),
      mode: form.mode,
      branchId: form.branchId || null,
      isDefault: form.isDefault,
      pickup,
      externalStoreId: form.externalStoreId.trim() || null,
      ...(Object.keys(credentials).length ? { credentials } : {}),
    };
    setBusy("save");
    setError(null);
    try {
      if (form.id) {
        await api.patch(`/couriers/accounts/${form.id}`, body, auth);
        setSuccess(`${form.label} saved.`);
      } else {
        const created = await api.post<{ account: CourierAccountView; webhookSecret: string | null }>("/couriers/accounts", { courier: form.courier, ...body }, auth);
        setSuccess(`${c?.name ?? "Courier"} connected.`);
        if (created.webhookSecret) setSecret({ label: created.account.label, secret: created.webhookSecret, url: webhookUrl(created.account.webhookPath) });
      }
      setForm(null);
      void load();
    } catch (err) {
      setError(errorText(err, "Could not save the courier account."));
    } finally {
      setBusy(null);
    }
  }

  async function test(a: CourierAccountView) {
    setBusy(`test:${a.id}`);
    try {
      const r = await api.post<{ ok: boolean; message: string }>(`/couriers/accounts/${a.id}/test`, {}, auth);
      if (r.ok) setSuccess(`${a.label}: ${r.message}`);
      else setError(`${a.label}: ${r.message}`);
      void load();
    } catch (err) {
      setError(errorText(err, "The test failed."));
    } finally {
      setBusy(null);
    }
  }

  async function patch(a: CourierAccountView, body: Record<string, unknown>, done: string) {
    setBusy(`patch:${a.id}`);
    try {
      await api.patch(`/couriers/accounts/${a.id}`, body, auth);
      setSuccess(done);
      void load();
    } catch (err) {
      setError(errorText(err, "That change was refused."));
    } finally {
      setBusy(null);
    }
  }

  async function remove(a: CourierAccountView) {
    if (!window.confirm(`Remove ${a.label}? Parcels already delivered keep their history.`)) return;
    setBusy(`remove:${a.id}`);
    try {
      await api.delete(`/couriers/accounts/${a.id}`, auth);
      setSuccess(`${a.label} removed.`);
      void load();
    } catch (err) {
      setError(errorText(err, "Could not remove it."));
    } finally {
      setBusy(null);
    }
  }

  async function regenerate(a: CourierAccountView) {
    if (a.hasWebhookSecret && !window.confirm("Make a new webhook secret? The old one stops working at once; paste the new one into the courier's panel.")) return;
    setBusy(`secret:${a.id}`);
    try {
      const r = await api.post<{ webhookSecret: string }>(`/couriers/accounts/${a.id}/webhook-secret`, {}, auth);
      setSecret({ label: a.label, secret: r.webhookSecret, url: webhookUrl(a.webhookPath) });
      void load();
    } catch (err) {
      setError(errorText(err, "Could not make a new secret."));
    } finally {
      setBusy(null);
    }
  }

  if (loading && !catalog) return <Loading label="Loading couriers..." />;

  const formDef = form ? byCode.get(form.courier) : undefined;

  return (
    <div className="space-y-6">
      <PageHeader title="Couriers" description="Delivery companies you book parcels with. Bookings are made from each online order; their status updates arrive here automatically." />
      {success && <Notice kind="success" message={success} onClose={() => setSuccess(null)} />}
      {error && !form && <Notice kind="error" message={error} onClose={() => setError(null)} />}

      <section aria-labelledby="connected-heading" className="space-y-3">
        <h2 id="connected-heading" className="text-base font-semibold">Connected</h2>
        {accounts.length === 0 && <Card className="p-5 text-sm text-muted-foreground">No courier connected yet. Start with the test courier to try the whole flow, then connect your real one below.</Card>}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {accounts.map((a) => {
            const c = byCode.get(a.courier);
            const url = webhookUrl(a.webhookPath);
            return (
              <Card key={a.id} className="space-y-3 p-5">
                <div className="flex flex-wrap items-center gap-2">
                  <Truck className="h-4 w-4 text-muted-foreground" aria-hidden />
                  <h3 className="font-semibold">{a.label}</h3>
                  <span className="text-sm text-muted-foreground">{c?.name}</span>
                  {a.mode === "sandbox" && a.courier !== "sandbox" && <Badge variant="secondary">Sandbox</Badge>}
                  {a.isDefault && <Badge><Star className="mr-1 h-3 w-3" aria-hidden /> Default</Badge>}
                  {!a.isActive && <Badge variant="secondary">Switched off</Badge>}
                </div>
                <dl className="grid grid-cols-1 gap-1 text-xs sm:grid-cols-[8rem_1fr]">
                  <dt className="text-muted-foreground">Pickup</dt>
                  <dd>{a.pickup ? `${a.pickup.contactName}, ${a.pickup.address}` : a.courier === "sandbox" ? "Not needed" : <span className="text-warning">Not set: add it before booking</span>}</dd>
                  <dt className="text-muted-foreground">Branch</dt>
                  <dd>{branches.find((b) => b.id === a.branchId)?.name ?? "Any"}</dd>
                  {(c?.credentials.length ?? 0) > 0 && (
                    <>
                      <dt className="text-muted-foreground">API keys</dt>
                      <dd>{a.credentialsSet.length === c!.credentials.length ? "Saved" : `${a.credentialsSet.length} of ${c!.credentials.length} saved`}</dd>
                    </>
                  )}
                  {url && (
                    <>
                      <dt className="text-muted-foreground">Webhook</dt>
                      <dd className="min-w-0">
                        <span className="break-all font-mono">{url}</span>
                        <button type="button" aria-label="Copy webhook address" className="ml-1 inline-flex cursor-pointer align-middle text-muted-foreground hover:text-foreground" onClick={() => void navigator.clipboard.writeText(url)}><Copy className="h-3.5 w-3.5" /></button>
                        {!a.hasWebhookSecret && <span className="block text-warning">No secret yet: make one below.</span>}
                      </dd>
                    </>
                  )}
                  <dt className="text-muted-foreground">Last test</dt>
                  <dd>{a.lastTestAt ? <span className={a.lastTestOk ? "text-success" : "text-destructive"}>{a.lastTestOk ? "Worked" : "Failed"}: {a.lastTestMessage}</span> : "Not tested"}</dd>
                </dl>
                {mayWrite && (
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void test(a)}><Plug className="h-3.5 w-3.5" aria-hidden /> Test</Button>
                    <Button size="sm" variant="outline" onClick={() => startEdit(a)}>Edit</Button>
                    {url && <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void regenerate(a)}><KeyRound className="h-3.5 w-3.5" aria-hidden /> {a.hasWebhookSecret ? "New secret" : "Make secret"}</Button>}
                    {!a.isDefault && a.isActive && <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => void patch(a, { isDefault: true }, `${a.label} is now the default.`)}>Make default</Button>}
                    <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => void patch(a, { isActive: !a.isActive }, `${a.label} switched ${a.isActive ? "off" : "on"}.`)}><Power className="h-3.5 w-3.5" aria-hidden /> {a.isActive ? "Switch off" : "Switch on"}</Button>
                    <Button size="sm" variant="ghost" className="text-destructive" disabled={busy !== null} onClick={() => void remove(a)}><Trash2 className="h-3.5 w-3.5" aria-hidden /> Remove</Button>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      </section>

      <section aria-labelledby="connect-heading" className="space-y-3">
        <h2 id="connect-heading" className="text-base font-semibold">Connect a courier</h2>
        <CourierGrid couriers={offered} mayWrite={mayWrite} onConnect={startConnect} />
        {elsewhere.length > 0 && (
          <details>
            <summary className="cursor-pointer text-sm text-muted-foreground">Couriers in other countries</summary>
            <div className="mt-3"><CourierGrid couriers={elsewhere} mayWrite={mayWrite} onConnect={startConnect} /></div>
          </details>
        )}
      </section>

      <Dialog open={!!form} onOpenChange={(o) => !o && setForm(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          {form && formDef && (
            <>
              <DialogHeader>
                <DialogTitle>{form.id ? `Edit ${form.label}` : `Connect ${formDef.name}`}</DialogTitle>
                <DialogDescription>{formDef.setupHint}</DialogDescription>
              </DialogHeader>
              {error && <Notice kind="error" message={error} onClose={() => setError(null)} />}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Name"><Input maxLength={100} value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} /></Field>
                <Field label="Ships from branch" hint="Orders from this branch use this account first.">
                  <select className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm" value={form.branchId} onChange={(e) => setForm({ ...form, branchId: e.target.value })}>
                    <option value="">Any branch</option>
                    {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                </Field>
                {form.courier !== "sandbox" && (
                  <Field label="Environment" hint="Sandbox uses the courier's test system; nothing is really collected.">
                    <select className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm" value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value as Form["mode"] })}>
                      <option value="live">Live</option>
                      <option value="sandbox">Sandbox (test)</option>
                    </select>
                  </Field>
                )}
                <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" className="h-4 w-4" checked={form.isDefault} onChange={(e) => setForm({ ...form, isDefault: e.target.checked })} /> Use by default</label>
              </div>

              {formDef.credentials.length > 0 && (
                <fieldset className="space-y-3 rounded-lg border border-border p-3">
                  <legend className="px-1 text-sm font-medium">API credentials</legend>
                  {form.id && <p className="text-xs text-muted-foreground">Saved credentials are never shown. Leave a field empty to keep it; type to replace it.</p>}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {formDef.credentials.map((f) => (
                      <Field key={f.key} label={f.label} hint={f.hint}>
                        <Input
                          type={f.secret ? "password" : "text"}
                          autoComplete="off"
                          placeholder={form.id ? "Unchanged" : ""}
                          value={form.credentials[f.key] ?? ""}
                          onChange={(e) => setForm({ ...form, credentials: { ...form.credentials, [f.key]: e.target.value } })}
                        />
                      </Field>
                    ))}
                  </div>
                </fieldset>
              )}

              {form.courier !== "sandbox" && (
                <fieldset className="space-y-3 rounded-lg border border-border p-3">
                  <legend className="px-1 text-sm font-medium">Pickup</legend>
                  <p className="text-xs text-muted-foreground">Where the courier collects parcels, and who to call.</p>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Field label="Contact name"><Input value={form.pickup.contactName} onChange={(e) => setForm({ ...form, pickup: { ...form.pickup, contactName: e.target.value } })} /></Field>
                    <Field label="Phone"><Input inputMode="tel" value={form.pickup.phone} onChange={(e) => setForm({ ...form, pickup: { ...form.pickup, phone: e.target.value } })} /></Field>
                    <div className="sm:col-span-2"><Field label="Address"><Input value={form.pickup.address} onChange={(e) => setForm({ ...form, pickup: { ...form.pickup, address: e.target.value } })} /></Field></div>
                    <Field label="Zone">
                      <select className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm" value={form.pickup.zone} onChange={(e) => setForm({ ...form, pickup: { ...form.pickup, zone: e.target.value } })}>
                        {zones.map((z) => <option key={z.code} value={z.code}>{z.name}</option>)}
                      </select>
                    </Field>
                    <Field label="Area"><Input value={form.pickup.area ?? ""} onChange={(e) => setForm({ ...form, pickup: { ...form.pickup, area: e.target.value } })} /></Field>
                    {formDef.capabilities.locations !== "none" && (
                      <Field label="Courier's store ID" hint="The pickup store you registered with the courier.">
                        <Input value={form.externalStoreId} onChange={(e) => setForm({ ...form, externalStoreId: e.target.value })} />
                      </Field>
                    )}
                  </div>
                </fieldset>
              )}

              <DialogFooter>
                <Button variant="outline" onClick={() => setForm(null)}>Cancel</Button>
                <Button disabled={busy !== null || !form.label.trim()} onClick={() => void save()}>{busy === "save" ? "Saving…" : form.id ? "Save" : "Connect"}</Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!secret} onOpenChange={(o) => !o && setSecret(null)}>
        <DialogContent className="sm:max-w-lg">
          {secret && (
            <>
              <DialogHeader>
                <DialogTitle>Webhook for {secret.label}</DialogTitle>
                <DialogDescription>Paste both into the courier's panel. The secret is shown only now; make a new one if you lose it.</DialogDescription>
              </DialogHeader>
              <div className="space-y-3 text-sm">
                {secret.url && <CopyRow label="Webhook address" value={secret.url} />}
                <CopyRow label="Secret" value={secret.secret} />
              </div>
              <DialogFooter><Button onClick={() => setSecret(null)}><Check className="h-4 w-4" aria-hidden /> Done</Button></DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function CourierGrid({ couriers, mayWrite, onConnect }: { couriers: CatalogEntry[]; mayWrite: boolean; onConnect: (code: string) => void }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {couriers.map((c) => (
        <Card key={c.code} className="flex flex-col gap-2 p-4">
          <div className="flex items-center gap-2">
            <h3 className="font-semibold">{c.name}</h3>
            {c.country !== "any" && <Badge variant="outline">{c.country === "BD" ? "Bangladesh" : c.country === "AE" ? "UAE" : c.country}</Badge>}
            {!c.available && <Badge variant="secondary">Coming soon</Badge>}
          </div>
          <p className="text-xs text-muted-foreground">
            {[c.capabilities.webhooks ? "Live status updates" : "Status checked regularly", c.capabilities.label ? "Labels" : null, c.capabilities.quote ? "Price quotes" : null, "Cash on delivery"].filter(Boolean).join(" · ")}
          </p>
          {mayWrite && (
            <Button className="mt-auto self-start" size="sm" variant={c.available ? "default" : "outline"} disabled={!c.available} onClick={() => onConnect(c.code)}>
              {c.available ? "Connect" : "Not available yet"}
            </Button>
          )}
        </Card>
      ))}
    </div>
  );
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <div className="mb-1 text-xs font-medium">{label}</div>
      <div className="flex items-center gap-2 rounded-md bg-muted p-2">
        <code className="min-w-0 flex-1 break-all text-xs">{value}</code>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            void navigator.clipboard.writeText(value);
            setCopied(true);
          }}
        >
          {copied ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />} {copied ? "Copied" : "Copy"}
        </Button>
      </div>
    </div>
  );
}
