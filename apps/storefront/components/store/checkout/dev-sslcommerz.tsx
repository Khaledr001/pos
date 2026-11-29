"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { FormError } from "@/components/ui/field";
import { api, errorMessage } from "@/lib/api-browser";

type Decision = "pay" | "pay_risky" | "fail" | "cancel";

/**
 * Stands in for SSLCommerz's hosted page in development. Like the real one,
 * it sends the shopper back with a form POST to the shop's API, so the real
 * return path runs. No money moves.
 */
export function DevSslcommerz({ reference, amount }: { reference: string; amount: string }) {
  const [busy, setBusy] = useState<Decision | null>(null);
  const [error, setError] = useState<string | null>(null);

  const decide = async (decision: Decision) => {
    setBusy(decision);
    setError(null);
    try {
      const post = await api.post<{ action: string; fields: Record<string, string> }>(`/payments/dev-sslcommerz/${encodeURIComponent(reference)}/decide`, { decision });
      const form = document.createElement("form");
      form.method = "POST";
      form.action = post.action;
      for (const [name, value] of Object.entries(post.fields)) {
        const input = document.createElement("input");
        input.type = "hidden";
        input.name = name;
        input.value = value;
        form.appendChild(input);
      }
      document.body.appendChild(form);
      form.submit();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(null);
    }
  };

  return (
    <div className="mx-auto max-w-md px-4 py-16">
      <div className="rounded-[var(--radius-panel)] border-2 border-dashed border-brass bg-paper p-6">
        <h1 className="text-3xl">Test online payment</h1>
        <p className="mt-2 text-steel">This page stands in for SSLCommerz while the shop has no SSLCommerz store connected. No money moves.</p>
        <p className="mt-4 text-lg">
          Amount: <strong className="tag-price">{amount}</strong>
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Button onClick={() => decide("pay")} loading={busy === "pay"} disabled={!!busy}>
            Pay by card
          </Button>
          <Button variant="secondary" onClick={() => decide("pay_risky")} loading={busy === "pay_risky"} disabled={!!busy}>
            Pay (high risk)
          </Button>
          <Button variant="secondary" onClick={() => decide("fail")} loading={busy === "fail"} disabled={!!busy}>
            Payment fails
          </Button>
          <Button variant="secondary" onClick={() => decide("cancel")} loading={busy === "cancel"} disabled={!!busy}>
            Cancel
          </Button>
        </div>
        <div className="mt-4">
          <FormError message={error} />
        </div>
      </div>
    </div>
  );
}
