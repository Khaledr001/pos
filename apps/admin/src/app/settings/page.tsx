"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ShieldCheck, Coins, Save, CheckCircle2, AlertCircle, Receipt, ScanLine } from "lucide-react";
import { hasPermission, type Permission, type TenantSettings } from "@devsfleet/shared-types";
import { DEFAULT_TENANT_SETTINGS } from "@devsfleet/shared-types";
import { useAuth } from "@/lib/auth-context";
import { api } from "@/lib/api-client";
import { invalidateTenantSettings } from "@/lib/tenant-settings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import Link from "next/link";
import { isValidTrn } from "@/lib/einvoice";
import { BusinessTypeCard } from "./business-type";

interface TenantResponse {
  id: string;
  name: string;
  slug: string;
  settings: TenantSettings;
}

export default function SettingsPage() {
  const { tokens, user } = useAuth();
  const canWrite = hasPermission((user?.permissions ?? []) as Permission[], "settings:write");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [tenantName, setTenantName] = useState("");
  const [tenantSlug, setTenantSlug] = useState("");
  const [currencyBase, setCurrencyBase] = useState(DEFAULT_TENANT_SETTINGS.currency.base);

  const [legalName, setLegalName] = useState("");
  const [trn, setTrn] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [address, setAddress] = useState("");

  const [taxEnabled, setTaxEnabled] = useState(DEFAULT_TENANT_SETTINGS.tax.enabled);
  const [taxLabel, setTaxLabel] = useState(DEFAULT_TENANT_SETTINGS.tax.label);
  const [taxRate, setTaxRate] = useState(DEFAULT_TENANT_SETTINGS.tax.defaultRate);

  const [enforceCreditLimit, setEnforceCreditLimit] = useState(
    DEFAULT_TENANT_SETTINGS.sales.enforceCreditLimit,
  );
  const [enforceFloorPrice, setEnforceFloorPrice] = useState(
    DEFAULT_TENANT_SETTINGS.sales.enforceFloorPrice,
  );
  const [maxDiscountPercent, setMaxDiscountPercent] = useState(
    DEFAULT_TENANT_SETTINGS.sales.maxDiscountPercent,
  );
  const [quotationValidityDays, setQuotationValidityDays] = useState(
    DEFAULT_TENANT_SETTINGS.sales.quotationValidityDays,
  );

  const [invoiceScanEnabled, setInvoiceScanEnabled] = useState(DEFAULT_TENANT_SETTINGS.invoiceScan.enabled);

  const fetchSettings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const tenant = await api.get<TenantResponse>("/tenant", { accessToken: tokens?.accessToken });
      setTenantName(tenant.name);
      setTenantSlug(tenant.slug);
      setCurrencyBase(tenant.settings.currency.base);
      setLegalName(tenant.settings.legalName ?? "");
      setTrn(tenant.settings.trn ?? "");
      setPhone(tenant.settings.phone ?? "");
      setEmail(tenant.settings.email ?? "");
      setAddress((tenant.settings.addressLines ?? []).join("\n"));
      setTaxEnabled(tenant.settings.tax.enabled);
      setTaxLabel(tenant.settings.tax.label);
      setTaxRate(tenant.settings.tax.defaultRate);
      setEnforceCreditLimit(tenant.settings.sales.enforceCreditLimit);
      setEnforceFloorPrice(tenant.settings.sales.enforceFloorPrice);
      setMaxDiscountPercent(tenant.settings.sales.maxDiscountPercent);
      setQuotationValidityDays(tenant.settings.sales.quotationValidityDays);
      setInvoiceScanEnabled(tenant.settings.invoiceScan.enabled);
    } catch (err: any) {
      setError(err?.message || "Failed to load settings from the API.");
    } finally {
      setLoading(false);
    }
  }, [tokens]);

  useEffect(() => {
    void fetchSettings();
  }, [fetchSettings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await api.patch(
        "/tenant/settings",
        {
          legalName: legalName || undefined,
          trn: trn || undefined,
          phone: phone || undefined,
          email: email || undefined,
          // One line per row, blanks dropped — the invoice letterhead prints
          // these verbatim, and an empty line there reads as a layout bug.
          addressLines: address
            .split("\n")
            .map((line) => line.trim())
            .filter(Boolean),
          tax: { enabled: taxEnabled, label: taxLabel, defaultRate: taxRate },
          sales: {
            enforceCreditLimit,
            enforceFloorPrice,
            maxDiscountPercent,
            quotationValidityDays,
          },
          invoiceScan: { enabled: invoiceScanEnabled },
        },
        { accessToken: tokens?.accessToken },
      );
      invalidateTenantSettings();
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (err: any) {
      setError(err?.message || "Failed to save settings.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Business &amp; tax</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">
          What kind of business you run, your profile, tax and sales policy.
        </p>
      </div>

      <BusinessTypeCard canWrite={canWrite} />

      {saved && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-success animate-fade-in-up">
          <CheckCircle2 className="h-4 w-4" />
          <span>Settings saved.</span>
        </div>
      )}
      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="py-16 text-center text-sm text-muted-foreground">
          <div className="h-6 w-6 mx-auto mb-3 rounded-full border-2 border-primary border-t-transparent animate-spin" />
          Loading settings...
        </div>
      ) : (
        <form onSubmit={handleSave} className="space-y-6">
          <Card>
            <CardHeader className="pb-4">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-raised text-foreground shadow-raised">
                  <ShieldCheck className="h-4 w-4" />
                </div>
                <div>
                  <CardTitle className="text-sm">Business & Tenant Profile</CardTitle>
                  <CardDescription className="text-[11px]">
                    {tenantName} · <span className="font-mono">{tenantSlug}</span>
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="settings-legal-name-shown-on" className="block text-xs font-medium text-foreground mb-1.5">
                    Legal Name (shown on invoices)
                  </label>
                  <Input id="settings-legal-name-shown-on" value={legalName} onChange={(e) => setLegalName(e.target.value)} />
                </div>
                <div>
                  <label htmlFor="settings-tax-registration-number-trn" className="block text-xs font-medium text-foreground mb-1.5">
                    Tax Registration Number (TRN)
                  </label>
                  <Input id="settings-tax-registration-number-trn" value={trn} onChange={(e) => setTrn(e.target.value)} className="font-mono" aria-invalid={trn.trim() !== "" && !isValidTrn(trn)} />
                  <p className={trn.trim() !== "" && !isValidTrn(trn) ? "mt-1 text-[11px] text-destructive" : "mt-1 text-[11px] text-muted-foreground"}>
                    {trn.trim() !== "" && !isValidTrn(trn)
                      ? "A UAE TRN is 15 digits starting with 1."
                      : <>Needed for e-invoicing — set it up under <Link href="/settings/einvoicing" className="text-primary-text underline underline-offset-2 decoration-primary-text/40 hover:decoration-primary-text">E-invoicing</Link>.</>}
                  </p>
                </div>
                <div>
                  <label htmlFor="settings-phone" className="block text-xs font-medium text-foreground mb-1.5">Phone</label>
                  <Input id="settings-phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
                </div>
                <div>
                  <label htmlFor="settings-email" className="block text-xs font-medium text-foreground mb-1.5">Email</label>
                  <Input id="settings-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="settings-address-one-line-per" className="block text-xs font-medium text-foreground mb-1.5">
                    Address (one line per row)
                  </label>
                  <textarea id="settings-address-one-line-per"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    rows={2}
                    placeholder={"Shop 4, Al Wahda Street\nSharjah, UAE"}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  />
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-4">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-raised text-foreground shadow-raised">
                  <Coins className="h-4 w-4" />
                </div>
                <div>
                  <CardTitle className="text-sm">Currency & Taxation Rules</CardTitle>
                  <CardDescription className="text-[11px]">Financial configuration</CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="settings-base-currency" className="block text-xs font-medium text-foreground mb-1.5">
                    Base Currency
                  </label>
                  <Input id="settings-base-currency" value={currencyBase} disabled className="font-mono bg-secondary/50" />
                  <p className="mt-1.5 text-[11px] text-muted-foreground">
                    Set once, at signup — every stored amount is already in this currency.
                  </p>
                </div>
                <div>
                  <label htmlFor="settings-tax-label" className="block text-xs font-medium text-foreground mb-1.5">
                    Tax Label
                  </label>
                  <Input id="settings-tax-label" value={taxLabel} onChange={(e) => setTaxLabel(e.target.value)} placeholder="VAT" />
                </div>
                <div>
                  <label htmlFor="settings-default-rate" className="block text-xs font-medium text-foreground mb-1.5">
                    Default Rate (%)
                  </label>
                  <Input id="settings-default-rate"
                    type="number"
                    min="0"
                    max="100"
                    step="0.01"
                    value={taxRate}
                    onChange={(e) => setTaxRate(Number(e.target.value))}
                  />
                </div>
                <div className="flex items-center gap-2 pt-6">
                  <input
                    id="tax-enabled"
                    type="checkbox"
                    checked={taxEnabled}
                    onChange={(e) => setTaxEnabled(e.target.checked)}
                    className="h-4 w-4 rounded border-input"
                  />
                  <label htmlFor="tax-enabled" className="text-xs text-foreground">
                    Tax is charged on sales
                  </label>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-4">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-raised text-foreground shadow-raised">
                  <Receipt className="h-4 w-4" />
                </div>
                <div>
                  <CardTitle className="text-sm">Sales Policy</CardTitle>
                  <CardDescription className="text-[11px]">
                    Enforced server-side, not just at the till
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="settings-max-discount-without-approval" className="block text-xs font-medium text-foreground mb-1.5">
                    Max discount without approval (%)
                  </label>
                  <Input id="settings-max-discount-without-approval"
                    type="number"
                    min="0"
                    max="100"
                    value={maxDiscountPercent}
                    onChange={(e) => setMaxDiscountPercent(Number(e.target.value))}
                  />
                </div>
                <div>
                  <label htmlFor="settings-quotation-validity-days" className="block text-xs font-medium text-foreground mb-1.5">
                    Quotation validity (days)
                  </label>
                  <Input id="settings-quotation-validity-days"
                    type="number"
                    min="1"
                    max="365"
                    value={quotationValidityDays}
                    onChange={(e) => setQuotationValidityDays(Number(e.target.value))}
                  />
                </div>
                <div className="flex items-center gap-2">
                  <input
                    id="enforce-credit"
                    type="checkbox"
                    checked={enforceCreditLimit}
                    onChange={(e) => setEnforceCreditLimit(e.target.checked)}
                    className="h-4 w-4 rounded border-input"
                  />
                  <label htmlFor="enforce-credit" className="text-xs text-foreground">
                    Block a sale past a customer&apos;s credit limit
                  </label>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    id="enforce-floor"
                    type="checkbox"
                    checked={enforceFloorPrice}
                    onChange={(e) => setEnforceFloorPrice(e.target.checked)}
                    className="h-4 w-4 rounded border-input"
                  />
                  <label htmlFor="enforce-floor" className="text-xs text-foreground">
                    Block selling below floor price without approval
                  </label>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-4">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-raised text-foreground shadow-raised">
                  <ScanLine className="h-4 w-4" />
                </div>
                <div>
                  <CardTitle className="text-sm">Scan invoice</CardTitle>
                  <CardDescription className="text-[11px]">
                    Photograph a paper invoice to receive stock or record a sale
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex items-start gap-2">
                <input
                  id="invoice-scan-enabled"
                  type="checkbox"
                  checked={invoiceScanEnabled}
                  onChange={(e) => setInvoiceScanEnabled(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-input"
                />
                <label htmlFor="invoice-scan-enabled" className="text-xs text-foreground">
                  Let staff scan paper invoices
                </label>
              </div>
              <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                Invoice photos are sent to DeepSeek, an AI service based in China, to read the lines. They can show
                supplier and customer names and prices. Every line is checked by a person before stock or money
                moves, and photos of discarded scans are deleted straight away.
              </p>
            </CardContent>
          </Card>

          <div className="flex justify-end">
            <Button type="submit" disabled={saving} className="gradient-brand border-0 shadow-lg shadow-primary/20">
              <Save className="h-4 w-4" />
              {saving ? "Saving..." : "Save Settings"}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
