"use client";

import { useEffect, useId, useState } from "react";
import { Check, Loader2, PackagePlus, Search } from "lucide-react";
import type { ScanCandidate, ScanKind, ScanLineView, ScanView } from "@devsfleet/shared-types";
import { api } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

interface Unit {
  id: string;
  name: string;
  abbreviation: string;
}

/** What a score means to the person choosing, not the number itself. */
function matchLabel(c: ScanCandidate): string {
  if (c.via === "alias") return "Used for this line before";
  if (c.via === "supplier_code") return "Supplier's code";
  if (c.via === "sku") return "Same SKU";
  if (c.via === "barcode") return "Same barcode";
  if (c.score >= 0.75) return "Close name";
  if (c.score >= 0.5) return "Similar name";
  return "Loosely similar";
}

/**
 * Choose which product a line means, or make it.
 *
 * Opens on the products the matcher already found for the line, so the usual
 * case is one tap; searching covers the rest.
 */
export function ProductPicker({
  kind,
  scanId,
  line,
  canCreate,
  open,
  onOpenChange,
  onUpdated,
}: {
  kind: ScanKind;
  scanId: string;
  line: ScanLineView;
  canCreate: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUpdated: (view: ScanView) => void;
}) {
  const [mode, setMode] = useState<"choose" | "create">("choose");
  const [q, setQ] = useState("");
  const [results, setResults] = useState<ScanCandidate[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const searchId = useId();

  useEffect(() => {
    if (!open) return;
    setMode("choose");
    setQ("");
    setResults(null);
    setError(null);
  }, [open, line.id]);

  useEffect(() => {
    const term = q.trim();
    if (!term) {
      setResults(null);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      setSearching(true);
      api
        .get<ScanCandidate[]>(`/scans/${kind}/${scanId}/lines/${line.id}/search`, { query: { q: term } })
        .then((rows) => live && setResults(rows))
        .catch((err: Error) => live && setError(err.message))
        .finally(() => live && setSearching(false));
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q, kind, scanId, line.id]);

  const choose = async (variantId: string) => {
    setBusy(true);
    setError(null);
    try {
      onUpdated(await api.patch<ScanView>(`/scans/${kind}/${scanId}/lines/${line.id}`, { variantId }));
      onOpenChange(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const shown = results ?? line.candidates;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{mode === "choose" ? "Which product is this?" : "New product"}</DialogTitle>
          <DialogDescription>
            On the invoice: <span className="font-medium text-foreground">{line.rawText}</span>
          </DialogDescription>
        </DialogHeader>

        {mode === "choose" ? (
          <div className="space-y-3">
            <div className="relative">
              <label htmlFor={searchId} className="sr-only">
                Search products
              </label>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input
                id={searchId}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search by name, SKU or barcode"
                className="pl-9"
                autoFocus
              />
              {searching && (
                <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground" aria-label="Searching" />
              )}
            </div>

            <p className="text-[11.5px] text-muted-foreground" aria-live="polite">
              {results === null
                ? shown.length
                  ? "Closest products in your catalogue"
                  : "Nothing in your catalogue looks like this line. Search, or create it."
                : shown.length
                  ? `${shown.length} found`
                  : "No products found"}
            </p>

            {shown.length > 0 && (
              <ul className="max-h-[45vh] space-y-1.5 overflow-y-auto pr-1">
                {shown.map((c) => {
                  const current = c.variantId === line.variantId;
                  return (
                    <li key={c.variantId}>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void choose(c.variantId)}
                        className={cn(
                          "flex min-h-12 w-full items-center gap-3 rounded-xl border px-3 py-2 text-left transition-colors",
                          current ? "border-primary bg-primary-tint" : "border-input hover:border-faint hover:bg-muted/50",
                        )}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-foreground">
                            {c.name}
                            {c.variantName && c.variantName !== "Default" ? ` — ${c.variantName}` : ""}
                          </span>
                          <span className="block text-[11.5px] text-muted-foreground">
                            {c.sku}
                            {c.unitName ? ` · as ${c.unitName}` : ""}
                          </span>
                        </span>
                        <span className="shrink-0 text-[11px] text-muted-foreground">{matchLabel(c)}</span>
                        {current && <Check className="h-4 w-4 shrink-0 text-primary" aria-label="Chosen" />}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            {error && (
              <p role="alert" className="text-xs text-danger">
                {error}
              </p>
            )}

            <DialogFooter className="gap-2 sm:justify-between">
              {canCreate ? (
                <Button type="button" variant="outline" onClick={() => setMode("create")}>
                  <PackagePlus className="h-4 w-4" aria-hidden />
                  Not in the catalogue — create it
                </Button>
              ) : (
                <span className="text-[11.5px] text-muted-foreground">
                  Not listed? Ask a manager to add it, or skip the line.
                </span>
              )}
            </DialogFooter>
          </div>
        ) : (
          <CreateProductForm
            kind={kind}
            scanId={scanId}
            line={line}
            onBack={() => setMode("choose")}
            onCreated={(view) => {
              onUpdated(view);
              onOpenChange(false);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function CreateProductForm({
  kind,
  scanId,
  line,
  onBack,
  onCreated,
}: {
  kind: ScanKind;
  scanId: string;
  line: ScanLineView;
  onBack: () => void;
  onCreated: (view: ScanView) => void;
}) {
  const [units, setUnits] = useState<Unit[]>([]);
  const [name, setName] = useState(line.rawText);
  const [unitId, setUnitId] = useState("");
  const [sku, setSku] = useState("");
  // On a purchase invoice the written price is what it cost; on a sale, what it sells for.
  const [sellingPrice, setSellingPrice] = useState(kind === "sale" ? (line.unitPrice ?? "") : "");
  const [purchasePrice, setPurchasePrice] = useState(kind === "purchase" ? (line.unitPrice ?? "") : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ids = useId();

  useEffect(() => {
    api
      .get<Unit[]>("/units")
      .then((rows) => {
        setUnits(rows);
        // Default to "piece" when the paper says nothing better.
        const piece = rows.find((u) => /^(pcs?|piece|nos|each)$/i.test(u.abbreviation) || /^piece/i.test(u.name));
        setUnitId((current) => current || piece?.id || rows[0]?.id || "");
      })
      .catch((err: Error) => setError(err.message));
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onCreated(
        await api.post<ScanView>(`/scans/${kind}/${scanId}/lines/${line.id}/product`, {
          name: name.trim(),
          unitId,
          sku: sku.trim() || undefined,
          sellingPrice: sellingPrice.trim(),
          purchasePrice: purchasePrice.trim() || undefined,
        }),
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <div>
        <label htmlFor={`${ids}-name`} className="mb-1.5 block text-xs font-medium text-foreground">
          Product name
        </label>
        <Input id={`${ids}-name`} value={name} onChange={(e) => setName(e.target.value)} required maxLength={500} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor={`${ids}-unit`} className="mb-1.5 block text-xs font-medium text-foreground">
            Sold by
          </label>
          <Select value={unitId} onValueChange={setUnitId}>
            <SelectTrigger id={`${ids}-unit`}>
              <SelectValue placeholder="Unit" />
            </SelectTrigger>
            <SelectContent>
              {units.map((u) => (
                <SelectItem key={u.id} value={u.id}>
                  {u.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div>
          <label htmlFor={`${ids}-sku`} className="mb-1.5 block text-xs font-medium text-foreground">
            SKU <span className="font-normal text-muted-foreground">(optional)</span>
          </label>
          <Input id={`${ids}-sku`} value={sku} onChange={(e) => setSku(e.target.value)} maxLength={64} />
        </div>
        <div>
          <label htmlFor={`${ids}-sell`} className="mb-1.5 block text-xs font-medium text-foreground">
            Selling price
          </label>
          <Input
            id={`${ids}-sell`}
            value={sellingPrice}
            onChange={(e) => setSellingPrice(e.target.value)}
            inputMode="decimal"
            required
          />
        </div>
        <div>
          <label htmlFor={`${ids}-cost`} className="mb-1.5 block text-xs font-medium text-foreground">
            Cost price <span className="font-normal text-muted-foreground">(optional)</span>
          </label>
          <Input
            id={`${ids}-cost`}
            value={purchasePrice}
            onChange={(e) => setPurchasePrice(e.target.value)}
            inputMode="decimal"
          />
        </div>
      </div>
      <p className="text-[11.5px] text-muted-foreground">
        It&apos;s added to Products marked for review, so its category, barcode and tax can be finished later.
      </p>
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
      <DialogFooter className="gap-2">
        <Button type="button" variant="outline" onClick={onBack} disabled={busy}>
          Back
        </Button>
        <Button type="submit" disabled={busy || !unitId || !name.trim() || !sellingPrice.trim()}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
          Create and use
        </Button>
      </DialogFooter>
    </form>
  );
}
