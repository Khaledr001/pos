"use client";

import { useCallback, useEffect, useId, useState } from "react";
import Link from "next/link";
import { notFound, useParams, useRouter } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Loader2,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Undo2,
} from "lucide-react";
import {
  SCAN_KINDS,
  hasPermission,
  type Permission,
  type ScanKind,
  type ScanLineFlag,
  type ScanLineState,
  type ScanLineView,
  type ScanTaxTreatment,
  type ScanView,
} from "@devsfleet/shared-types";
import { Money } from "@devsfleet/shared-utils";
import { useAuth } from "@/lib/auth-context";
import { api } from "@/lib/api-client";
import { formatMoney } from "@/lib/format";
import { useTenantSettings } from "@/lib/tenant-settings";
import { cn } from "@/lib/utils";
import { KIND_COPY, STATUS_BADGE } from "@/components/scans/copy";
import { ProductPicker } from "@/components/scans/product-picker";
import { ScanPhoto } from "@/components/scans/scan-photo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DatePicker } from "@/components/ui/date-picker";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const POLL_MS = 2000;
const BASE_UNIT = "__base";

const STATE_BADGE: Record<ScanLineState, { label: string; variant: "success" | "warning" | "destructive" | "outline" | "default" }> = {
  matched: { label: "Matched", variant: "success" },
  suggested: { label: "Suggested", variant: "warning" },
  unmatched: { label: "Choose product", variant: "destructive" },
  new: { label: "New product", variant: "default" },
  skip: { label: "Skipped", variant: "outline" },
};

const FLAG_TEXT: Record<ScanLineFlag, string> = {
  total_mismatch: "Quantity × price doesn't match the line total on the paper. Check both.",
  unclear: "Hard to read. Check the name and numbers against the photo.",
  unit_unknown: "The unit written isn't one this product comes in. Choose the unit.",
};

function lineAmount(line: Pick<ScanLineView, "quantity" | "unitPrice">): string | null {
  if (!line.quantity || !line.unitPrice) return null;
  try {
    return Money.toDecimalString(Money.multiplyByQuantity(Money.toMinor(line.unitPrice), line.quantity), 2);
  } catch {
    return null;
  }
}

/** "10.0000" → "10", and "6.5000" → "6.50" when two decimals are kept. */
function trimZeros(value: string, keep = 0): string {
  const [whole, fraction = ""] = value.split(".");
  const kept = fraction.replace(/0+$/, "").padEnd(keep, "0");
  return kept ? `${whole}.${kept}` : whole!;
}

export default function ScanReviewPage() {
  const params = useParams<{ kind: string; id: string }>();
  const kind = params.kind as ScanKind;
  if (!SCAN_KINDS.includes(kind)) notFound();
  const id = params.id;
  const copy = KIND_COPY[kind];
  const base = `/scans/${kind}/${id}`;

  const router = useRouter();
  const { user } = useAuth();
  const canAddSupplier = hasPermission((user?.permissions ?? []) as Permission[], "supplier:write");
  const canCreateProduct = hasPermission((user?.permissions ?? []) as Permission[], "product:write");
  const settings = useTenantSettings();
  const currency = settings.currency.base;
  const taxLabel = settings.tax.label;

  const [scan, setScan] = useState<ScanView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pickerLine, setPickerLine] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [highlight, setHighlight] = useState<string[]>([]);

  const load = useCallback(async () => {
    try {
      setScan(await api.get<ScanView>(base));
    } catch (err) {
      setLoadError((err as Error).message);
    }
  }, [base]);

  useEffect(() => {
    void load();
  }, [load]);

  // Reading takes 5–30 seconds; follow it.
  useEffect(() => {
    if (scan?.status !== "reading") return;
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  }, [scan?.status, load]);

  /** Every edit answers with the whole scan, so the screen never drifts from the server. */
  const act = async (key: string, fn: () => Promise<ScanView | void>) => {
    setBusy(key);
    setError(null);
    try {
      const next = await fn();
      if (next) setScan(next);
    } catch (err) {
      const e = err as Error & { details?: { lineIds?: string[] } };
      setError(e.message);
      if (e.details?.lineIds) setHighlight(e.details.lineIds);
    } finally {
      setBusy(null);
    }
  };

  const patchScan = (body: Record<string, unknown>) => act("header", () => api.patch<ScanView>(base, body));
  const patchLine = (lineId: string, body: Record<string, unknown>) =>
    act(`line:${lineId}`, () => api.patch<ScanView>(`${base}/lines/${lineId}`, body));

  if (loadError) {
    return (
      <div className="mx-auto max-w-xl space-y-3 py-10 text-center">
        <AlertCircle className="mx-auto h-6 w-6 text-danger" aria-hidden />
        <p className="text-sm text-foreground">{loadError}</p>
        <Link href={`/scans/${kind}`} className="text-xs font-medium text-primary-text hover:underline">
          Back to scans
        </Link>
      </div>
    );
  }
  if (!scan) return <div className="h-64 animate-pulse rounded-xl bg-muted" aria-label="Loading scan" />;

  const editable = scan.status === "review";
  const recordable = scan.lines.filter((l) => l.state !== "skip");
  const unresolved = scan.lines.filter((l) => l.state === "unmatched" || l.state === "suggested");
  const suggested = scan.lines.filter((l) => l.state === "suggested");
  const missingNumbers = recordable.filter((l) => !l.quantity || !l.unitPrice);
  const partyId = kind === "purchase" ? scan.supplierId : scan.customerId;
  const partyName = kind === "purchase" ? scan.supplierName : scan.customerName;
  const needsParty = kind === "purchase" ? !partyId && !(scan.newSupplier && canAddSupplier) : !scan.paid && !partyId;
  const taxMatters = scan.recordedTotals !== null && scan.recordedTotals.included !== scan.recordedTotals.added;
  const needsTaxAnswer = taxMatters && scan.taxTreatment === null;
  /** What will be recorded; unknown until the VAT question is answered. */
  const recordedTotal =
    scan.recordedTotals && !needsTaxAnswer ? scan.recordedTotals[scan.taxTreatment ?? "added"] : null;
  const totalDiffers =
    recordedTotal !== null &&
    scan.writtenTotal !== null &&
    (() => {
      try {
        const diff = Money.subtract(Money.toMinor(recordedTotal), Money.toMinor(scan.writtenTotal));
        return Money.abs(diff) > Money.toMinor("0.01");
      } catch {
        return false;
      }
    })();

  const blockers = [
    unresolved.length ? `${unresolved.length} ${unresolved.length === 1 ? "line needs" : "lines need"} a product` : null,
    missingNumbers.length ? `${missingNumbers.length} ${missingNumbers.length === 1 ? "line needs" : "lines need"} a quantity and price` : null,
    recordable.length === 0 ? "No lines to record" : null,
    needsParty ? (kind === "purchase" ? "Choose the supplier" : "Choose the customer for a sale on account") : null,
    needsTaxAnswer ? `Choose how prices treat ${taxLabel}` : null,
  ].filter((b): b is string => b !== null);

  const pickerFor = scan.lines.find((l) => l.id === pickerLine) ?? null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href={`/scans/${kind}`} className="text-xs text-muted-foreground hover:text-foreground">
            ← Scans
          </Link>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">
              {kind === "purchase" ? "Purchase invoice" : "Sell invoice"}
              {scan.invoiceNumber ? ` #${scan.invoiceNumber}` : ""}
            </h1>
            <Badge variant={STATUS_BADGE[scan.status].variant}>{STATUS_BADGE[scan.status].label}</Badge>
          </div>
        </div>
        {(scan.status === "review" || scan.status === "failed") && (
          <Button type="button" variant="outline" size="sm" onClick={() => setConfirmDiscard(true)}>
            <Trash2 className="h-3.5 w-3.5" aria-hidden />
            Discard
          </Button>
        )}
      </div>

      {scan.status === "committed" && scan.result && (
        <Card className="flex flex-wrap items-center gap-3 border-success/30 bg-success-tint p-4">
          <CheckCircle2 className="h-5 w-5 text-success" aria-hidden />
          <p className="flex-1 text-sm text-foreground">
            {scan.result.type === "receipt" ? `Stock received as ${scan.result.number}.` : `Recorded as sale ${scan.result.number}.`}
          </p>
          <Link
            href={scan.result.type === "receipt" ? "/purchases" : `/sales?q=${encodeURIComponent(scan.result.number)}`}
            className="text-xs font-medium text-primary-text hover:underline"
          >
            {scan.result.type === "receipt" ? "Go to purchases" : "Open the sale"}
          </Link>
        </Card>
      )}

      {scan.duplicateOf && (
        <Card className="flex items-start gap-3 border-warning/30 bg-warning-tint p-4" role="status">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
          <p className="text-sm text-foreground">
            Invoice #{scan.invoiceNumber} {kind === "purchase" ? `from this supplier was already received as ${scan.duplicateOf.number}` : `was already recorded as sale ${scan.duplicateOf.number}`}. Recording it again would count it twice.
          </p>
        </Card>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="lg:sticky lg:top-4 lg:self-start">
          <ScanPhoto kind={kind} scanId={id} pageCount={scan.pageCount} />
        </div>

        <div className="min-w-0 space-y-4">
          {scan.status === "reading" && (
            <Card className="space-y-3 p-5" aria-live="polite">
              <p className="flex items-center gap-2 text-sm text-foreground">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                Reading the invoice. This usually takes 10 to 30 seconds.
              </p>
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-12 animate-pulse rounded-lg bg-muted" />
              ))}
            </Card>
          )}

          {scan.status === "failed" && (
            <Card className="space-y-3 p-5" role="alert">
              <p className="flex items-start gap-2 text-sm text-foreground">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden />
                {scan.error ?? "The invoice couldn't be read."}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" disabled={busy !== null} onClick={() => void act("retry", () => api.post<ScanView>(`${base}/retry`))}>
                  <RotateCcw className="h-4 w-4" aria-hidden />
                  Read again
                </Button>
                <Button type="button" onClick={() => setAdding(true)}>
                  <Plus className="h-4 w-4" aria-hidden />
                  Type the lines in
                </Button>
              </div>
            </Card>
          )}

          {(scan.status === "review" || scan.status === "committed") && (
            <>
              <HeaderCard
                scan={scan}
                kind={kind}
                editable={editable}
                onPatch={patchScan}
                partyName={partyName}
                canAddSupplier={canAddSupplier}
                taxMatters={taxMatters}
                taxLabel={taxLabel}
                currency={currency}
              />

              {scan.error && scan.lines.length === 0 && (
                <p className="text-sm text-muted-foreground">{scan.error}</p>
              )}

              {editable && suggested.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/30 bg-warning-tint px-4 py-2.5">
                  <p className="text-xs text-foreground">
                    {suggested.length} {suggested.length === 1 ? "line has" : "lines have"} a suggested product. Check them, then confirm.
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy !== null}
                    onClick={() => void act("accept", () => api.post<ScanView>(`${base}/accept-suggestions`))}
                  >
                    Confirm all suggestions
                  </Button>
                </div>
              )}

              <ol className="space-y-1.5" aria-label="Invoice lines">
                {scan.lines.map((line) => (
                  <LineCard
                    key={line.id}
                    line={line}
                    currency={currency}
                    editable={editable}
                    busy={busy === `line:${line.id}`}
                    highlighted={highlight.includes(line.id)}
                    onPatch={(body) => {
                      setHighlight((h) => h.filter((x) => x !== line.id));
                      void patchLine(line.id, body);
                    }}
                    onPick={() => setPickerLine(line.id)}
                    onRemove={() => void act(`line:${line.id}`, () => api.delete<ScanView>(`${base}/lines/${line.id}`))}
                  />
                ))}
              </ol>

              {editable && (
                <Button type="button" variant="outline" onClick={() => setAdding(true)}>
                  <Plus className="h-4 w-4" aria-hidden />
                  Add a line
                </Button>
              )}
            </>
          )}
        </div>
      </div>

      {(editable || (scan.status === "committed" && scan.lines.length > 0)) && (
        <div className="sticky bottom-0 z-30 -mx-1 rounded-t-xl border border-b-0 border-input bg-raised/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_16px_rgb(20_22_28/0.06)] backdrop-blur">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
            <dl className="flex gap-6 text-xs">
              <div>
                <dt className="text-muted-foreground">{recordedTotal !== null ? "Will be recorded" : "Lines total"}</dt>
                <dd className="text-sm font-semibold tabular-nums text-foreground">
                  {formatMoney(recordedTotal ?? scan.linesTotal, { currency })}
                </dd>
              </div>
              {scan.writtenTotal !== null && (
                <div>
                  <dt className="text-muted-foreground">On the invoice</dt>
                  <dd className={cn("text-sm font-semibold tabular-nums", totalDiffers ? "text-warning" : "text-foreground")}>
                    {formatMoney(scan.writtenTotal, { currency })}
                  </dd>
                </div>
              )}
            </dl>
            <div className="min-w-0 flex-1 text-xs" aria-live="polite">
              {editable && blockers.length > 0 ? (
                <span className="text-muted-foreground">{blockers.join(" · ")}</span>
              ) : editable && totalDiffers ? (
                <span className="flex items-center gap-1.5 text-warning">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />
                  The totals differ. {taxLabel}, a discount or a misread line? Check before recording.
                </span>
              ) : null}
            </div>
            {editable && (
              <Button
                type="button"
                size="lg"
                disabled={blockers.length > 0 || busy !== null}
                onClick={() => void act("commit", () => api.post<ScanView>(`${base}/commit`))}
              >
                {busy === "commit" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                {copy.commit}
              </Button>
            )}
          </div>
          {error && (
            <p role="alert" className="flex items-center gap-2 px-4 pb-3 text-xs text-danger">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden />
              {error}
            </p>
          )}
        </div>
      )}

      {!editable && error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}

      {pickerFor && (
        <ProductPicker
          kind={kind}
          scanId={id}
          line={pickerFor}
          canCreate={canCreateProduct}
          open={pickerLine !== null}
          onOpenChange={(o) => !o && setPickerLine(null)}
          onUpdated={setScan}
        />
      )}

      <AddLineDialog
        open={adding}
        onOpenChange={setAdding}
        onAdd={async (body) => {
          await act("add", () => api.post<ScanView>(`${base}/lines`, body));
        }}
      />

      <Dialog open={confirmDiscard} onOpenChange={setConfirmDiscard}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Discard this scan?</DialogTitle>
            <DialogDescription>Nothing has been recorded from it. Its photos are deleted.</DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setConfirmDiscard(false)}>
              Keep it
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy !== null}
              onClick={() =>
                void act("discard", async () => {
                  await api.post(`${base}/discard`);
                  router.push(`/scans/${kind}`);
                })
              }
            >
              Discard
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ---------------------------------------------------------------------------

/** A text field that saves when the person leaves it, not on every keystroke. */
function CommitField({
  value,
  onCommit,
  disabled,
  ...props
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange"> & {
  value: string | null;
  onCommit: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value ?? "");
  useEffect(() => setDraft(value ?? ""), [value]);
  const commit = () => {
    if (draft.trim() !== (value ?? "")) onCommit(draft.trim());
  };
  return (
    <Input
      {...props}
      disabled={disabled}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        }
        if (e.key === "Escape") setDraft(value ?? "");
      }}
    />
  );
}

function HeaderCard({
  scan,
  kind,
  editable,
  partyName,
  onPatch,
  canAddSupplier,
  taxMatters,
  taxLabel,
  currency,
}: {
  scan: ScanView;
  kind: ScanKind;
  editable: boolean;
  partyName: string | null;
  onPatch: (body: Record<string, unknown>) => void;
  canAddSupplier: boolean;
  /** Whether the answer changes what is recorded; not asked otherwise. */
  taxMatters: boolean;
  taxLabel: string;
  currency: string;
}) {
  const ids = useId();
  const [choosingParty, setChoosingParty] = useState(false);
  const partyKey = kind === "purchase" ? "supplierId" : "customerId";
  const today = new Date().toISOString().slice(0, 10);

  return (
    <Card className="space-y-4 p-4 sm:p-5">
      <div>
        <p className="mb-1.5 text-xs font-medium text-foreground">{kind === "purchase" ? "Supplier" : "Customer"}</p>
        {scan.partyName && !(scan.newSupplier && !choosingParty) && (
          <p className="mb-2 text-[11.5px] text-muted-foreground">
            On the invoice: <span className="text-foreground">{scan.partyName}</span>
          </p>
        )}
        {partyName && !choosingParty ? (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-input px-3 py-2">
            <span className="text-sm font-medium text-foreground">{partyName}</span>
            {editable && (
              <Button type="button" variant="ghost" size="sm" onClick={() => setChoosingParty(true)}>
                Change
              </Button>
            )}
          </div>
        ) : editable && scan.newSupplier && !choosingParty ? (
          <div className="space-y-2">
            <div className="flex items-start justify-between gap-2 rounded-xl border border-primary/30 bg-primary-tint px-3 py-2">
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground [overflow-wrap:anywhere]">{scan.newSupplier.name}</p>
                <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                  {[scan.newSupplier.trn && `TRN ${scan.newSupplier.trn}`, scan.newSupplier.phone, scan.newSupplier.email].filter(Boolean).join(" · ")}
                </p>
                <p className="mt-0.5 text-xs text-foreground">
                  {canAddSupplier
                    ? "New supplier. Added to your list when you record this invoice."
                    : "Not in your suppliers, and you can't add them. Choose another, or ask someone who can."}
                </p>
              </div>
              <Button type="button" variant="ghost" size="sm" onClick={() => setChoosingParty(true)}>
                Change
              </Button>
            </div>
            {scan.partyCandidates.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted-foreground">Or is it</span>
                {scan.partyCandidates.map((p) => (
                  <Button key={p.id} type="button" variant="outline" size="sm" onClick={() => onPatch({ supplierId: p.id })}>
                    {p.name}
                  </Button>
                ))}
              </div>
            )}
          </div>
        ) : editable ? (
          <PartySearch
            kind={kind}
            candidates={scan.partyCandidates}
            onChoose={(partyId) => {
              setChoosingParty(false);
              onPatch({ [partyKey]: partyId });
            }}
            onCreate={
              kind === "purchase" && canAddSupplier
                ? (name) => {
                    setChoosingParty(false);
                    onPatch({ supplierId: null, partyName: name });
                  }
                : undefined
            }
            onCancel={partyName || scan.newSupplier ? () => setChoosingParty(false) : undefined}
          />
        ) : (
          <p className="text-sm text-muted-foreground">{kind === "purchase" ? "No supplier" : "Walk-in customer"}</p>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label htmlFor={`${ids}-no`} className="mb-1.5 block text-xs font-medium text-foreground">
            Invoice number
          </label>
          <CommitField
            id={`${ids}-no`}
            value={scan.invoiceNumber}
            disabled={!editable}
            maxLength={100}
            onCommit={(v) => onPatch({ invoiceNumber: v })}
          />
        </div>
        <div>
          <label htmlFor={`${ids}-date`} className="mb-1.5 block text-xs font-medium text-foreground">
            Invoice date
          </label>
          <DatePicker
            id={`${ids}-date`}
            value={scan.invoiceDate ?? ""}
            max={today}
            disabled={!editable}
            clearable={false}
            onChange={(v) => v && onPatch({ invoiceDate: v })}
          />
        </div>
        <div>
          <label htmlFor={`${ids}-total`} className="mb-1.5 block text-xs font-medium text-foreground">
            Total on the invoice
          </label>
          <CommitField
            id={`${ids}-total`}
            value={scan.writtenTotal}
            inputMode="decimal"
            disabled={!editable}
            onCommit={(v) => onPatch({ writtenTotal: v || null })}
          />
        </div>
      </div>

      {taxMatters && scan.recordedTotals && (
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-foreground">Prices on this invoice</p>
          <Segmented<"" | ScanTaxTreatment>
            label={`How prices treat ${taxLabel}`}
            className="max-w-full flex-wrap"
            options={[
              { value: "added", label: `${taxLabel} added on top` },
              { value: "included", label: `Include ${taxLabel}` },
              { value: "none", label: `No ${taxLabel}` },
            ]}
            value={scan.taxTreatment ?? ""}
            onChange={(v) => editable && v && onPatch({ taxTreatment: v })}
          />
          <p className="text-xs text-muted-foreground">
            {scan.taxTreatment === null
              ? `The invoice doesn't make this clear. Added on top records ${formatMoney(scan.recordedTotals.added, { currency })}, the others ${formatMoney(scan.recordedTotals.included, { currency })}.`
              : {
                  added: `${taxLabel} is charged on top of these prices, for example in its own column.`,
                  included: `These prices already contain ${taxLabel}.`,
                  none: `No ${taxLabel} is charged or recorded on this invoice.`,
                }[scan.taxTreatment]}
          </p>
        </div>
      )}

      {kind === "sale" && (
        <div className="space-y-1.5">
          <Segmented
            label="How it was paid"
            options={[
              { value: "paid", label: "Paid in cash" },
              { value: "account", label: "On account" },
            ]}
            value={scan.paid ? "paid" : "account"}
            onChange={(v) => editable && onPatch({ paid: v === "paid" })}
          />
          <p className="text-[11.5px] text-muted-foreground">
            {scan.paid ? "Recorded as a cash sale on the invoice date." : "Added to the customer's balance to collect later."}
          </p>
        </div>
      )}
    </Card>
  );
}

function PartySearch({
  kind,
  candidates,
  onChoose,
  onCreate,
  onCancel,
}: {
  kind: ScanKind;
  candidates: { id: string; name: string }[];
  onChoose: (id: string) => void;
  /** Adds the typed name as a new one when the invoice is recorded. */
  onCreate?: (name: string) => void;
  onCancel?: () => void;
}) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<{ id: string; name: string }[] | null>(null);
  const inputId = useId();
  const path = kind === "purchase" ? "/suppliers" : "/customers";

  useEffect(() => {
    const term = q.trim();
    if (!term) {
      setResults(null);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      api
        .get<unknown>(path, { query: { q: term, pageSize: 8 } })
        .then((res) => {
          if (!live) return;
          const body = res as { items?: { id: string; name: string }[] } | { id: string; name: string }[];
          setResults(Array.isArray(body) ? body : (body.items ?? []));
        })
        .catch(() => live && setResults([]));
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q, path]);

  const shown = results ?? candidates;
  return (
    <div className="space-y-2">
      <div className="relative">
        <label htmlFor={inputId} className="sr-only">
          Search {kind === "purchase" ? "suppliers" : "customers"}
        </label>
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input
          id={inputId}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={kind === "purchase" ? "Search suppliers" : "Search customers"}
          className="pl-9"
        />
      </div>
      {shown.length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {shown.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => onChoose(p.id)}
                className="min-h-9 rounded-full border border-input px-3 text-xs font-medium text-foreground transition-colors hover:border-primary hover:bg-primary-tint"
              >
                {p.name}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[11.5px] text-muted-foreground">
          {results === null ? "Search to choose one." : onCreate ? "No match." : `No match. Add them under ${kind === "purchase" ? "Suppliers" : "Customers"} first.`}
        </p>
      )}
      {onCreate && results !== null && q.trim().length >= 2 && (
        <Button type="button" variant="outline" size="sm" onClick={() => onCreate(q.trim())}>
          <Plus className="h-3.5 w-3.5" aria-hidden />
          <span className="max-w-60 truncate">Add &ldquo;{q.trim()}&rdquo; as new</span>
        </Button>
      )}
      {onCancel && (
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      )}
    </div>
  );
}

function LineCard({
  line,
  currency,
  editable,
  busy,
  highlighted,
  onPatch,
  onPick,
  onRemove,
}: {
  line: ScanLineView;
  currency: string;
  editable: boolean;
  busy: boolean;
  highlighted: boolean;
  onPatch: (body: Record<string, unknown>) => void;
  onPick: () => void;
  onRemove: () => void;
}) {
  const ids = useId();
  const skipped = line.state === "skip";
  const amount = lineAmount(line);
  const state = STATE_BADGE[line.state];

  const actions = (
    <div className="flex shrink-0 items-center gap-0.5">
      {line.state === "suggested" && (
        <Button type="button" size="sm" variant="outline" className="h-10 px-2.5 sm:h-8" onClick={() => onPatch({ variantId: line.variantId })}>
          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
          Confirm
        </Button>
      )}
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="h-10 px-2 sm:h-8"
        aria-label={skipped ? `Include line ${line.position} again` : `Skip line ${line.position}`}
        onClick={() => onPatch({ state: skipped ? "unmatched" : "skip" })}
      >
        {skipped && <Undo2 className="h-3.5 w-3.5" aria-hidden />}
        {skipped ? "Include" : "Skip"}
      </Button>
      <Button type="button" size="icon" variant="ghost" className="h-10 w-9 sm:h-8 sm:w-8" onClick={onRemove} aria-label={`Remove line ${line.position}`}>
        <Trash2 className="h-3.5 w-3.5" aria-hidden />
      </Button>
    </div>
  );
  // One tap target size on phones, tighter on a desktop with a pointer.
  const control = "h-10 text-sm sm:h-8 sm:text-[13px]";
  const fieldLabel = "shrink-0 text-xs text-muted-foreground";
  const field = "flex min-w-0 items-center gap-1.5";
  const written = (
    <>
      {line.rawText}
      {line.code && ` (${line.code})`}
    </>
  );

  return (
    <li
      className={cn(
        "rounded-lg border bg-raised px-2.5 py-2 transition-colors",
        highlighted ? "border-danger ring-2 ring-danger/20" : "border-input",
        skipped && "opacity-60",
      )}
      aria-busy={busy}
    >
      <div className="flex items-center gap-2">
        <span className="w-4 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{line.position}</span>
        {skipped ? (
          <p className="min-w-0 flex-1 text-[13px] text-foreground line-through [overflow-wrap:anywhere]">{written}</p>
        ) : (
          <button
            type="button"
            onClick={onPick}
            disabled={!editable}
            className={cn(
              "flex min-h-10 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md border px-2 py-0.5 text-left transition-colors disabled:cursor-default sm:min-h-9",
              "focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40",
              line.chosen ? "border-transparent hover:border-input hover:bg-muted" : "border-dashed border-danger/50 hover:bg-danger-tint",
            )}
          >
            <span className="min-w-0 flex-1 leading-tight [overflow-wrap:anywhere]">
              <span className={cn("block text-[13px] font-medium", line.chosen ? "text-foreground" : "text-danger")}>
                {line.chosen
                  ? `${line.chosen.name}${line.chosen.variantName && line.chosen.variantName !== "Default" ? ` — ${line.chosen.variantName}` : ""}`
                  : "Choose the product"}
              </span>
              <span className="block text-xs text-muted-foreground">
                Paper: <span className="text-foreground">{written}</span>
                {line.chosen && ` · ${line.chosen.sku}`}
              </span>
            </span>
            {editable && <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />}
          </button>
        )}
        {busy && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" aria-label="Saving" />}
        {(line.chosen || skipped) && (
          <Badge variant={state.variant} className="shrink-0">
            {state.label}
          </Badge>
        )}
      </div>

      {!skipped && (
        <div className="mt-1.5 grid grid-cols-3 gap-2 sm:flex sm:items-center sm:gap-3 sm:pl-6">
          <div className={field}>
            <label htmlFor={`${ids}-qty`} className={fieldLabel}>
              Qty
            </label>
            <CommitField
              id={`${ids}-qty`}
              value={line.quantity === null ? null : trimZeros(line.quantity)}
              inputMode="decimal"
              disabled={!editable}
              className={cn(control, "px-2 tabular-nums sm:w-16")}
              onCommit={(v) => onPatch({ quantity: v || null })}
            />
          </div>
          <div className={field}>
            <label htmlFor={`${ids}-unit`} className="sr-only">
              Unit
            </label>
            {line.units.length > 1 ? (
              <Select
                value={line.unitId ?? BASE_UNIT}
                onValueChange={(v) => onPatch({ unitId: v === BASE_UNIT ? null : v })}
                disabled={!editable}
              >
                <SelectTrigger id={`${ids}-unit`} className={cn(control, "px-2 sm:w-28")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {line.units.map((u) => (
                    <SelectItem key={u.id ?? BASE_UNIT} value={u.id ?? BASE_UNIT}>
                      {u.name}
                      {u.id ? ` (${Number(u.factor)})` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <output id={`${ids}-unit`} className="flex h-10 items-center text-[13px] text-foreground sm:h-8">
                {line.units[0]?.name ?? line.unitText ?? "—"}
              </output>
            )}
          </div>
          <div className={field}>
            <label htmlFor={`${ids}-price`} className={fieldLabel}>
              Price
            </label>
            <CommitField
              id={`${ids}-price`}
              value={line.unitPrice === null ? null : trimZeros(line.unitPrice, 2)}
              inputMode="decimal"
              disabled={!editable}
              className={cn(control, "px-2 tabular-nums sm:w-20")}
              onCommit={(v) => onPatch({ unitPrice: v || null })}
            />
          </div>
          <div className="col-span-3 flex items-center justify-between gap-2 sm:contents">
            <p className="text-[13px] font-semibold tabular-nums text-foreground sm:ml-auto sm:text-right">
              <span className="sr-only">Amount </span>
              {amount ? formatMoney(amount, { currency }) : "—"}
              {line.lineTotal && line.flags.includes("total_mismatch") && (
                <span className="block text-xs font-normal text-warning">paper: {formatMoney(line.lineTotal)}</span>
              )}
            </p>
            {editable && actions}
          </div>
        </div>
      )}

      {skipped && editable && <div className="mt-1 flex justify-end gap-1">{actions}</div>}

      {!skipped && line.flags.length > 0 && (
        <ul className="mt-1 space-y-0.5 sm:pl-6">
          {line.flags.map((f) => (
            <li key={f} className="flex items-start gap-1.5 text-xs text-warning">
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
              {FLAG_TEXT[f]}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function AddLineDialog({
  open,
  onOpenChange,
  onAdd,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdd: (body: Record<string, unknown>) => Promise<void>;
}) {
  const ids = useId();
  const [text, setText] = useState("");
  const [quantity, setQuantity] = useState("");
  const [unit, setUnit] = useState("");
  const [price, setPrice] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setText("");
      setQuantity("");
      setUnit("");
      setPrice("");
    }
  }, [open]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await onAdd({
        rawText: text.trim(),
        quantity: quantity.trim() || undefined,
        unitText: unit.trim() || undefined,
        unitPrice: price.trim() || undefined,
      });
      onOpenChange(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Add a line</DialogTitle>
          <DialogDescription>Type it as it&apos;s written; it&apos;s matched to your products like the rest.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3">
          <div>
            <label htmlFor={`${ids}-text`} className="mb-1.5 block text-xs font-medium text-foreground">
              Item
            </label>
            <Input id={`${ids}-text`} value={text} onChange={(e) => setText(e.target.value)} required maxLength={300} autoFocus />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label htmlFor={`${ids}-qty`} className="mb-1.5 block text-xs font-medium text-foreground">
                Quantity
              </label>
              <Input id={`${ids}-qty`} value={quantity} onChange={(e) => setQuantity(e.target.value)} inputMode="decimal" />
            </div>
            <div>
              <label htmlFor={`${ids}-unit`} className="mb-1.5 block text-xs font-medium text-foreground">
                Unit
              </label>
              <Input id={`${ids}-unit`} value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="pcs" maxLength={40} />
            </div>
            <div>
              <label htmlFor={`${ids}-price`} className="mb-1.5 block text-xs font-medium text-foreground">
                Unit price
              </label>
              <Input id={`${ids}-price`} value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !text.trim()}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
              Add line
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
