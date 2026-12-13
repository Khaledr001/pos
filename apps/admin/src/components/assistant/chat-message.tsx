"use client";

import React from "react";
import { AlertCircle, Check, CircleSlash, Loader2, PanelRight, ThumbsDown, ThumbsUp, X } from "lucide-react";
import type { AssistantMessageView, AssistantResultRef } from "@devsfleet/shared-types";
import { parseReply, type Inline } from "@/lib/assistant";
import { cn } from "@/lib/utils";

/** Steps listed under a reply before the rest fold away. */
const STEPS_SHOWN = 4;

function InlineText({ parts }: { parts: Inline[] }) {
  return (
    <>
      {parts.map((p, i) =>
        p.kind === "bold" ? (
          <strong key={i} className="font-semibold text-foreground">
            {p.text}
          </strong>
        ) : p.kind === "code" ? (
          <code key={i} className="rounded bg-sunken px-1 py-0.5 font-mono text-[0.85em]">
            {p.text}
          </code>
        ) : (
          <React.Fragment key={i}>{p.text}</React.Fragment>
        ),
      )}
    </>
  );
}

/** A reply's text, drawn from parsed blocks — never from HTML. */
export function ReplyText({ text }: { text: string }) {
  const blocks = parseReply(text);
  return (
    <div className="space-y-2.5 text-[14.5px] leading-relaxed text-foreground/90 [overflow-wrap:anywhere]">
      {blocks.map((b, i) =>
        b.kind === "p" ? (
          <p key={i} dir="auto" className="whitespace-pre-line">
            <InlineText parts={b.parts} />
          </p>
        ) : b.kind === "ul" ? (
          <ul key={i} dir="auto" className="list-disc space-y-1 pl-5 marker:text-faint">
            {b.items.map((item, j) => (
              <li key={j}>
                <InlineText parts={item} />
              </li>
            ))}
          </ul>
        ) : (
          <ol key={i} dir="auto" className="list-decimal space-y-1 pl-5 marker:text-faint">
            {b.items.map((item, j) => (
              <li key={j}>
                <InlineText parts={item} />
              </li>
            ))}
          </ol>
        ),
      )}
    </div>
  );
}

export function UserMessage({ message }: { message: AssistantMessageView }) {
  return (
    <div className="flex flex-col items-end gap-1">
      <div dir="auto" className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-sunken px-4 py-2.5 text-[14.5px] leading-relaxed text-foreground [overflow-wrap:anywhere]">
        {message.text}
      </div>
      {message.selectedIds.length > 0 && (
        <span className="text-[11.5px] text-faint">with {message.selectedIds.length} selected {message.selectedIds.length === 1 ? "row" : "rows"}</span>
      )}
    </div>
  );
}

export function AssistantMessage({
  message,
  streaming,
  activeResultId,
  onOpenResult,
  onRate,
}: {
  message: AssistantMessageView;
  streaming: boolean;
  activeResultId: string | null;
  onOpenResult: (result: AssistantResultRef) => void;
  onRate: (rating: 1 | -1 | null) => void;
}) {
  const pending = message.status === "pending";
  const waiting = pending && !message.text && message.toolSteps.length === 0;
  // A long trail of lookups pushes the answer down; past four, the rest fold away.
  const [showAllSteps, setShowAllSteps] = React.useState(false);
  const folded = !showAllSteps && message.toolSteps.length > STEPS_SHOWN;
  const steps = folded ? message.toolSteps.slice(0, STEPS_SHOWN - 1) : message.toolSteps;

  return (
    <article className="group/reply flex flex-col gap-2.5" aria-busy={pending}>
      {message.toolSteps.length > 0 && (
        <ul className="flex flex-col gap-1" aria-label="What the assistant checked">
          {steps.map((step, i) => {
            const running = step.detail === undefined && step.ok && pending;
            return (
              <li key={i} className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
                {running ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-primary-text" aria-hidden />
                ) : step.ok ? (
                  <Check className="h-3.5 w-3.5 shrink-0 text-success" aria-hidden />
                ) : (
                  <CircleSlash className="h-3.5 w-3.5 shrink-0 text-faint" aria-hidden />
                )}
                <span>
                  {step.label}
                  {step.detail ? <span className="text-faint"> · {step.detail}</span> : running ? <span className="text-faint">…</span> : null}
                </span>
              </li>
            );
          })}
          {folded && (
            <li>
              <button
                type="button"
                onClick={() => setShowAllSteps(true)}
                className="ml-[22px] text-[12.5px] font-medium text-primary-text hover:underline cursor-pointer"
              >
                and {message.toolSteps.length - steps.length} more checks
              </button>
            </li>
          )}
        </ul>
      )}

      {waiting ? (
        <div className="flex items-center gap-2 text-[13px] text-muted-foreground" role="status">
          <Loader2 className="h-4 w-4 animate-spin text-primary-text" aria-hidden />
          Thinking…
        </div>
      ) : message.text ? (
        <div className={cn(message.status === "error" && "text-danger")}>
          {message.status === "error" && <AlertCircle className="mb-1 h-4 w-4 text-danger" aria-hidden />}
          <ReplyText text={message.text} />
          {pending && streaming && <span className="ml-0.5 inline-block h-4 w-1.5 translate-y-0.5 animate-pulse rounded-sm bg-primary/60" aria-hidden />}
        </div>
      ) : null}

      {message.status === "stopped" && <p className="text-[12px] text-faint">Stopped.</p>}

      {message.results.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {message.results.map((r) => {
            const active = r.id === activeResultId;
            return (
              <button
                key={r.id}
                type="button"
                onClick={() => onOpenResult(r)}
                aria-pressed={active}
                className={cn(
                  "inline-flex max-w-full items-center gap-2 rounded-full border px-3 py-1.5 text-[12.5px] font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30",
                  active ? "border-primary/40 bg-primary-tint text-primary-text" : "border-border bg-raised text-foreground hover:border-faint",
                )}
              >
                <PanelRight className="h-3.5 w-3.5 shrink-0" aria-hidden />
                <span className="truncate">{r.label}</span>
                {r.total !== null && <span className="data shrink-0 text-faint">{r.total}</span>}
              </button>
            );
          })}
        </div>
      )}

      {!pending && message.status !== "error" && (
        <div
          className={cn(
            "flex items-center gap-1 transition-opacity",
            message.rating === null ? "opacity-0 group-hover/reply:opacity-100 focus-within:opacity-100" : "opacity-100",
          )}
        >
          <RateButton label="Helpful" active={message.rating === 1} onClick={() => onRate(message.rating === 1 ? null : 1)}>
            <ThumbsUp className="h-3.5 w-3.5" />
          </RateButton>
          <RateButton label="Not helpful" active={message.rating === -1} onClick={() => onRate(message.rating === -1 ? null : -1)}>
            <ThumbsDown className="h-3.5 w-3.5" />
          </RateButton>
          {message.rating !== null && (
            <span className="ml-1 text-[11.5px] text-faint">
              Thanks for the feedback
              <button type="button" onClick={() => onRate(null)} className="ml-1 inline-flex align-middle text-faint hover:text-foreground cursor-pointer" aria-label="Remove rating">
                <X className="h-3 w-3" />
              </button>
            </span>
          )}
        </div>
      )}
    </article>
  );
}

function RateButton({ label, active, onClick, children }: { label: string; active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={active}
      title={label}
      className={cn(
        "inline-flex h-7 w-7 items-center justify-center rounded-full transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30",
        active ? "bg-primary-tint text-primary-text" : "text-faint hover:bg-accent hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}
