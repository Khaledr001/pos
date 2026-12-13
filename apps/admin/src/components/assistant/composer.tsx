"use client";

import React, { useEffect, useRef, useState } from "react";
import { ArrowUp, Square, X } from "lucide-react";
import { ASSISTANT_LIMITS } from "@devsfleet/shared-types";
import { cn } from "@/lib/utils";

/** The counter appears this close to the limit, not before: it is noise until it matters. */
const COUNTER_FROM = ASSISTANT_LIMITS.messageChars - 400;

export function Composer({
  streaming,
  disabled,
  disabledReason,
  selectedCount,
  onClearSelection,
  onSend,
  onStop,
  autoFocus,
}: {
  streaming: boolean;
  disabled: boolean;
  disabledReason: string | null;
  selectedCount: number;
  onClearSelection: () => void;
  onSend: (text: string) => Promise<boolean>;
  onStop: () => void;
  autoFocus?: boolean;
}) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);

  // Grow with the text, up to about eight lines; past that it scrolls.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [text]);

  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);

  const trimmed = text.trim();
  const over = text.length > ASSISTANT_LIMITS.messageChars;
  const canSend = !!trimmed && !over && !streaming && !sending && !disabled;

  const submit = async () => {
    if (!canSend) return;
    setSending(true);
    const ok = await onSend(trimmed);
    setSending(false);
    if (ok) setText("");
    ref.current?.focus();
  };

  return (
    <form
      className="rounded-2xl bg-raised shadow-raised ring-1 ring-border/60 focus-within:ring-2 focus-within:ring-primary/30 transition-shadow"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {selectedCount > 0 && (
        <div className="flex items-center gap-2 px-4 pt-3 text-[12.5px] text-muted-foreground">
          <span className="rounded-full bg-primary-tint px-2.5 py-0.5 font-medium text-primary-text">
            {selectedCount} selected {selectedCount === 1 ? "row" : "rows"} will go with your message
          </span>
          <button type="button" onClick={onClearSelection} className="inline-flex items-center gap-1 text-faint hover:text-foreground cursor-pointer">
            <X className="h-3.5 w-3.5" aria-hidden /> Clear
          </button>
        </div>
      )}
      <label htmlFor="assistant-input" className="sr-only">
        Ask the assistant
      </label>
      <textarea
        id="assistant-input"
        ref={ref}
        rows={1}
        value={text}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void submit();
          }
        }}
        placeholder={disabled ? (disabledReason ?? "The assistant isn't available") : "Ask about sales, stock, customers…"}
        aria-describedby="assistant-input-help"
        className="block max-h-[200px] w-full resize-none bg-transparent px-4 pt-3.5 pb-1 text-[15px] leading-relaxed text-foreground placeholder:text-faint focus:outline-none disabled:cursor-not-allowed"
      />
      <div className="flex items-center justify-between gap-3 px-3 pb-2.5 pt-1">
        <p id="assistant-input-help" className="pl-1 text-[11.5px] text-faint">
          {text.length >= COUNTER_FROM ? (
            <span className={cn("data", over && "font-medium text-danger")} aria-live="polite">
              {text.length} / {ASSISTANT_LIMITS.messageChars}
            </span>
          ) : (
            <span className="hidden sm:inline">Enter to send · Shift + Enter for a new line</span>
          )}
        </p>
        {streaming ? (
          <button
            type="button"
            onClick={onStop}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-foreground px-3.5 text-[13px] font-medium text-background transition-opacity hover:opacity-90 cursor-pointer focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40"
          >
            <Square className="h-3 w-3 fill-current" aria-hidden />
            Stop
          </button>
        ) : (
          <button
            type="submit"
            disabled={!canSend}
            aria-label="Send"
            className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-accent transition-[background-color,opacity] hover:bg-primary-hover disabled:opacity-35 disabled:shadow-none cursor-pointer disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40"
          >
            <ArrowUp className="h-4 w-4" />
          </button>
        )}
      </div>
    </form>
  );
}
