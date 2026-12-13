"use client";

import React, { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowDown, ChevronDown, MessageSquarePlus, Pencil, Sparkles, Trash2 } from "lucide-react";
import { hasPermission, type Permission } from "@devsfleet/shared-types";
import { useAuth } from "@/lib/auth-context";
import { renewsLabel, useAssistantUsage } from "@/lib/assistant";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { AssistantMessage, UserMessage } from "@/components/assistant/chat-message";
import { Composer } from "@/components/assistant/composer";
import { ResultsPanel } from "@/components/assistant/results-panel";
import { useAssistant } from "@/components/assistant/use-assistant";

export default function AssistantPage() {
  // useSearchParams needs a Suspense boundary or the production build fails.
  return (
    <Suspense fallback={null}>
      <AssistantScreen />
    </Suspense>
  );
}

/** Where the divider sits, as the panel's share of the width. Remembered per browser. */
const PANEL_KEY = "devsfleet_assistant_panel";
const PANEL_DEFAULT = 42;
const PANEL_MIN = 28;
const PANEL_MAX = 62;

/** Questions to start from, each shown only to someone who could get an answer. */
const SUGGESTIONS: Array<{ group: string; permission: Permission; questions: string[] }> = [
  { group: "Stock", permission: "inventory:read", questions: ["Which items are running low?", "How much stock do we have of cable?"] },
  { group: "Sales", permission: "report:read", questions: ["How did we do this week?", "What sold best last month?"] },
  { group: "Customers", permission: "customer:read", questions: ["Who owes us the most?"] },
];

function AssistantScreen() {
  const router = useRouter();
  const params = useSearchParams();
  const { user } = useAuth();
  const permissions = useMemo(() => (user?.permissions ?? []) as Permission[], [user]);
  const usage = useAssistantUsage(hasPermission(permissions, "assistant:use"));

  const a = useAssistant(params.get("chat"));

  // Keep the URL on the open chat, so a reload or a shared link lands in it.
  useEffect(() => {
    const inUrl = params.get("chat");
    if ((a.chatId ?? null) !== inUrl) router.replace(a.chatId ? `/assistant?chat=${a.chatId}` : "/assistant", { scroll: false });
  }, [a.chatId, params, router]);

  // ── Divider ──
  const [panelPct, setPanelPct] = useState(PANEL_DEFAULT);
  const splitRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const stored = Number(localStorage.getItem(PANEL_KEY));
    if (stored >= PANEL_MIN && stored <= PANEL_MAX) setPanelPct(stored);
  }, []);
  const setPanel = useCallback((pct: number) => {
    const clamped = Math.round(Math.min(PANEL_MAX, Math.max(PANEL_MIN, pct)));
    setPanelPct(clamped);
    try {
      localStorage.setItem(PANEL_KEY, String(clamped));
    } catch {
      // Not remembered; still works.
    }
  }, []);
  const startDrag = (e: React.PointerEvent) => {
    const box = splitRef.current?.getBoundingClientRect();
    if (!box) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => setPanel(((box.right - ev.clientX) / box.width) * 100);
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  // ── Bottom sheet on small screens ──
  const [isWide, setIsWide] = useState(true);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const sync = () => setIsWide(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  const [sheetOpen, setSheetOpen] = useState(false);

  // ── Scrolling: follow the reply while the reader is at the bottom ──
  const scrollRef = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  const onScroll = () => {
    const el = scrollRef.current;
    if (el) setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
  };
  const toBottom = (smooth = true) => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  };
  useLayoutEffect(() => {
    if (atBottom) toBottom(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a.messages]);
  // Opening a chat starts at its latest message, once the messages are in.
  useEffect(() => {
    if (a.loadingChat) return;
    setAtBottom(true);
    requestAnimationFrame(() => toBottom(false));
  }, [a.chatId, a.loadingChat]);

  // ── Rename / delete ──
  const current = a.chats.find((c) => c.id === a.chatId) ?? null;
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const unavailable = usage && !usage.available ? usage.reason : null;
  const usedUp = usage?.available && !usage.unlimited && usage.percentLeft <= 0;
  const suggestions = SUGGESTIONS.filter((s) => hasPermission(permissions, s.permission));
  const lastReplyIndex = a.messages.map((m) => m.role).lastIndexOf("assistant");

  const openResult = (r: Parameters<typeof a.setOpenResult>[0]) => {
    a.setOpenResult(r);
    if (!isWide) setSheetOpen(true);
  };

  const panel = (
    <ResultsPanel
      result={a.openResult}
      selection={a.selection}
      onSelectionChange={a.setSelection}
      onClose={!isWide ? () => setSheetOpen(false) : a.openResult ? () => a.setOpenResult(null) : undefined}
    />
  );

  return (
    <div className="assistant-accent -mx-3 -mb-6 flex h-[calc(100dvh-4.75rem)] min-h-[480px] flex-col sm:-mx-4 md:-mx-6">
      <div ref={splitRef} className="flex min-h-0 flex-1">
        {/* ── Chat ── */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center gap-2 px-3 pb-2 pt-1 sm:px-4 md:px-6">
            <h1 className="sr-only">Assistant</h1>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="inline-flex h-9 min-w-0 max-w-[min(26rem,100%)] items-center gap-1.5 rounded-full px-3 text-[14px] font-semibold text-foreground hover:bg-accent cursor-pointer focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30"
                >
                  <span className="truncate">{current?.title ?? "New chat"}</span>
                  <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="assistant-accent w-72 max-h-[60vh] overflow-y-auto rounded-xl p-1.5">
                {current && (
                  <>
                    <DropdownMenuItem onSelect={() => setRenaming(current.title)}>
                      <Pencil className="h-4 w-4" /> Rename this chat
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setDeleting(true)} className="text-danger focus:text-danger">
                      <Trash2 className="h-4 w-4" /> Delete this chat
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                  </>
                )}
                <DropdownMenuLabel className="text-[11.5px] font-medium text-faint">Recent chats</DropdownMenuLabel>
                {a.chats.length === 0 ? (
                  <p className="px-2 py-1.5 text-[13px] text-muted-foreground">No chats yet.</p>
                ) : (
                  a.chats.map((c) => (
                    <DropdownMenuItem key={c.id} onSelect={() => a.setChatId(c.id)} className={cn(c.id === a.chatId && "bg-accent")}>
                      <span className="truncate">{c.title}</span>
                    </DropdownMenuItem>
                  ))
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            <Button variant="ghost" size="sm" onClick={() => a.setChatId(null)} disabled={!a.chatId} className="shrink-0">
              <MessageSquarePlus /> <span className="hidden sm:inline">New chat</span>
            </Button>
            <div className="ml-auto">{usage?.available && !usage.unlimited && <Allowance percent={usage.percentLeft} renewsOn={usage.renewsOn} />}</div>
          </div>

          <div ref={scrollRef} onScroll={onScroll} className="relative min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-7 px-4 pb-6 pt-4 sm:px-6">
              {a.messages.length === 0 && !a.loadingChat ? (
                <EmptyState
                  disabled={!!unavailable || !!usedUp}
                  suggestions={suggestions}
                  onAsk={(q) => void a.send(q)}
                />
              ) : (
                a.messages.map((m, i) =>
                  m.role === "user" ? (
                    <UserMessage key={m.id} message={m} />
                  ) : (
                    <AssistantMessage
                      key={m.id}
                      message={m}
                      streaming={a.streaming && i === lastReplyIndex}
                      activeResultId={a.openResult?.id ?? null}
                      onOpenResult={openResult}
                      onRate={(rating) => void a.rate(m.id, rating)}
                    />
                  ),
                )
              )}
            </div>
          </div>

          <div className="relative mx-auto w-full max-w-3xl px-3 pb-4 pt-1 sm:px-6">
            {!atBottom && a.messages.length > 0 && (
              <button
                type="button"
                onClick={() => toBottom()}
                className="absolute -top-11 left-1/2 inline-flex h-8 -translate-x-1/2 items-center gap-1.5 rounded-full bg-raised px-3 text-[12.5px] font-medium text-foreground shadow-pop cursor-pointer"
              >
                <ArrowDown className="h-3.5 w-3.5" aria-hidden /> Latest
              </button>
            )}
            {a.error && (
              <p className="mb-2 rounded-xl bg-danger-tint px-3.5 py-2 text-[13px] text-danger" role="alert">
                {a.error}
              </p>
            )}
            {unavailable ? (
              <p className="rounded-2xl bg-sunken px-4 py-3.5 text-[13.5px] text-muted-foreground">{unavailable}</p>
            ) : usedUp ? (
              <p className="rounded-2xl bg-sunken px-4 py-3.5 text-[13.5px] text-muted-foreground">
                This month&apos;s assistant allowance is used up. It renews on {renewsLabel(usage!.renewsOn)}.
              </p>
            ) : (
              <Composer
                streaming={a.streaming}
                disabled={!usage}
                disabledReason={null}
                selectedCount={a.selection?.ids.length ?? 0}
                onClearSelection={() => a.setSelection(null)}
                onSend={a.send}
                onStop={() => void a.stop()}
                autoFocus
              />
            )}
            <p className="mt-2 text-center text-[11px] text-faint">The assistant reads your records and can be wrong. Check figures in the panel before acting on them.</p>
          </div>
        </div>

        {/* ── Results panel (desktop) ── */}
        {isWide && (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize results panel"
              aria-valuemin={PANEL_MIN}
              aria-valuemax={PANEL_MAX}
              aria-valuenow={panelPct}
              tabIndex={0}
              onPointerDown={startDrag}
              onDoubleClick={() => setPanel(PANEL_DEFAULT)}
              onKeyDown={(e) => {
                if (e.key === "ArrowLeft") setPanel(panelPct + 2);
                else if (e.key === "ArrowRight") setPanel(panelPct - 2);
                else if (e.key === "Home") setPanel(PANEL_MAX);
                else if (e.key === "End") setPanel(PANEL_MIN);
                else return;
                e.preventDefault();
              }}
              title="Drag to resize · double-click to reset"
              className="group relative w-3 shrink-0 cursor-col-resize touch-none focus-visible:outline-none"
            >
              <span className="absolute inset-y-4 left-1/2 w-px -translate-x-1/2 bg-border transition-colors group-hover:bg-primary/50 group-focus-visible:w-[3px] group-focus-visible:bg-primary" />
            </div>
            <aside style={{ width: `${panelPct}%` }} className="mb-4 mr-3 min-w-0 shrink-0 overflow-hidden rounded-panel bg-card shadow-panel md:mr-6" aria-label="Results">
              {panel}
            </aside>
          </>
        )}
      </div>

      {!isWide && (
        <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
          <SheetContent
            aria-describedby={undefined}
            className="assistant-accent inset-x-0 bottom-0 top-auto h-[82dvh] max-w-none rounded-none rounded-t-panel data-[state=open]:animate-fade-in-up sm:max-w-none md:max-w-none lg:max-w-none [&>button:last-child]:hidden"
          >
            <SheetTitle className="sr-only">Results</SheetTitle>
            <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-border" aria-hidden />
            {panel}
          </SheetContent>
        </Sheet>
      )}

      <Dialog open={renaming !== null} onOpenChange={(open) => !open && setRenaming(null)}>
        <DialogContent className="assistant-accent sm:max-w-md">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const title = renaming?.trim();
              if (current && title) void a.rename(current.id, title).then(() => setRenaming(null));
            }}
          >
            <DialogHeader>
              <DialogTitle>Rename chat</DialogTitle>
            </DialogHeader>
            <label htmlFor="chat-title" className="mt-4 block text-[13px] font-medium text-foreground">
              Name
            </label>
            <Input id="chat-title" className="mt-1.5" maxLength={120} value={renaming ?? ""} onChange={(e) => setRenaming(e.target.value)} autoFocus />
            <DialogFooter className="mt-5">
              <Button type="button" variant="outline" onClick={() => setRenaming(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!renaming?.trim()}>
                Save name
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={deleting} onOpenChange={setDeleting}>
        <DialogContent className="assistant-accent sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete this chat?</DialogTitle>
            <DialogDescription>&ldquo;{current?.title}&rdquo; and its results will be removed from your chats.</DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-4">
            <Button variant="outline" onClick={() => setDeleting(false)}>
              Keep it
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (current) void a.remove(current.id).then(() => setDeleting(false));
              }}
            >
              Delete chat
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Allowance({ percent, renewsOn }: { percent: number; renewsOn: string }) {
  const low = percent <= 15;
  return (
    <div className="flex items-center gap-2" title={`${percent}% of this month's assistant allowance left · renews ${renewsLabel(renewsOn)}`}>
      <div
        className="h-1.5 w-16 overflow-hidden rounded-full bg-sunken"
        role="meter"
        aria-label="Assistant allowance left this month"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <div className={cn("h-full rounded-full", low ? "bg-warning" : "bg-primary/70")} style={{ width: `${percent}%` }} />
      </div>
      <span className={cn("hidden whitespace-nowrap text-[12px] sm:inline", low ? "text-warning" : "text-muted-foreground")}>
        {percent}% left · renews {renewsLabel(renewsOn)}
      </span>
    </div>
  );
}

function EmptyState({
  disabled,
  suggestions,
  onAsk,
}: {
  disabled: boolean;
  suggestions: typeof SUGGESTIONS;
  onAsk: (question: string) => void;
}) {
  return (
    <div className="flex flex-col items-start gap-7 pt-[8vh]">
      <div>
        <span className="mb-4 inline-flex h-10 w-10 items-center justify-center rounded-2xl bg-primary-tint text-primary-text">
          <Sparkles className="h-5 w-5" aria-hidden />
        </span>
        <h2 className="text-[22px] font-semibold tracking-tight text-foreground">What do you want to know about the shop?</h2>
        <p className="mt-1.5 max-w-lg text-[14px] leading-relaxed text-muted-foreground">
          Ask in your own words, in English, Arabic or Bengali. The assistant looks it up in your sales, stock and customer records, with the same access you have, and never changes anything.
        </p>
      </div>
      {suggestions.length > 0 && (
        <div className="grid w-full gap-5 sm:grid-cols-3">
          {suggestions.map((s) => (
            <div key={s.group} className="flex flex-col gap-2">
              <h3 className="text-[12px] font-medium text-faint">{s.group}</h3>
              {s.questions.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={disabled}
                  onClick={() => onAsk(q)}
                  className="rounded-xl bg-raised px-3.5 py-2.5 text-left text-[13.5px] leading-snug text-foreground shadow-raised transition-colors hover:text-primary-text disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30"
                >
                  {q}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
