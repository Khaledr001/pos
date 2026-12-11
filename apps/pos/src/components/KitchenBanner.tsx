import { ChefHat, RotateCw } from "lucide-react";
import { useEffect, useState } from "react";
import { hasBridge, type KitchenStatus } from "../lib/pos-data.js";
import { useRestaurant } from "../store/terminal-config.js";
import { Select } from "./Select.js";

const POLL_MS = 3000;

/**
 * A kitchen printer that is down must be impossible to miss: the food isn't
 * being cooked, and nobody in the kitchen knows. So the banner sits above
 * every screen, names the station and the number of orders stuck behind it,
 * and offers the two things a cashier can actually do — try again, or send
 * the tickets to a printer that works.
 *
 * Tickets still waiting on their first attempt don't show: a healthy queue
 * prints them within seconds.
 */
export function KitchenBanner() {
  const restaurant = useRestaurant();
  const [status, setStatus] = useState<KitchenStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const enabled = !!restaurant && hasBridge();

  useEffect(() => {
    if (!enabled) {
      setStatus(null);
      return;
    }
    let cancelled = false;
    const load = () =>
      window.devsfleet.kitchen
        .status()
        .then((next) => !cancelled && setStatus(next))
        .catch(() => undefined);
    void load();
    const timer = setInterval(load, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [enabled]);

  if (!enabled || !status) return null;

  const known = new Set(status.stations.map((s) => s.code));
  const stuck = status.waiting.filter((w) => w.failing || !known.has(w.stationCode));
  if (stuck.length === 0) return null;

  const act = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setMessage(null);
    try {
      await fn();
      setMessage(done);
      setStatus(await window.devsfleet.kitchen.status());
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "That didn't work.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div role="alert" className="border-b border-signal-red/40 bg-signal-red/10 px-4 py-2 text-sm text-pos-text">
      {stuck.map((w) => {
        const name = w.stationName ?? w.stationCode;
        const tickets = `${w.count} ticket${w.count === 1 ? "" : "s"} waiting`;
        const others = status.stations.filter((s) => s.code !== w.stationCode && s.printerAddress);
        return (
          <div key={w.stationCode} className="flex flex-wrap items-center gap-3 py-1">
            <ChefHat className="size-5 shrink-0 text-signal-red" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="font-semibold">
                {known.has(w.stationCode)
                  ? `${name} printer not responding — ${tickets}`
                  : `No "${w.stationCode}" kitchen station at this branch — ${tickets}`}
              </p>
              {w.lastError && known.has(w.stationCode) && (
                <p className="truncate text-xs text-pos-text-3" title={w.lastError}>
                  {w.lastError}
                </p>
              )}
            </div>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => void act(() => window.devsfleet.kitchen.retry(), "Retrying now…")}
            >
              <RotateCw className="size-4" aria-hidden />
              Retry
            </button>
            {others.length > 0 && (
              <Select<string>
                size="sm"
                value=""
                placeholder="Send to…"
                aria-label={`Send ${name} tickets to another station`}
                disabled={busy}
                options={others.map((s) => ({ value: s.code, label: s.name }))}
                onChange={(to) =>
                  void act(
                    () => window.devsfleet.kitchen.reroute(w.stationCode, to),
                    `Sent to ${others.find((s) => s.code === to)?.name ?? to}.`,
                  )
                }
              />
            )}
          </div>
        );
      })}
      {message && <p className="pt-1 text-xs text-pos-text-3">{message}</p>}
    </div>
  );
}
