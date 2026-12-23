"use client";

import { useEffect, useState } from "react";
import { ImageOff, ZoomIn, ZoomOut } from "lucide-react";
import type { ScanKind } from "@devsfleet/shared-types";
import { apiDownload } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

/**
 * The invoice photo beside the lines read from it.
 *
 * Fetched with the session's token and shown from a blob URL: the photo is
 * never at a public address, because invoices carry names and prices.
 */
export function ScanPhoto({ kind, scanId, pageCount }: { kind: ScanKind; scanId: string; pageCount: number }) {
  const [page, setPage] = useState(1);
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    if (pageCount === 0) return;
    let live = true;
    let objectUrl: string | null = null;
    setUrl(null);
    setFailed(false);
    apiDownload(`/scans/${kind}/${scanId}/pages/${page}`)
      .then(({ blob }) => {
        if (!live) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [kind, scanId, page, pageCount]);

  if (pageCount === 0) {
    return (
      <div className="flex h-40 items-center justify-center rounded-xl border border-dashed border-input text-xs text-muted-foreground">
        No photo kept for this scan
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        {pageCount > 1 ? (
          <div className="flex gap-1" role="group" aria-label="Invoice pages">
            {Array.from({ length: pageCount }, (_, i) => i + 1).map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setPage(n)}
                aria-pressed={n === page}
                className={cn(
                  "h-8 min-w-8 rounded-lg px-2 text-xs font-medium transition-colors",
                  n === page ? "bg-foreground text-background" : "bg-muted text-muted-foreground hover:text-foreground",
                )}
              >
                Page {n}
              </button>
            ))}
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">Invoice photo</span>
        )}
        <Button type="button" variant="outline" size="sm" onClick={() => setZoomed((z) => !z)} disabled={!url}>
          {zoomed ? <ZoomOut className="h-3.5 w-3.5" aria-hidden /> : <ZoomIn className="h-3.5 w-3.5" aria-hidden />}
          {zoomed ? "Fit" : "Zoom"}
        </Button>
      </div>

      <div
        className={cn(
          "relative overflow-auto rounded-xl border border-input bg-muted/40",
          zoomed ? "max-h-[75vh]" : "max-h-[40vh] lg:max-h-[calc(100vh-11rem)]",
        )}
        tabIndex={zoomed ? 0 : -1}
        aria-label={zoomed ? "Zoomed invoice photo, scroll to move around" : undefined}
      >
        {failed ? (
          <div className="flex h-40 flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
            <ImageOff className="h-5 w-5" aria-hidden />
            The photo couldn&apos;t be loaded
          </div>
        ) : url ? (
          // eslint-disable-next-line @next/next/no-img-element -- a blob URL; next/image can't optimise it
          <img
            src={url}
            alt={`Invoice photo, page ${page} of ${pageCount}`}
            className={cn("block", zoomed ? "w-[220%] max-w-none" : "mx-auto h-auto w-full object-contain")}
          />
        ) : (
          <div className="h-64 animate-pulse bg-muted" aria-label="Loading photo" />
        )}
      </div>
    </div>
  );
}
