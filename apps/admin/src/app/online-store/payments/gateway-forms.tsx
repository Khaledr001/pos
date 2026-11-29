"use client";

import React, { useId, useState } from "react";
import { Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export interface StripeAccountView {
  provider: string;
  isActive: boolean;
  keyHint: string | null;
  webhookPath: string;
}

export interface BkashAccountView {
  isActive: boolean;
  mode: "sandbox" | "live";
  credentialsSet: string[];
  appKeyHint: string | null;
  lastTestAt: string | null;
  lastTestOk: boolean | null;
  lastTestMessage: string | null;
}

/** A label tied to its input, with helper text read out by screen readers. */
export function LabeledInput({ label, hint, ...props }: React.ComponentProps<typeof Input> & { label: string; hint?: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-xs font-medium text-foreground">
        {label}
      </label>
      <Input id={id} aria-describedby={hint ? `${id}-hint` : undefined} {...props} />
      {hint && (
        <p id={`${id}-hint`} className="mt-1 text-[11px] text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------

export function StripeForm({
  account,
  webhookUrl,
  busy,
  onConnect,
  onDisconnect,
}: {
  account: StripeAccountView | null;
  webhookUrl: string | null;
  busy: boolean;
  onConnect: (input: { secretKey: string; webhookSecret: string }) => Promise<boolean>;
  onDisconnect: () => void;
}) {
  const [form, setForm] = useState({ secretKey: "", webhookSecret: "" });
  const connected = !!account?.isActive;
  return (
    <div className="space-y-4">
      {connected && (
        <div className="space-y-3 rounded-lg border border-border p-3 text-xs">
          <div>
            Connected{account!.keyHint ? <> · <span className="font-mono">{account!.keyHint}</span></> : null}
          </div>
          {webhookUrl && (
            <div>
              <p className="mb-1.5 font-medium">Webhook URL</p>
              <div className="flex gap-2">
                <Input readOnly value={webhookUrl} onFocus={(e) => e.currentTarget.select()} aria-label="Stripe webhook URL" />
                <Button type="button" size="sm" variant="outline" onClick={() => void navigator.clipboard?.writeText(webhookUrl)} aria-label="Copy webhook URL">
                  <Copy className="h-4 w-4" aria-hidden />
                </Button>
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">In Stripe → Developers → Webhooks, send the checkout.session.* events here.</p>
            </div>
          )}
        </div>
      )}
      <div className="grid gap-3">
        <LabeledInput label="Secret key" type="password" autoComplete="off" placeholder="sk_live_…" value={form.secretKey} onChange={(e) => setForm({ ...form, secretKey: e.target.value })} hint="Stripe → Developers → API keys." />
        <LabeledInput label="Webhook signing secret" type="password" autoComplete="off" placeholder="whsec_…" value={form.webhookSecret} onChange={(e) => setForm({ ...form, webhookSecret: e.target.value })} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={!form.secretKey || !form.webhookSecret || busy}
          onClick={() => void onConnect(form).then((ok) => ok && setForm({ secretKey: "", webhookSecret: "" }))}
        >
          {connected ? "Replace keys" : "Connect Stripe"}
        </Button>
        {connected && (
          <Button size="sm" variant="outline" className="text-destructive" disabled={busy} onClick={onDisconnect}>
            Disconnect
          </Button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

const BKASH_FIELDS = [
  { key: "appKey", label: "App key" },
  { key: "appSecret", label: "App secret" },
  { key: "username", label: "Username" },
  { key: "password", label: "Password" },
] as const;

export interface BkashCredentialsInput {
  mode: "sandbox" | "live";
  appKey: string;
  appSecret: string;
  username: string;
  password: string;
}

export function BkashForm({
  account,
  currency,
  busy,
  onSave,
  onTest,
  onDisconnect,
}: {
  account: BkashAccountView | null;
  currency: string;
  busy: boolean;
  onSave: (input: BkashCredentialsInput) => Promise<boolean>;
  onTest: () => void;
  onDisconnect: () => void;
}) {
  const [form, setForm] = useState<BkashCredentialsInput>({ mode: account?.mode ?? "sandbox", appKey: "", appSecret: "", username: "", password: "" });
  const connected = !!account?.isActive;
  const stored = new Set(account?.credentialsSet ?? []);
  // A first connection needs all four; after that a blank field keeps what is stored.
  const complete = BKASH_FIELDS.every((f) => form[f.key].trim() || stored.has(f.key));

  return (
    <div className="space-y-4">
      {currency !== "BDT" && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-400">
          bKash takes payments in taka only. This shop sells in {currency}, so shoppers won&apos;t see bKash until the shop&apos;s currency is BDT.
        </p>
      )}
      {connected && account!.lastTestAt && (
        <p role="status" className={account!.lastTestOk ? "text-xs text-emerald-700 dark:text-emerald-400" : "text-xs text-destructive"}>
          Last test: {account!.lastTestMessage}
        </p>
      )}
      <fieldset>
        <legend className="mb-1.5 text-xs font-medium">Environment</legend>
        <div className="flex flex-wrap gap-2">
          {(["sandbox", "live"] as const).map((m) => (
            <label
              key={m}
              className={`flex min-h-9 cursor-pointer items-center gap-2 rounded-lg border px-3 text-xs ${form.mode === m ? "border-primary bg-primary/5" : "border-border"}`}
            >
              <input type="radio" name="bkash-mode" className="h-4 w-4" checked={form.mode === m} onChange={() => setForm({ ...form, mode: m })} />
              {m === "sandbox" ? "Sandbox (testing)" : "Live"}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        {BKASH_FIELDS.map((f) => (
          <LabeledInput
            key={f.key}
            label={f.label}
            type="password"
            autoComplete="off"
            value={form[f.key]}
            placeholder={stored.has(f.key) ? "••••••••" : ""}
            onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
            hint={stored.has(f.key) ? "Saved. Leave blank to keep it." : "From your bKash merchant onboarding."}
          />
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={!complete || busy}
          onClick={() => void onSave(form).then((ok) => ok && setForm({ ...form, appKey: "", appSecret: "", username: "", password: "" }))}
        >
          {connected ? "Save changes" : "Connect bKash"}
        </Button>
        {connected && (
          <>
            <Button size="sm" variant="outline" disabled={busy} onClick={onTest}>
              Test connection
            </Button>
            <Button size="sm" variant="outline" className="text-destructive" disabled={busy} onClick={onDisconnect}>
              Disconnect
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

export function CodForm({
  maxTotal,
  advance,
  advanceAvailable,
  taxLabel,
  busy,
  onSave,
}: {
  maxTotal: string;
  advance: boolean;
  /** bKash is connected and offered: the delivery charge can be taken upfront. */
  advanceAvailable: boolean;
  taxLabel: string;
  busy: boolean;
  onSave: (input: { maxTotal: string; advance: boolean }) => Promise<boolean>;
}) {
  const [max, setMax] = useState(maxTotal);
  const [upfront, setUpfront] = useState(advance);
  const valid = /^\d{1,9}(\.\d{1,2})?$/.test(max.trim());
  const id = useId();
  return (
    <div className="space-y-4">
      <LabeledInput
        label={`Cash on delivery up to (incl. ${taxLabel})`}
        inputMode="decimal"
        value={max}
        onChange={(e) => setMax(e.target.value)}
        aria-invalid={!valid}
        hint={valid ? "Larger orders must be paid online." : "Enter an amount, like 2000 or 2000.00."}
      />
      <div className="flex items-start gap-2 text-xs">
        <input id={id} type="checkbox" className="mt-0.5 h-4 w-4" checked={upfront && advanceAvailable} disabled={!advanceAvailable} onChange={(e) => setUpfront(e.target.checked)} />
        <label htmlFor={id} className={advanceAvailable ? "" : "text-muted-foreground"}>
          <span className="font-medium">Ask for the delivery charge upfront by bKash</span>
          <span className="block text-muted-foreground">
            {advanceAvailable
              ? "Cuts fake orders. The courier then collects only the rest. If bKash stops working, cash on delivery carries on without it."
              : "Connect and switch on bKash first."}
          </span>
        </label>
      </div>
      <Button size="sm" disabled={!valid || busy} onClick={() => void onSave({ maxTotal: max.trim(), advance: upfront && advanceAvailable })}>
        Save
      </Button>
    </div>
  );
}
