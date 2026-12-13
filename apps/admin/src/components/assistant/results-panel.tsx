"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, ChevronLeft, ChevronRight, Loader2, X } from "lucide-react";
import { ASSISTANT_LIMITS, type AssistantResultKind, type AssistantResultRef, type AssistantResultView } from "@devsfleet/shared-types";
import { api } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { BarChart } from "@/components/ui/bar-chart";
import type { Selection } from "./use-assistant";

/** Lists whose rows can be ticked and sent with the next question. */
const SELECTABLE: ReadonlySet<AssistantResultKind> = new Set(["products", "stock", "low_stock", "reorder", "top_products", "sales", "customers"]);

export function ResultsPanel({
  result,
  selection,
  onSelectionChange,
  onClose,
}: {
  result: AssistantResultRef | null;
  selection: Selection | null;
  onSelectionChange: (selection: Selection | null) => void;
  onClose?: () => void;
}) {
  const [page, setPage] = useState(1);
  const [view, setView] = useState<AssistantResultView | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setPage(1), [result?.id]);

  useEffect(() => {
    if (!result) {
      setView(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .get<AssistantResultView>(`/assistant/results/${result.id}`, { query: { page } })
      .then((v) => !cancelled && setView(v))
      .catch((e: Error) => !cancelled && setError(e.message || "This result couldn't be loaded."))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [result, page]);

  if (!result) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 px-8 text-center">
        <p className="text-sm font-medium text-foreground">Results show up here</p>
        <p className="max-w-xs text-[13px] leading-relaxed text-muted-foreground">
          Lists, totals and charts the assistant finds open in this panel, loaded fresh from your records each time.
        </p>
      </div>
    );
  }

  const selectable = SELECTABLE.has(result.kind);
  const picked = new Set(selection?.resultId === result.id ? selection.ids : []);
  const full = picked.size >= ASSISTANT_LIMITS.selectedIds;
  const toggle = (id: string) => {
    const next = new Set(picked);
    if (next.has(id)) next.delete(id);
    else if (!full) next.add(id);
    onSelectionChange(next.size ? { resultId: result.id, ids: [...next] } : null);
  };
  const pages = view ? Math.max(1, Math.ceil(view.total / view.pageSize)) : 1;

  return (
    <section className="flex h-full min-h-0 flex-col" aria-labelledby="assistant-result-title">
      <header className="flex items-start gap-3 border-b border-border/70 px-5 pb-3.5 pt-4">
        <div className="min-w-0 flex-1">
          <h2 id="assistant-result-title" className="text-[15px] font-semibold leading-snug text-foreground [overflow-wrap:anywhere]">
            {result.label}
          </h2>
          <p className="mt-0.5 text-[12.5px] text-muted-foreground">
            {view ? `${view.total} ${view.total === 1 ? "row" : "rows"}` : " "}
            {selectable && view && view.rows.length > 0 && (
              <span className="text-faint"> · tick up to {ASSISTANT_LIMITS.selectedIds} to ask about them</span>
            )}
          </p>
        </div>
        {view?.href && (
          <Link
            href={view.href}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-3 text-[12.5px] font-medium text-primary-text hover:bg-primary-tint transition-colors"
          >
            Open
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
          </Link>
        )}
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close results"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </header>

      <div className="min-h-0 flex-1 overflow-auto">
        {loading && !view ? (
          <div className="flex items-center justify-center gap-2 py-16 text-[13px] text-muted-foreground" role="status">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading…
          </div>
        ) : error ? (
          <p className="px-5 py-10 text-center text-[13px] text-danger" role="alert">
            {error}
          </p>
        ) : view ? (
          <div className={cn("transition-opacity", loading && "opacity-60")}>
            {view.chart && view.chart.length > 1 && <BarChart data={view.chart} label={result.label} className="border-b border-border/70 px-5 pb-3 pt-4" />}
            {view.rows.length === 0 ? (
              <p className="px-5 py-10 text-center text-[13px] text-muted-foreground">Nothing to show any more: this has changed since the assistant looked.</p>
            ) : (
              <table className="w-full border-separate border-spacing-0 text-[13px]">
                <thead className="sticky top-0 z-10 bg-card">
                  <tr>
                    {selectable && (
                      <th scope="col" className="w-10 border-b border-border/70 py-2 pl-5">
                        <span className="sr-only">Select</span>
                      </th>
                    )}
                    {view.columns.map((c) => (
                      <th
                        key={c.key}
                        scope="col"
                        className={cn(
                          "border-b border-border/70 px-3 py-2 text-[11.5px] font-medium text-muted-foreground first:pl-5 last:pr-5",
                          c.align === "end" ? "text-right" : "text-left",
                        )}
                      >
                        {c.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {view.rows.map((row, i) => {
                    const checked = picked.has(row.id);
                    return (
                      <tr key={`${row.id}:${i}`} className={cn("hover:bg-sunken/60", checked && "bg-primary-tint/50")}>
                        {selectable && (
                          <td className="border-b border-border/40 py-2 pl-5 align-top">
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={!checked && full}
                              onChange={() => toggle(row.id)}
                              aria-label={`Select ${String(row[view.columns[0]!.key] ?? "row")}`}
                              className="mt-0.5 h-4 w-4 cursor-pointer accent-[var(--color-primary)] disabled:cursor-not-allowed"
                            />
                          </td>
                        )}
                        {view.columns.map((c) => (
                          <td
                            key={c.key}
                            className={cn(
                              "border-b border-border/40 px-3 py-2 align-top text-foreground first:pl-5 last:pr-5 [overflow-wrap:anywhere]",
                              c.align === "end" ? "data whitespace-nowrap text-right" : "text-left",
                            )}
                          >
                            {row[c.key] ?? "—"}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        ) : null}
      </div>

      {view && pages > 1 && (
        <footer className="flex items-center justify-between border-t border-border/70 px-5 py-2.5 text-[12.5px] text-muted-foreground">
          <span>
            Page {page} of {pages}
          </span>
          <div className="flex gap-1">
            <button
              type="button"
              disabled={page <= 1 || loading}
              onClick={() => setPage((p) => p - 1)}
              aria-label="Previous page"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full hover:bg-accent disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={page >= pages || loading}
              onClick={() => setPage((p) => p + 1)}
              aria-label="Next page"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full hover:bg-accent disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </footer>
      )}
    </section>
  );
}
