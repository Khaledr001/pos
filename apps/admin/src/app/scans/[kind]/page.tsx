"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { notFound, useParams, useRouter } from "next/navigation";
import { AlertCircle, Camera, ImagePlus, Loader2, ScanLine, X } from "lucide-react";
import { SCAN_KINDS, type ScanKind, type ScanListItem, type ScanUsageView } from "@devsfleet/shared-types";
import { useAuth } from "@/lib/auth-context";
import { api } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { compressPhoto } from "@/components/scans/compress";
import { KIND_COPY, STATUS_BADGE } from "@/components/scans/copy";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const MAX_PAGES = 5;

interface Branch {
  id: string;
  name: string;
}

interface Picked {
  file: File;
  preview: string;
}

export default function ScansPage() {
  const params = useParams<{ kind: string }>();
  const kind = params.kind as ScanKind;
  if (!SCAN_KINDS.includes(kind)) notFound();
  const copy = KIND_COPY[kind];

  const router = useRouter();
  const { user } = useAuth();
  const pinnedBranch = user?.branchId ?? null;

  const [usage, setUsage] = useState<ScanUsageView | null>(null);
  const [scans, setScans] = useState<ScanListItem[] | null>(null);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState("");
  const [pages, setPages] = useState<Picked[]>([]);
  const [preparing, setPreparing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const [u, list] = await Promise.all([
        api.get<ScanUsageView>(`/scans/${kind}/usage`),
        api.get<{ items: ScanListItem[] }>(`/scans/${kind}`, { query: { limit: 30 } }),
      ]);
      setUsage(u);
      setScans(list.items);
    } catch (err) {
      setError((err as Error).message);
      setScans([]);
    }
  }, [kind]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (pinnedBranch) return;
    api
      .get<Branch[]>("/branches")
      .then((rows) => {
        setBranches(rows);
        if (rows.length === 1) setBranchId(rows[0]!.id);
      })
      .catch(() => {});
  }, [pinnedBranch]);

  // Free the preview URLs when the page goes.
  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  useEffect(() => () => pagesRef.current.forEach((p) => URL.revokeObjectURL(p.preview)), []);

  const addFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setError(null);
    setPreparing(true);
    try {
      const room = MAX_PAGES - pages.length;
      if (files.length > room) setError(`An invoice can have up to ${MAX_PAGES} photos.`);
      const added: Picked[] = [];
      for (const file of Array.from(files).slice(0, room)) {
        const small = await compressPhoto(file);
        added.push({ file: small, preview: URL.createObjectURL(small) });
      }
      setPages((p) => [...p, ...added]);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setPreparing(false);
    }
  };

  const removePage = (i: number) =>
    setPages((p) => {
      URL.revokeObjectURL(p[i]!.preview);
      return p.filter((_, n) => n !== i);
    });

  const upload = async () => {
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      for (const p of pages) form.append("pages", p.file);
      const target = pinnedBranch ?? branchId;
      if (target) form.append("branchId", target);
      const { id } = await api.postForm<{ id: string }>(`/scans/${kind}`, form);
      router.push(`/scans/${kind}/${id}`);
    } catch (err) {
      setError((err as Error).message);
      setUploading(false);
    }
  };

  const needsBranch = !pinnedBranch && branches.length > 1;
  const canUpload = pages.length > 0 && !uploading && !preparing && (!needsBranch || !!branchId);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <Link href={copy.back} className="text-xs text-muted-foreground hover:text-foreground">
          ← {copy.backLabel}
        </Link>
        <h1 className="mt-2 text-2xl font-bold tracking-tight text-foreground">{copy.title}</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">{copy.intro}</p>
      </div>

      {usage && !usage.available ? (
        <Card className="flex items-start gap-3 p-4">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
          <div className="text-sm">
            <p className="text-foreground">{usage.reason}</p>
            {usage.reason?.includes("Settings") && (
              <Link href="/settings" className="mt-1 inline-block text-xs font-medium text-primary-text hover:underline">
                Open Settings
              </Link>
            )}
          </div>
        </Card>
      ) : (
        <Card className="space-y-4 p-4 sm:p-5">
          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            onChange={(e) => {
              void addFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <input
            ref={galleryRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            onChange={(e) => {
              void addFiles(e.target.files);
              e.target.value = "";
            }}
          />

          {pages.length === 0 ? (
            <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-input px-4 py-8 text-center">
              <ScanLine className="h-8 w-8 text-muted-foreground" aria-hidden />
              <p className="max-w-sm text-sm text-muted-foreground">
                Lay the invoice flat in good light, with all four corners in the frame.
              </p>
              <div className="flex flex-wrap justify-center gap-2">
                <Button type="button" size="lg" onClick={() => cameraRef.current?.click()} disabled={preparing}>
                  <Camera className="h-4 w-4" aria-hidden />
                  Take photo
                </Button>
                <Button type="button" size="lg" variant="outline" onClick={() => galleryRef.current?.click()} disabled={preparing}>
                  <ImagePlus className="h-4 w-4" aria-hidden />
                  Choose photos
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <ul className="flex gap-3 overflow-x-auto pb-1" aria-label="Invoice pages">
                {pages.map((p, i) => (
                  <li key={p.preview} className="relative shrink-0">
                    {/* eslint-disable-next-line @next/next/no-img-element -- a local preview blob */}
                    <img src={p.preview} alt={`Page ${i + 1}`} className="h-36 w-28 rounded-lg border border-input object-cover" />
                    <span className="absolute bottom-1 left-1 rounded bg-foreground/80 px-1.5 text-[11px] text-background">
                      {i + 1}
                    </span>
                    <button
                      type="button"
                      onClick={() => removePage(i)}
                      aria-label={`Remove page ${i + 1}`}
                      className="absolute -right-2 -top-2 flex h-7 w-7 items-center justify-center rounded-full border border-input bg-raised text-muted-foreground shadow-sm hover:text-foreground"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </li>
                ))}
                {pages.length < MAX_PAGES && (
                  <li className="shrink-0">
                    <button
                      type="button"
                      onClick={() => cameraRef.current?.click()}
                      disabled={preparing}
                      className="flex h-36 w-28 flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-input text-xs text-muted-foreground hover:border-faint hover:text-foreground"
                    >
                      {preparing ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> : <Camera className="h-5 w-5" aria-hidden />}
                      Add page
                    </button>
                  </li>
                )}
              </ul>

              {needsBranch && (
                <div className="max-w-xs">
                  <label htmlFor="scan-branch" className="mb-1.5 block text-xs font-medium text-foreground">
                    Branch
                  </label>
                  <Select value={branchId} onValueChange={setBranchId}>
                    <SelectTrigger id="scan-branch">
                      <SelectValue placeholder="Which branch is this for?" />
                    </SelectTrigger>
                    <SelectContent>
                      {branches.map((b) => (
                        <SelectItem key={b.id} value={b.id}>
                          {b.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-muted-foreground">
                  {usage?.remaining != null ? `${usage.remaining} scans left this month` : "\u00a0"}
                </p>
                <Button type="button" size="lg" onClick={() => void upload()} disabled={!canUpload}>
                  {uploading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                  {uploading ? "Uploading…" : "Read invoice"}
                </Button>
              </div>
            </div>
          )}

          {error && (
            <p role="alert" className="flex items-center gap-2 text-xs text-danger">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden />
              {error}
            </p>
          )}
        </Card>
      )}

      <section aria-labelledby="recent-scans" className="space-y-2">
        <h2 id="recent-scans" className="text-sm font-semibold text-foreground">
          Recent scans
        </h2>
        {scans === null ? (
          <div className="h-24 animate-pulse rounded-xl bg-muted" />
        ) : scans.length === 0 ? (
          <p className="text-sm text-muted-foreground">No invoices scanned yet.</p>
        ) : (
          <ul className="divide-y divide-input overflow-hidden rounded-xl border border-input bg-raised">
            {scans.map((s) => (
              <li key={s.id}>
                <Link
                  href={`/scans/${kind}/${s.id}`}
                  className="flex min-h-14 items-center gap-3 px-4 py-2.5 transition-colors hover:bg-muted/50"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-foreground">
                      {s.partyName ?? (s.status === "reading" ? "Reading…" : `Unnamed ${copy.party.toLowerCase()}`)}
                      {s.invoiceNumber ? ` · #${s.invoiceNumber}` : ""}
                    </span>
                    <span className="block text-[11.5px] text-muted-foreground">
                      {new Date(s.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
                      {s.createdByName ? ` by ${s.createdByName}` : ""}
                      {s.lineCount ? ` · ${s.lineCount} lines` : ""}
                      {s.result ? ` · ${s.result.number}` : ""}
                    </span>
                  </span>
                  <Badge variant={STATUS_BADGE[s.status].variant} className={cn("shrink-0")}>
                    {STATUS_BADGE[s.status].label}
                  </Badge>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
