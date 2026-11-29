"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { FormError } from "@/components/ui/field";
import { api, errorMessage } from "@/lib/api-browser";

type Decision = "approve" | "cancel" | "insufficient";

/** Stands in for bKash's own payment page in development. No money moves. */
export function DevBkash({ reference, amount }: { reference: string; amount: string }) {
  const [busy, setBusy] = useState<Decision | null>(null);
  const [error, setError] = useState<string | null>(null);

  const decide = async (decision: Decision) => {
    setBusy(decision);
    setError(null);
    try {
      const { redirectUrl } = await api.post<{ redirectUrl: string }>(`/payments/dev-bkash/${encodeURIComponent(reference)}/decide`, { decision });
      window.location.assign(redirectUrl);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(null);
    }
  };

  return (
    <div className="mx-auto max-w-md px-4 py-16">
      <div className="rounded-[var(--radius-panel)] border-2 border-dashed border-brass bg-paper p-6">
        <h1 className="text-3xl">Test bKash payment</h1>
        <p className="mt-2 text-steel">
          This page stands in for bKash while the shop has no bKash account connected. No money moves.
        </p>
        <p className="mt-4 text-lg">
          Amount: <strong className="tag-price">{amount}</strong>
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Button onClick={() => decide("approve")} loading={busy === "approve"} disabled={!!busy}>
            Approve payment
          </Button>
          <Button variant="secondary" onClick={() => decide("cancel")} loading={busy === "cancel"} disabled={!!busy}>
            Cancel
          </Button>
          <Button variant="secondary" onClick={() => decide("insufficient")} loading={busy === "insufficient"} disabled={!!busy}>
            Not enough balance
          </Button>
        </div>
        <div className="mt-4">
          <FormError message={error} />
        </div>
      </div>
    </div>
  );
}
