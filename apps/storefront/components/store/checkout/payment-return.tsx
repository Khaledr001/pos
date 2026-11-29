"use client";

import type { PaymentReturnResult } from "@devsfleet/storefront-client";
import { Loader2 } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { FormError } from "@/components/ui/field";
import { api, errorMessage } from "@/lib/api-browser";

/**
 * The shopper is back from bKash. The address bar says how it went, but only
 * the shop's server, asking bKash itself, decides whether the order is paid.
 */
export function PaymentReturn({ order }: { order: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const paymentId = params.get("paymentID") ?? params.get("paymentId") ?? "";
  const status = params.get("status") ?? "";
  const [result, setResult] = useState<PaymentReturnResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sent = useRef(false);

  const confirm = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<PaymentReturnResult>(`/payments/return/${encodeURIComponent(order)}`, { paymentId, status });
      if (r.state === "paid") {
        router.replace(`/checkout/success?order=${encodeURIComponent(order)}`);
        return;
      }
      setResult(r);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }, [order, paymentId, status, router]);

  useEffect(() => {
    // Once: the server is idempotent, but a second request would only make the shopper wait twice.
    if (sent.current || !paymentId) return;
    sent.current = true;
    void confirm();
  }, [confirm, paymentId]);

  const retry = async () => {
    setBusy(true);
    setError(null);
    try {
      const { url } = await api.post<{ url: string }>("/payments/retry", { order });
      window.location.assign(url);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  const waiting = !result && !error && !!paymentId;
  return (
    <div className="mx-auto max-w-md px-4 py-16">
      <div className="rounded-[var(--radius-panel)] border border-galv bg-paper p-6" aria-live="polite">
        {waiting && (
          <>
            <Loader2 className="size-8 animate-spin text-steel motion-reduce:animate-none" aria-hidden />
            <h1 className="mt-3 text-3xl">Confirming your bKash payment</h1>
            <p className="mt-2 text-steel">This takes a few seconds. Please keep this page open.</p>
          </>
        )}
        {!paymentId && (
          <>
            <h1 className="text-3xl">Payment not found</h1>
            <p className="mt-2 text-steel">This link has no bKash payment on it.</p>
          </>
        )}
        {result?.state === "pending" && (
          <>
            <h1 className="text-3xl">Still confirming</h1>
            <p className="mt-2 text-steel">{result.message} If money left your account, the order goes through on its own within a few minutes.</p>
            <div className="mt-5 flex flex-wrap gap-3">
              <Button onClick={() => void confirm()} loading={busy}>
                Check again
              </Button>
              <ButtonLink href={`/track/${order}`} variant="secondary">
                Track the order
              </ButtonLink>
            </div>
          </>
        )}
        {result?.state === "failed" && (
          <>
            <h1 className="text-3xl">Payment not completed</h1>
            <p className="mt-2 text-steel">{result.message} Your order is kept for a little while, so you can try again.</p>
            <div className="mt-5 flex flex-wrap gap-3">
              <Button onClick={() => void retry()} loading={busy}>
                Try bKash again
              </Button>
              <ButtonLink href="/" variant="secondary">
                Back to the shop
              </ButtonLink>
            </div>
          </>
        )}
        {result?.state === "expired" && (
          <>
            <h1 className="text-3xl">This order has closed</h1>
            <p className="mt-2 text-steel">{result.message}</p>
            <div className="mt-5">
              <ButtonLink href="/">Back to the shop</ButtonLink>
            </div>
          </>
        )}
        {error && (
          <div className="mt-4 space-y-3">
            <FormError message={error} />
            <Button variant="secondary" onClick={() => void confirm()} loading={busy}>
              Try again
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
