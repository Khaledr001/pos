"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertCircle, CheckCircle2, Percent, Save, UtensilsCrossed } from "lucide-react";
import { hasPermission, ORDER_TYPES, type OrderType, type Permission, type RestaurantSettings } from "@devsfleet/shared-types";
import { useAuth } from "@/lib/auth-context";
import { api } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SelectField } from "@/components/ui/select";
import { setKnownRestaurantState, type RestaurantSettingsView } from "@/app/restaurant/restaurant-state";

const ORDER_TYPE_LABEL: Record<OrderType, string> = {
  dine_in: "Dine in",
  takeaway: "Takeaway",
  delivery: "Delivery",
};

/**
 * Switching the restaurant module on, and the money rules every till follows:
 * which order types it offers, the service charge, and tips. The tills pick
 * a change up on their next sync.
 */
export default function RestaurantSettingsPage() {
  const { user } = useAuth();
  const canWrite = hasPermission((user?.permissions ?? []) as Permission[], "settings:write");

  const [view, setView] = useState<RestaurantSettingsView | null>(null);
  const [form, setForm] = useState<RestaurantSettings | null>(null);
  const [percentText, setPercentText] = useState("0");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const apply = useCallback((next: RestaurantSettingsView) => {
    setView(next);
    setForm(next.settings);
    setPercentText(String(next.settings.serviceCharge.percent));
    setKnownRestaurantState({ planIncludes: next.planIncludes, active: next.active, retailTools: next.settings.retailTools });
  }, []);

  useEffect(() => {
    api
      .get<RestaurantSettingsView>("/restaurant/settings")
      .then(apply)
      .catch((err: Error) => setError(err.message || "Could not load the restaurant settings."))
      .finally(() => setLoading(false));
  }, [apply]);

  function patch(next: Partial<RestaurantSettings>) {
    setForm((f) => (f ? { ...f, ...next } : f));
    setSaved(false);
  }
  function patchCharge(next: Partial<RestaurantSettings["serviceCharge"]>) {
    setForm((f) => (f ? { ...f, serviceCharge: { ...f.serviceCharge, ...next } } : f));
    setSaved(false);
  }
  function toggleIn(list: OrderType[], type: OrderType): OrderType[] {
    return list.includes(type) ? list.filter((t) => t !== type) : ORDER_TYPES.filter((t) => t === type || list.includes(t));
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    const percent = Number(percentText);
    if (!Number.isFinite(percent) || percent < 0 || percent > 30) {
      setError("The service charge is a percentage between 0 and 30.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const next = await api.patch<RestaurantSettingsView>("/restaurant/settings", {
        enabled: form.enabled,
        orderTypes: form.orderTypes,
        defaultOrderType: form.defaultOrderType,
        serviceCharge: { ...form.serviceCharge, percent },
        tipsEnabled: form.tipsEnabled,
        retailTools: form.retailTools,
      });
      apply(next);
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the restaurant settings.");
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="py-16 text-center text-sm text-muted-foreground">
        <div className="mx-auto mb-3 h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
        Loading restaurant settings...
      </div>
    );
  }

  const disabled = !canWrite || saving;

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Restaurant</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">
          Order types, dish options, a service charge and tips at the till. Switching it off hides it again and keeps
          everything you set up.
        </p>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive" role="alert">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {saved && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-600 dark:text-emerald-400" role="status">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>Saved. Each till picks it up on its next sync.</span>
        </div>
      )}

      {view && !view.planIncludes ? (
        <Card>
          <CardContent className="py-6 text-sm text-muted-foreground">
            Your plan doesn&rsquo;t include the restaurant module. Upgrade to Pro to switch it on.
          </CardContent>
        </Card>
      ) : form ? (
        <form onSubmit={save} className="space-y-6">
          <Card>
            <CardHeader className="pb-4">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-linear-to-br from-orange-500 to-rose-600 text-white">
                  <UtensilsCrossed className="h-4 w-4" />
                </div>
                <div>
                  <CardTitle className="text-sm">Restaurant mode</CardTitle>
                  <CardDescription className="text-[11px]">
                    {view?.active ? "On. The tills show order types, options and the service charge." : "Off. The tills work as a shop."}
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-5">
              <label className="flex items-center gap-2.5 text-sm font-medium">
                <input
                  type="checkbox"
                  className="h-4 w-4"
                  checked={form.enabled}
                  disabled={disabled}
                  onChange={(e) => patch({ enabled: e.target.checked })}
                />
                Use restaurant mode
              </label>

              <fieldset disabled={disabled} className="space-y-2">
                <legend className="mb-1.5 text-xs font-medium text-foreground">Order types the till offers</legend>
                <div className="flex flex-wrap gap-4">
                  {ORDER_TYPES.map((type) => (
                    <label key={type} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        className="h-4 w-4"
                        checked={form.orderTypes.includes(type)}
                        // The last one stays: a till must offer something.
                        disabled={form.orderTypes.length === 1 && form.orderTypes.includes(type)}
                        onChange={() => {
                          const orderTypes = toggleIn(form.orderTypes, type);
                          patch({
                            orderTypes,
                            defaultOrderType: orderTypes.includes(form.defaultOrderType) ? form.defaultOrderType : orderTypes[0]!,
                          });
                        }}
                      />
                      {ORDER_TYPE_LABEL[type]}
                    </label>
                  ))}
                </div>
              </fieldset>

              <div className="max-w-xs">
                <label htmlFor="default-order-type" className="mb-1.5 block text-xs font-medium text-foreground">
                  A new bill starts as
                </label>
                <SelectField
                  id="default-order-type"
                  size="sm"
                  disabled={disabled}
                  value={form.defaultOrderType}
                  onValueChange={(v) => patch({ defaultOrderType: v as OrderType })}
                  options={form.orderTypes.map((t) => ({ value: t, label: ORDER_TYPE_LABEL[t] }))}
                />
              </div>

              <label className="flex items-center gap-2.5 text-sm">
                <input
                  type="checkbox"
                  className="h-4 w-4"
                  checked={form.tipsEnabled}
                  disabled={disabled}
                  onChange={(e) => patch({ tipsEnabled: e.target.checked })}
                />
                Let customers add a tip when paying
              </label>
              <p className="-mt-3 pl-6.5 text-[11px] text-muted-foreground">
                A tip is paid on top of the bill, carries no VAT and isn&rsquo;t counted as sales. Cash tips are counted in the drawer.
              </p>

              <label className="flex items-center gap-2.5 text-sm">
                <input
                  type="checkbox"
                  className="h-4 w-4"
                  checked={form.retailTools}
                  disabled={disabled}
                  onChange={(e) => patch({ retailTools: e.target.checked })}
                />
                We also run a shop: keep the retail tools
              </label>
              <p className="-mt-3 pl-6.5 text-[11px] text-muted-foreground">
                Off: quotations, serial numbers, brands, image review, trade accounts, website quotes and stock alerts, and parcel
                couriers are hidden from the menus and the tills, and products are called menu items. Nothing is deleted;
                tick this to bring them back.
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-4">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-linear-to-br from-amber-500 to-orange-600 text-white">
                  <Percent className="h-4 w-4" />
                </div>
                <div>
                  <CardTitle className="text-sm">Service charge</CardTitle>
                  <CardDescription className="text-[11px]">
                    Added to the bill after discounts. Waiving it at the till needs a manager.
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-5">
              <fieldset disabled={disabled} className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="sc-percent" className="mb-1.5 block text-xs font-medium text-foreground">
                    Percentage (0 for none)
                  </label>
                  <Input
                    id="sc-percent"
                    inputMode="decimal"
                    value={percentText}
                    onChange={(e) => {
                      setPercentText(e.target.value);
                      setSaved(false);
                    }}
                    className="font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="sc-covers" className="mb-1.5 block text-xs font-medium text-foreground">
                    Only for parties of at least
                  </label>
                  <Input
                    id="sc-covers"
                    type="number"
                    min={0}
                    max={100}
                    value={form.serviceCharge.minCovers}
                    onChange={(e) => patchCharge({ minCovers: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}
                    className="font-mono"
                  />
                  <p className="mt-1 text-[11px] text-muted-foreground">0 means every bill. The till asks for the number of guests.</p>
                </div>
              </fieldset>

              <fieldset disabled={disabled}>
                <legend className="mb-1.5 text-xs font-medium text-foreground">Charged on</legend>
                <div className="flex flex-wrap gap-4">
                  {ORDER_TYPES.map((type) => (
                    <label key={type} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        className="h-4 w-4"
                        checked={form.serviceCharge.orderTypes.includes(type)}
                        onChange={() => patchCharge({ orderTypes: toggleIn(form.serviceCharge.orderTypes, type) })}
                      />
                      {ORDER_TYPE_LABEL[type]}
                    </label>
                  ))}
                </div>
              </fieldset>

              <label className="flex items-center gap-2.5 text-sm">
                <input
                  type="checkbox"
                  className="h-4 w-4"
                  checked={form.serviceCharge.taxable}
                  disabled={disabled}
                  onChange={(e) => patchCharge({ taxable: e.target.checked })}
                />
                Charge VAT on the service charge (UAE: yes)
              </label>
            </CardContent>
          </Card>

          {view?.active && (
            <p className="text-xs text-muted-foreground">
              Set up the choices for your dishes (sides, extras, sauces) in{" "}
              <Link href="/restaurant/modifiers" className="text-primary hover:underline">
                Menu Options
              </Link>
              .
            </p>
          )}

          {canWrite && (
            <div className="flex justify-end">
              <Button type="submit" disabled={saving}>
                <Save className="h-4 w-4" />
                {saving ? "Saving..." : "Save"}
              </Button>
            </div>
          )}
        </form>
      ) : null}
    </div>
  );
}
