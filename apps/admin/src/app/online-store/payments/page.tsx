"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, Banknote, CalendarClock, CreditCard, Layers, Search, Smartphone, X, type LucideIcon } from "lucide-react";
import {
  GATEWAY_COUNTRY_LABELS,
  PAYMENT_GATEWAY_CATALOG,
  PAYMENT_GATEWAY_KIND_LABELS,
  REGION_PRESETS,
  gatewayChargesIn,
  gatewayServesCountry,
  type PaymentGatewayCode,
  type PaymentGatewayDefinition,
  type PaymentGatewayKind,
  type StorefrontSettings,
} from "@devsfleet/shared-types";
import { useAuth } from "@/lib/auth-context";
import { api, getApiOrigin } from "@/lib/api-client";
import { usePermission } from "@/lib/require-auth";
import { useTenantSettings } from "@/lib/tenant-settings";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { SelectField } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { Loading, Notice, PageHeader, errorText } from "../shared";
import {
  BkashForm,
  CodForm,
  SslcommerzForm,
  StripeForm,
  type AdvanceVia,
  type BkashAccountView,
  type BkashCredentialsInput,
  type SslcommerzAccountView,
  type StripeAccountView,
} from "./gateway-forms";

interface Overview {
  planAllows: boolean;
  storefront: { id: string } | null;
  settings?: StorefrontSettings;
  paymentAccount?: StripeAccountView | null;
  bkashAccount?: BkashAccountView | null;
  sslcommerzAccount?: SslcommerzAccountView | null;
  sslcommerzReady?: boolean;
}

const KIND_ICONS: Record<PaymentGatewayKind, LucideIcon> = {
  cash: Banknote,
  card: CreditCard,
  wallet: Smartphone,
  aggregator: Layers,
  bnpl: CalendarClock,
};

interface GatewayState {
  connected: boolean;
  offered: boolean;
  status: { label: string; tone: "success" | "warning" | "outline" | "secondary" };
}

type StatusFilter = "all" | "offered" | "connected" | "not_connected" | "coming_soon";
const STATUS_FILTERS: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "Any status" },
  { value: "offered", label: "Offered at checkout" },
  { value: "connected", label: "Connected" },
  { value: "not_connected", label: "Not connected" },
  { value: "coming_soon", label: "Coming soon" },
];

interface Filters {
  q: string;
  country: string; // "all" | ISO code | "intl"
  kind: PaymentGatewayKind | "all";
  status: StatusFilter;
}
const NO_FILTERS: Filters = { q: "", country: "all", kind: "all", status: "all" };

/** Filters live in the address, so a filtered view can be shared and survives a reload. */
function readFilters(): Filters {
  if (typeof window === "undefined") return NO_FILTERS;
  const p = new URLSearchParams(window.location.search);
  const kind = p.get("type");
  const status = p.get("status");
  return {
    q: p.get("q") ?? "",
    country: p.get("country") ?? "all",
    kind: kind && kind in PAYMENT_GATEWAY_KIND_LABELS ? (kind as PaymentGatewayKind) : "all",
    status: STATUS_FILTERS.some((s) => s.value === status) ? (status as StatusFilter) : "all",
  };
}

function writeFilters(f: Filters) {
  const p = new URLSearchParams();
  if (f.q) p.set("q", f.q);
  if (f.country !== "all") p.set("country", f.country);
  if (f.kind !== "all") p.set("type", f.kind);
  if (f.status !== "all") p.set("status", f.status);
  const query = p.toString();
  window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
}

const countryName = (code: string) => GATEWAY_COUNTRY_LABELS[code] ?? REGION_PRESETS[code]?.label ?? code;

/**
 * Every way the shop can be paid. A business may sell in several countries,
 * so any gateway can be connected and switched on; its labels say where it
 * works and what it charges in, and the shop's own country only decides what
 * is listed first. Filters narrow the list; set-up lives in a dialog per
 * gateway; switches save at once and touch only their own checkout block.
 */
export default function PaymentsPage() {
  const { tokens } = useAuth();
  const auth = useMemo(() => ({ accessToken: tokens?.accessToken }), [tokens]);
  const mayWrite = usePermission("storefront:write");
  const maySettings = usePermission("settings:write");
  const canEdit = mayWrite && maySettings;
  const tenantSettings = useTenantSettings();
  const currency = tenantSettings.currency.base;

  const [overview, setOverview] = useState<Overview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [open, setOpen] = useState<PaymentGatewayCode | null>(null);
  const [filters, setFiltersState] = useState<Filters>(NO_FILTERS);

  useEffect(() => setFiltersState(readFilters()), []);
  const setFilters = (next: Filters) => {
    setFiltersState(next);
    writeFilters(next);
  };

  const load = useCallback(async () => {
    try {
      setOverview(await api.get<Overview>("/storefront-admin/settings", auth));
    } catch (err) {
      setError(errorText(err, "Failed to load the payment settings."));
    }
  }, [auth]);

  useEffect(() => {
    void load();
  }, [load]);

  /** True when the change went through, so a form only clears on success. */
  const run = useCallback(async (action: () => Promise<Overview>, done: string): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      setOverview(await action());
      setSuccess(done);
      return true;
    } catch (err) {
      setError(errorText(err, "That change was refused."));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  if (!overview) return error ? <Notice kind="error" message={error} onClose={() => setError(null)} /> : <Loading label="Loading payments..." />;
  if (!overview.storefront || !overview.settings) {
    return (
      <div className="space-y-6">
        <PageHeader title="Payments" description="How shoppers pay on your website." />
        <Card className="p-6 text-sm text-muted-foreground">Set up the online store first, in Settings.</Card>
      </div>
    );
  }

  const checkout = overview.settings.checkout;
  const home = overview.settings.region.country;

  const state = (code: PaymentGatewayCode): GatewayState => {
    switch (code) {
      case "cod":
        return { connected: true, offered: checkout.cod.enabled, status: { label: "No account needed", tone: "secondary" } };
      case "stripe": {
        const connected = !!overview.paymentAccount?.isActive;
        return { connected, offered: checkout.card.enabled, status: connected ? { label: "Connected", tone: "success" } : { label: "Not connected", tone: "outline" } };
      }
      case "bkash": {
        const account = overview.bkashAccount;
        const connected = !!account?.isActive;
        const status: GatewayState["status"] = !connected
          ? { label: "Not connected", tone: "outline" }
          : account!.mode === "sandbox"
            ? { label: "Connected · Sandbox", tone: "warning" }
            : { label: "Connected · Live", tone: "success" };
        return { connected, offered: checkout.bkash.enabled, status };
      }
      case "sslcommerz": {
        const account = overview.sslcommerzAccount;
        const connected = !!account?.isActive;
        const status: GatewayState["status"] = !connected
          ? { label: "Not connected", tone: "outline" }
          : account!.mode === "sandbox"
            ? { label: "Connected · Sandbox", tone: "warning" }
            : { label: "Connected · Live", tone: "success" };
        return { connected, offered: checkout.sslcommerz.enabled, status };
      }
      default:
        return { connected: false, offered: false, status: { label: "Coming soon", tone: "secondary" } };
    }
  };

  const setOffered = (code: PaymentGatewayCode, on: boolean) => {
    const name = PAYMENT_GATEWAY_CATALOG[code].name;
    const body =
      code === "cod"
        ? { checkout: { cod: { ...checkout.cod, enabled: on } } }
        : code === "stripe"
          ? { checkout: { card: { enabled: on } } }
          : code === "sslcommerz"
            ? { checkout: { sslcommerz: { enabled: on } } }
            : { checkout: { bkash: { enabled: on } } };
    void run(() => api.patch<Overview>("/storefront-admin/settings", body, auth), `${name} ${on ? "is now offered at checkout" : "is no longer offered"}.`);
  };

  const catalog = Object.values(PAYMENT_GATEWAY_CATALOG);
  // Offered first, then connected, then the shop's own country, then the rest; coming soon last.
  const rank = (g: PaymentGatewayDefinition) => {
    const s = state(g.code);
    if (!g.available) return 4;
    if (s.offered) return 0;
    if (g.needsAccount && s.connected) return 1;
    return gatewayServesCountry(g, home) ? 2 : 3;
  };
  const sorted = [...catalog].sort((a, b) => rank(a) - rank(b));

  const countryOptions = [
    ...new Set(catalog.flatMap((g) => (g.countries === "any" ? [] : g.countries))),
  ].sort((a, b) => (a === home ? -1 : b === home ? 1 : countryName(a).localeCompare(countryName(b))));
  const kinds = [...new Set(catalog.map((g) => g.kind))];

  const q = filters.q.trim().toLowerCase();
  const visible = sorted.filter((g) => {
    const s = state(g.code);
    if (filters.country === "intl" && g.countries !== "any") return false;
    if (filters.country !== "all" && filters.country !== "intl" && !gatewayServesCountry(g, filters.country)) return false;
    if (filters.kind !== "all" && g.kind !== filters.kind) return false;
    if (filters.status === "offered" && !(g.available && s.offered)) return false;
    if (filters.status === "connected" && !(g.available && g.needsAccount && s.connected)) return false;
    if (filters.status === "not_connected" && !(g.available && g.needsAccount && !s.connected)) return false;
    if (filters.status === "coming_soon" && g.available) return false;
    if (q) {
      const where = g.countries === "any" ? "international" : g.countries.map(countryName).join(" ");
      const haystack = `${g.name} ${g.offers} ${PAYMENT_GATEWAY_KIND_LABELS[g.kind]} ${where} ${g.currencies === "any" ? "" : g.currencies.join(" ")}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
  const filtered = filters.q !== "" || filters.country !== "all" || filters.kind !== "all" || filters.status !== "all";

  // What a shopper sees at checkout right now: switched on, able to take money, and charging in the shop's currency.
  const live = sorted.filter((g) => {
    const s = state(g.code);
    return g.available && s.offered && (!g.needsAccount || s.connected) && gatewayChargesIn(g, currency);
  });
  const advanceOn = checkout.cod.advance === "delivery" && live.some((g) => g.code === checkout.cod.advanceVia) && live.some((g) => g.code === "cod");
  // Gateways that could take the COD advance right now: connected and switched on.
  const advanceGateways = (["bkash", "sslcommerz"] as const).filter((g) => state(g).connected && state(g).offered);
  const openGateway = open ? PAYMENT_GATEWAY_CATALOG[open] : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Payments"
        description="How shoppers pay on your website. Connect any gateway your business has a merchant account with, in any country; each card says where it works and what it charges in."
      />
      {success && <Notice kind="success" message={success} onClose={() => setSuccess(null)} />}
      {error && <Notice kind="error" message={error} onClose={() => setError(null)} />}

      <Card className="space-y-2 p-4">
        <h2 className="text-sm font-semibold">Shoppers see at checkout</h2>
        {live.length === 0 ? (
          <p className="flex items-center gap-2 text-xs text-destructive">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
            No way to pay is switched on, so shoppers can&apos;t place orders. Switch one on below.
          </p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {live.map((g) => {
              const Icon = KIND_ICONS[g.kind];
              return (
                <li key={g.code} className="flex items-center gap-1.5 rounded-full border border-border px-3 py-1 text-xs">
                  <Icon className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
                  {g.code === "stripe" ? "Card, Apple Pay, Google Pay" : g.name}
                  {g.code === "cod" && advanceOn && (
                    <span className="text-muted-foreground">· delivery charge {checkout.cod.advanceVia === "bkash" ? "by bKash" : "online"} first</span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <p className="text-[11px] text-muted-foreground">Prices are in {currency}; a gateway that can&apos;t charge in {currency} is never shown to shoppers.</p>
      </Card>

      <section aria-labelledby="gateway-list" className="space-y-4">
        <h2 id="gateway-list" className="sr-only">
          Payment gateways
        </h2>

        <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3 lg:flex-row lg:items-end">
          <div className="relative flex-1">
            <label htmlFor="gateway-search" className="mb-1.5 block text-xs font-medium">
              Search gateways
            </label>
            <Search className="pointer-events-none absolute bottom-2.5 left-3 h-4 w-4 text-muted-foreground" aria-hidden />
            <Input
              id="gateway-search"
              type="search"
              value={filters.q}
              placeholder="Name, country, currency…"
              className="pl-9"
              onChange={(e) => setFilters({ ...filters, q: e.target.value })}
            />
          </div>
          <div className="lg:w-56">
            <label htmlFor="gateway-country" className="mb-1.5 block text-xs font-medium">
              Country
            </label>
            <SelectField
              id="gateway-country"
              size="sm"
              label="Country"
              value={filters.country}
              onValueChange={(v) => setFilters({ ...filters, country: v || "all" })}
              options={[
                { value: "all", label: "All countries" },
                { value: "intl", label: "International" },
                ...countryOptions.map((c) => ({ value: c, label: c === home ? `${countryName(c)} (your shop)` : countryName(c) })),
              ]}
            />
          </div>
          <div className="lg:w-52">
            <label htmlFor="gateway-status" className="mb-1.5 block text-xs font-medium">
              Status
            </label>
            <SelectField
              id="gateway-status"
              size="sm"
              label="Status"
              value={filters.status}
              onValueChange={(v) => setFilters({ ...filters, status: (v as StatusFilter) || "all" })}
              options={STATUS_FILTERS}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Gateway type">
          {(["all", ...kinds] as const).map((k) => {
            const active = filters.kind === k;
            return (
              <button
                key={k}
                type="button"
                aria-pressed={active}
                onClick={() => setFilters({ ...filters, kind: k })}
                className={cn(
                  "min-h-9 cursor-pointer rounded-full border px-3.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2",
                  active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background text-foreground hover:bg-muted",
                )}
              >
                {k === "all" ? "All types" : PAYMENT_GATEWAY_KIND_LABELS[k]}
              </button>
            );
          })}
          <span role="status" aria-atomic="true" className="ml-auto text-xs text-muted-foreground">
            {visible.length === catalog.length ? `${catalog.length} gateways` : `${visible.length} of ${catalog.length} gateways`}
          </span>
          {filtered && (
            <Button size="sm" variant="ghost" onClick={() => setFilters(NO_FILTERS)}>
              <X className="h-3.5 w-3.5" aria-hidden /> Clear filters
            </Button>
          )}
        </div>

        {visible.length === 0 ? (
          <Card className="flex flex-col items-center gap-3 p-8 text-center">
            <p className="text-sm font-medium">No gateway matches these filters</p>
            <p className="max-w-md text-xs text-muted-foreground">
              Try another country or type, or search by currency (BDT, AED) or by what shoppers pay with (wallet, card, instalments).
            </p>
            <Button size="sm" variant="outline" onClick={() => setFilters(NO_FILTERS)}>
              Clear filters
            </Button>
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {visible.map((g) => (
              <GatewayCard
                key={g.code}
                gateway={g}
                state={state(g.code)}
                home={home}
                currency={currency}
                canEdit={canEdit}
                busy={busy}
                onToggle={(on) => setOffered(g.code, on)}
                onOpen={() => setOpen(g.code)}
              />
            ))}
          </div>
        )}
      </section>

      <Dialog open={!!openGateway} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          {openGateway && (
            <>
              <DialogHeader>
                <DialogTitle>{openGateway.name}</DialogTitle>
                <DialogDescription>{openGateway.offers}.</DialogDescription>
              </DialogHeader>
              {openGateway.code === "stripe" && (
                <StripeForm
                  account={overview.paymentAccount ?? null}
                  webhookUrl={overview.paymentAccount ? `${getApiOrigin()}/api/v1${overview.paymentAccount.webhookPath}` : null}
                  busy={busy || !canEdit}
                  onConnect={(input) => run(() => api.put<Overview>("/storefront-admin/settings/payment-account", input, auth), "Stripe connected. Switch it on to offer cards.")}
                  onDisconnect={() => void run(() => api.delete<Overview>("/storefront-admin/settings/payment-account", auth), "Stripe disconnected.")}
                />
              )}
              {openGateway.code === "bkash" && (
                <BkashForm
                  account={overview.bkashAccount ?? null}
                  currency={currency}
                  busy={busy || !canEdit}
                  onSave={(input: BkashCredentialsInput) =>
                    run(() => api.put<Overview>("/storefront-admin/settings/payment-account/bkash", input, auth), "bKash account saved. Test the connection to check it.")
                  }
                  onTest={() =>
                    void (async () => {
                      setBusy(true);
                      try {
                        const result = await api.post<{ ok: boolean; message: string }>("/storefront-admin/settings/payment-account/bkash/test", {}, auth);
                        await load();
                        if (result.ok) setSuccess(result.message);
                        else setError(result.message);
                      } catch (err) {
                        setError(errorText(err, "The test could not run."));
                      } finally {
                        setBusy(false);
                      }
                    })()
                  }
                  onDisconnect={() => void run(() => api.delete<Overview>("/storefront-admin/settings/payment-account/bkash", auth), "bKash disconnected.")}
                />
              )}
              {openGateway.code === "sslcommerz" && (
                <SslcommerzForm
                  account={overview.sslcommerzAccount ?? null}
                  currency={currency}
                  ready={overview.sslcommerzReady !== false}
                  busy={busy || !canEdit}
                  onSave={(input) =>
                    run(() => api.put<Overview>("/storefront-admin/settings/payment-account/sslcommerz", input, auth), "SSLCommerz store saved. Test the connection to check it.")
                  }
                  onTest={() =>
                    void (async () => {
                      setBusy(true);
                      try {
                        const result = await api.post<{ ok: boolean; message: string }>("/storefront-admin/settings/payment-account/sslcommerz/test", {}, auth);
                        await load();
                        if (result.ok) setSuccess(result.message);
                        else setError(result.message);
                      } catch (err) {
                        setError(errorText(err, "The test could not run."));
                      } finally {
                        setBusy(false);
                      }
                    })()
                  }
                  onDisconnect={() => void run(() => api.delete<Overview>("/storefront-admin/settings/payment-account/sslcommerz", auth), "SSLCommerz disconnected.")}
                />
              )}
              {openGateway.code === "cod" && (
                <CodForm
                  maxTotal={checkout.cod.maxTotal}
                  advance={checkout.cod.advance === "delivery"}
                  advanceVia={checkout.cod.advanceVia as AdvanceVia}
                  usable={advanceGateways}
                  taxLabel={tenantSettings.tax.label}
                  busy={busy || !canEdit}
                  onSave={({ maxTotal, advance, advanceVia }) =>
                    run(
                      () =>
                        api.patch<Overview>(
                          "/storefront-admin/settings",
                          { checkout: { cod: { ...checkout.cod, maxTotal, advance: advance ? "delivery" : "off", advanceVia } } },
                          auth,
                        ),
                      "Cash on delivery saved.",
                    )
                  }
                />
              )}
              {!openGateway.available && <p className="text-sm text-muted-foreground">{openGateway.name} is on the way. It will appear here, ready to connect, once it is built.</p>}
              {!canEdit && openGateway.available && <p className="text-xs text-muted-foreground">You can look, but changing payments needs the settings permission.</p>}
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function GatewayCard({
  gateway,
  state,
  home,
  currency,
  canEdit,
  busy,
  onToggle,
  onOpen,
}: {
  gateway: PaymentGatewayDefinition;
  state: GatewayState;
  /** The shop's own country, marked on the card's country labels. */
  home: string;
  /** What the shop sells in; a gateway that can't charge in it is flagged. */
  currency: string;
  canEdit: boolean;
  busy: boolean;
  onToggle: (on: boolean) => void;
  onOpen: () => void;
}) {
  const Icon = KIND_ICONS[gateway.kind];
  const countries = gateway.countries === "any" ? null : gateway.countries;
  const needsConnect = gateway.needsAccount && !state.connected;
  // Turning off is always allowed; turning on needs a working account.
  const toggleDisabled = !canEdit || busy || !gateway.available || (needsConnect && !state.offered);
  const wrongCurrency = gateway.available && !gatewayChargesIn(gateway, currency);
  const noAccountsHome = gateway.excludes?.includes(home);
  const switchId = `offer-${gateway.code}`;

  // Not faded when unavailable: its "Coming soon" badge says so, and faded
  // text falls under AA contrast.
  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-secondary">
            <Icon className="h-4.5 w-4.5 text-foreground" aria-hidden />
          </span>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold leading-tight">{gateway.name}</h3>
            <p className="text-[11px] text-muted-foreground">{PAYMENT_GATEWAY_KIND_LABELS[gateway.kind]}</p>
          </div>
        </div>
        <Badge variant={gateway.available ? state.status.tone : "secondary"} className="shrink-0 whitespace-nowrap">
          {gateway.available ? state.status.label : "Coming soon"}
        </Badge>
      </div>

      <ul className="flex flex-wrap gap-1.5" aria-label="Where it works">
        {countries === null ? (
          <li>
            <Badge variant="outline" className="font-normal">International</Badge>
          </li>
        ) : (
          countries.map((c) => (
            <li key={c}>
              <Badge variant="outline" className={cn("font-normal", c === home && "border-primary/40 bg-primary/5 text-foreground")}>
                {countryName(c)}
                {c === home && <span className="sr-only"> (your shop&apos;s country)</span>}
              </Badge>
            </li>
          ))
        )}
        {gateway.currencies !== "any" && (
          <li>
            <Badge variant="outline" className="font-normal">
              {gateway.currencies.join(" · ")}
            </Badge>
          </li>
        )}
      </ul>

      <p className="flex-1 text-xs text-muted-foreground">{gateway.offers}.</p>

      {wrongCurrency && (
        <p className="flex items-start gap-1.5 text-[11px] text-warning">
          <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
          Charges in {(gateway.currencies as readonly string[]).join(" or ")} only. This shop sells in {currency}, so shoppers won&apos;t see it here.
        </p>
      )}
      {noAccountsHome && gateway.available && (
        <p className="text-[11px] text-muted-foreground">Doesn&apos;t open accounts for businesses in {countryName(home)}; connect an account your business holds elsewhere.</p>
      )}

      <div className="flex items-center justify-between gap-3 border-t border-border pt-3">
        {gateway.available ? (
          <div className="flex items-center gap-2">
            <button
              id={switchId}
              type="button"
              role="switch"
              aria-checked={state.offered}
              disabled={toggleDisabled}
              onClick={() => onToggle(!state.offered)}
              className={cn(
                "relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50",
                state.offered ? "bg-primary" : "bg-input",
              )}
            >
              <span className={cn("pointer-events-none block h-5 w-5 rounded-full bg-background shadow transition-transform duration-150 motion-reduce:transition-none", state.offered ? "translate-x-5" : "translate-x-0")} />
            </button>
            <label htmlFor={switchId} className={cn("text-xs", toggleDisabled ? "text-muted-foreground" : "cursor-pointer")}>
              {needsConnect && !state.offered ? "Connect to offer it" : "Offer at checkout"}
            </label>
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">Not available yet</span>
        )}
        {gateway.available && (
          <Button size="sm" variant={needsConnect ? "default" : "outline"} onClick={onOpen}>
            {needsConnect ? "Connect" : "Settings"}
          </Button>
        )}
      </div>
    </Card>
  );
}
