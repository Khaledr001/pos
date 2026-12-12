"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertCircle, Check, Store, Utensils, UtensilsCrossed } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { setKnownRestaurantState, type RestaurantSettingsView } from "@/app/restaurant/restaurant-state";

type BusinessType = "shop" | "restaurant" | "both";

const TYPES: Array<{ value: BusinessType; label: string; detail: string; icon: typeof Store }> = [
  {
    value: "shop",
    label: "Shop",
    detail: "Products, quotations, serial numbers, brands, trade accounts and parcel couriers.",
    icon: Store,
  },
  {
    value: "restaurant",
    label: "Restaurant or café",
    detail: "Tables, kitchen printers, menu options and recipes. Shop-only tools are hidden.",
    icon: Utensils,
  },
  {
    value: "both",
    label: "Shop and restaurant",
    detail: "Everything from both, for a business that sells over a counter and serves tables.",
    icon: UtensilsCrossed,
  },
];

/**
 * The two stored switches behind one choice: `restaurant.enabled` turns the
 * module on, `retailTools` keeps the shop screens beside it.
 */
function typeOf(view: RestaurantSettingsView): BusinessType {
  if (!view.active) return "shop";
  return view.settings.retailTools ? "both" : "restaurant";
}

const PATCH: Record<BusinessType, { enabled: boolean; retailTools?: boolean }> = {
  shop: { enabled: false },
  restaurant: { enabled: true, retailTools: false },
  both: { enabled: true, retailTools: true },
};

/**
 * Which kind of business this is, chosen once. It decides which menus, screens
 * and till features everyone sees. Saved on its own, apart from the form below,
 * because it changes the whole admin and every till rather than one policy.
 */
export function BusinessTypeCard({ canWrite }: { canWrite: boolean }) {
  const [view, setView] = useState<RestaurantSettingsView | null>(null);
  const [choice, setChoice] = useState<BusinessType>("shop");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  function apply(next: RestaurantSettingsView) {
    setView(next);
    setChoice(typeOf(next));
    setKnownRestaurantState({ planIncludes: next.planIncludes, active: next.active, retailTools: next.settings.retailTools });
  }

  useEffect(() => {
    api
      .get<RestaurantSettingsView>("/restaurant/settings")
      .then(apply)
      .catch((err: Error) => setError(err.message || "Could not load the business type."));
  }, []);

  const current = view ? typeOf(view) : null;
  const dirty = current !== null && choice !== current;

  async function save() {
    setSaving(true);
    setError(null);
    try {
      apply(await api.patch<RestaurantSettingsView>("/restaurant/settings", PATCH[choice]));
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the business type.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader className="pb-4">
        <CardTitle className="text-sm">Business type</CardTitle>
        <CardDescription className="text-[12px]">
          Decides which menus and till features your team sees. Switching later keeps everything you set up.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div role="radiogroup" aria-label="Business type" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {TYPES.map((t) => {
            const needsPlan = t.value !== "shop" && view !== null && !view.planIncludes;
            const selected = choice === t.value;
            const Icon = t.icon;
            return (
              <label
                key={t.value}
                className={cn(
                  "relative flex cursor-pointer flex-col gap-2 rounded-2xl p-4 ring-1 ring-inset ring-border transition-[box-shadow,background-color]",
                  "has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-primary/50",
                  selected ? "bg-primary-tint ring-2 ring-primary" : "hover:bg-muted/40",
                  (needsPlan || !canWrite || !view) && "cursor-not-allowed",
                  needsPlan && "opacity-60",
                )}
              >
                <input
                  type="radio"
                  name="business-type"
                  value={t.value}
                  checked={selected}
                  disabled={needsPlan || !canWrite || !view || saving}
                  onChange={() => {
                    setChoice(t.value);
                    setSaved(false);
                  }}
                  className="sr-only"
                />
                <span className="flex items-center justify-between">
                  <span
                    className={cn(
                      "flex h-9 w-9 items-center justify-center rounded-[10px]",
                      selected ? "bg-primary text-primary-foreground" : "bg-sunken text-foreground",
                    )}
                  >
                    <Icon className="h-4 w-4" aria-hidden />
                  </span>
                  {selected && <Check className="h-4 w-4 text-primary-text" aria-hidden />}
                </span>
                <span className="text-sm font-semibold text-foreground">{t.label}</span>
                <span className="text-xs leading-relaxed text-muted-foreground">{t.detail}</span>
                {needsPlan && <span className="text-[11px] font-medium text-muted-foreground">Needs the Pro plan</span>}
              </label>
            );
          })}
        </div>

        {error && (
          <p role="alert" className="flex items-center gap-2 text-xs text-destructive">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {error}
          </p>
        )}

        {(dirty || saved) && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-sunken px-4 py-3">
            <p className="text-xs text-muted-foreground" role="status">
              {dirty
                ? "Each till switches over on its next sync."
                : current === "shop"
                  ? "Saved. The restaurant screens are hidden."
                  : (
                    <>
                      Saved. Set up order types, the service charge and tips in{" "}
                      <Link href="/settings/restaurant" className="font-medium text-primary-text hover:underline">
                        Restaurant settings
                      </Link>
                      .
                    </>
                  )}
            </p>
            {dirty && (
              <div className="flex gap-2">
                <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => setChoice(current!)}>
                  Cancel
                </Button>
                <Button type="button" size="sm" disabled={saving} onClick={save}>
                  {saving ? "Saving..." : "Save business type"}
                </Button>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
