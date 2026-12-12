"use client";

import React, { useState } from "react";
import { Eye, History, RotateCcw, Rocket, Undo2 } from "lucide-react";
import { THEMES, isThemeId } from "@devsfleet/shared-types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { BLOCK_LABELS, type StoreDraft, type VersionRow } from "./use-store-draft";

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/**
 * The one place a look goes live. Shown on every screen that edits the draft:
 * what is unpublished, a preview on the real shop, publish, discard and history.
 */
export function DraftBar({
  store,
  mayWrite,
  previewPath = "/",
  publishBlocked = false,
}: {
  store: StoreDraft;
  mayWrite: boolean;
  previewPath?: string;
  /** Set while the caller has edits not yet saved to the draft: publishing then would publish the older draft. */
  publishBlocked?: boolean;
}) {
  const { overview, saving } = store;
  const [historyOpen, setHistoryOpen] = useState(false);
  if (!overview) return null;
  const pending = overview.changed.length > 0;
  const changed = overview.changed.map((c) => BLOCK_LABELS[c]).join(", ");

  return (
    <div
      className={`flex flex-col gap-3 rounded-xl border p-3 sm:flex-row sm:items-center sm:justify-between ${pending ? "border-amber-500/40 bg-amber-500/10" : "border-border bg-card"}`}
      role="region"
      aria-label="Draft and publishing"
    >
      <p className="text-xs">
        {pending ? (
          <>
            <span className="font-semibold">Unpublished changes</span> to the {changed}. Shoppers still see the published version.
          </>
        ) : (
          <span className="text-muted-foreground">No unpublished changes. Edits here are saved as a draft until you publish.</span>
        )}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="ghost" onClick={() => setHistoryOpen(true)}><History className="h-4 w-4" /> History</Button>
        <Button size="sm" variant="outline" onClick={() => void store.openPreview(previewPath)}><Eye className="h-4 w-4" /> Preview</Button>
        {mayWrite && (
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={!overview.hasDraft || saving}
              onClick={() => {
                if (window.confirm("Discard every unpublished change to the theme, home page and menus?")) void store.discard();
              }}
            >
              <Undo2 className="h-4 w-4" /> Discard
            </Button>
            <Button size="sm" disabled={!pending || saving || publishBlocked} title={publishBlocked ? "Saving your latest changes first…" : undefined} onClick={() => void store.publish()}><Rocket className="h-4 w-4" /> Publish</Button>
          </>
        )}
      </div>
      <VersionHistory store={store} open={historyOpen} onOpenChange={setHistoryOpen} mayWrite={mayWrite} />
    </div>
  );
}

function VersionHistory({ store, open, onOpenChange, mayWrite }: { store: StoreDraft; open: boolean; onOpenChange: (v: boolean) => void; mayWrite: boolean }) {
  const [rows, setRows] = useState<VersionRow[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = () => {
    setRows(null);
    setFailed(false);
    store.versions().then(setRows).catch(() => setFailed(true));
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (v) load();
        onOpenChange(v);
      }}
    >
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Published versions</DialogTitle>
          <DialogDescription>Restoring a version makes it your draft. Preview it, then publish to bring it back.</DialogDescription>
        </DialogHeader>
        {failed && <p className="text-xs text-destructive">Could not load the history.</p>}
        {!rows && !failed && <p className="text-xs text-muted-foreground">Loading…</p>}
        {rows && rows.length === 0 && <p className="text-xs text-muted-foreground">Nothing published from a draft yet.</p>}
        {rows && rows.length > 0 && (
          <ol className="divide-y divide-border rounded-lg border border-border">
            {rows.map((v, i) => (
              <li key={v.id} className="flex items-center justify-between gap-3 p-3 text-xs">
                <div className="min-w-0">
                  <p className="font-medium">
                    {when(v.createdAt)} {i === 0 && v.label === "Published" && <span className="ml-1 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary-text">Live</span>}
                  </p>
                  <p className="truncate text-muted-foreground">
                    {v.label} · {isThemeId(v.themeId) ? THEMES[v.themeId].label : v.themeId} · {v.sections} home sections{v.publishedBy ? ` · ${v.publishedBy}` : ""}
                  </p>
                </div>
                {mayWrite && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={store.saving}
                    onClick={() => void store.restore(v.id).then((ok) => ok && onOpenChange(false))}
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Restore
                  </Button>
                )}
              </li>
            ))}
          </ol>
        )}
      </DialogContent>
    </Dialog>
  );
}
