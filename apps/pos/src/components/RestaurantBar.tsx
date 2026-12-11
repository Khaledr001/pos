import { ORDER_TYPES, type OrderType } from "@devsfleet/shared-types";
import { Minus, Plus, Users } from "lucide-react";
import { useState } from "react";
import { useAuth } from "../store/auth.js";
import { effectiveOrderType, expectedServiceCharge, useCart } from "../store/cart.js";
import { useRestaurant, useTerminalConfig } from "../store/terminal-config.js";
import { ManagerOverrideDialog } from "./ManagerOverrideDialog.js";

export const ORDER_TYPE_LABEL: Record<OrderType, string> = {
  dine_in: "Dine in",
  takeaway: "Takeaway",
  delivery: "Delivery",
};

/**
 * The restaurant part of the bill: what kind of order it is, how many guests,
 * and the service charge. Renders nothing while the module is off, so a retail
 * till's bill is exactly what it was.
 */
export function RestaurantBar() {
  const restaurant = useRestaurant();
  const cart = useCart();
  const config = useTerminalConfig();
  const can = useAuth((s) => s.can);
  const [approving, setApproving] = useState(false);

  if (!restaurant) return null;

  const orderType = effectiveOrderType(cart, config);
  const offered = ORDER_TYPES.filter((type) => restaurant.orderTypes.includes(type));

  return (
    <div className="space-y-2 border-b border-(--pos-border) p-2.5">
      {offered.length > 1 && (
        <div role="radiogroup" aria-label="Order type" className="grid grid-flow-col gap-1 rounded-xl bg-(--pos-raised) p-1">
          {offered.map((type) => (
            <button
              key={type}
              type="button"
              role="radio"
              aria-checked={orderType === type}
              onClick={() => cart.setOrderType(type)}
              className={[
                "min-h-9 cursor-pointer rounded-lg px-2 text-xs font-bold transition-colors",
                orderType === type
                  ? "bg-(--pos-accent) text-black shadow-xs"
                  : "text-(--pos-text-2) hover:bg-(--pos-hover) hover:text-(--pos-text)",
              ].join(" ")}
            >
              {ORDER_TYPE_LABEL[type]}
            </button>
          ))}
        </div>
      )}

      {orderType === "dine_in" && (
        <div className="flex items-center justify-between gap-2 px-1">
          <span className="flex items-center gap-1.5 text-xs font-semibold text-(--pos-text-2)">
            <Users className="size-3.5 text-(--pos-accent)" aria-hidden />
            Guests
          </span>
          <div className="flex items-center overflow-hidden rounded-md border border-(--pos-border) bg-(--pos-raised)">
            <button
              type="button"
              aria-label="One guest fewer"
              onClick={() => cart.setCovers((cart.covers ?? 1) - 1)}
              className="px-2.5 py-1.5 text-(--pos-text-3) hover:text-(--pos-text)"
            >
              <Minus className="size-3" />
            </button>
            <input
              value={cart.covers ?? ""}
              onChange={(e) => cart.setCovers(Number(e.target.value.replace(/\D/g, "")) || null)}
              inputMode="numeric"
              placeholder="–"
              aria-label="Number of guests"
              className="num w-9 border-0 bg-transparent text-center text-xs font-bold focus:outline-none"
            />
            <button
              type="button"
              aria-label="One guest more"
              onClick={() => cart.setCovers((cart.covers ?? 0) + 1)}
              className="px-2.5 py-1.5 text-(--pos-text-3) hover:text-(--pos-text)"
            >
              <Plus className="size-3" />
            </button>
          </div>
        </div>
      )}

      <ManagerOverrideDialog
        open={approving}
        requiredPermission="restaurant:waive_service_charge"
        onClose={() => setApproving(false)}
        onSuccess={(_manager, grant) => {
          cart.addOverrideGrant(grant);
          cart.setServiceChargeWaived(true);
          setApproving(false);
        }}
      />

      <WaiveHandle
        due={expectedServiceCharge(cart, config) > 0}
        waived={cart.serviceChargeWaived}
        onWaive={() => (can("restaurant:waive_service_charge") ? cart.setServiceChargeWaived(true) : setApproving(true))}
        onRestore={() => cart.setServiceChargeWaived(false)}
      />
    </div>
  );
}

/**
 * Waiving costs the business money, so it takes the cashier's own permission
 * or a manager's PIN; putting the charge back never does.
 */
function WaiveHandle({
  due,
  waived,
  onWaive,
  onRestore,
}: {
  due: boolean;
  waived: boolean;
  onWaive: () => void;
  onRestore: () => void;
}) {
  if (!due) return null;
  return (
    <div className="flex items-center justify-between gap-2 px-1 text-xs">
      <span className={waived ? "font-semibold text-signal-amber" : "text-(--pos-text-3)"}>
        {waived ? "Service charge waived" : "Service charge applies"}
      </span>
      <button
        type="button"
        onClick={waived ? onRestore : onWaive}
        className="cursor-pointer rounded-md px-2 py-1 font-semibold text-(--pos-accent) underline-offset-2 hover:underline"
      >
        {waived ? "Restore" : "Waive"}
      </button>
    </div>
  );
}
