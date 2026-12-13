"use client";

import { useEffect, useSyncExternalStore } from "react";
import type { AssistantUsageView } from "@devsfleet/shared-types";
import { api } from "./api-client";

/**
 * Whether the assistant is available here, and the month's allowance.
 *
 * Shared by the sidebar, the header button and the page, so the menu and the
 * page agree and `/assistant/usage` is asked once per session, then again
 * after each reply (which is when the allowance moves).
 */
let current: AssistantUsageView | null = null;
let requested = false;
const listeners = new Set<() => void>();

export function setAssistantUsage(usage: AssistantUsageView | null): void {
  current = usage;
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** `enabled` is false until there is a session that holds `assistant:use`. */
export function useAssistantUsage(enabled: boolean): AssistantUsageView | null {
  const usage = useSyncExternalStore(subscribe, () => current, () => null);
  useEffect(() => {
    if (!enabled || requested) return;
    requested = true;
    api
      .get<AssistantUsageView>("/assistant/usage")
      .then(setAssistantUsage)
      .catch(() => {
        requested = false;
      });
  }, [enabled]);
  return enabled ? usage : null;
}

/** "renews 1 Jan" — the allowance's renewal in words. */
export function renewsLabel(iso: string): string {
  const date = new Date(`${iso}T00:00:00Z`);
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(date);
}

export type Inline = { kind: "text" | "bold" | "code"; text: string };
export type Block = { kind: "p"; parts: Inline[] } | { kind: "ul" | "ol"; items: Inline[][] };

/**
 * The little markdown a reply may use: paragraphs, bullet and numbered lists,
 * **bold** and `code`. Parsed to plain data and drawn as React elements —
 * never as HTML — so a reply can't carry a link, an image or markup, whatever
 * a product name or a note managed to put into it.
 */
export function parseReply(text: string): Block[] {
  const blocks: Block[] = [];
  for (const chunk of text.replace(/\r/g, "").split(/\n{2,}/)) {
    const lines = chunk.split("\n").filter((l) => l.trim());
    if (!lines.length) continue;
    const bullet = /^\s*[-*•]\s+/;
    const numbered = /^\s*\d+[.)]\s+/;
    if (lines.every((l) => bullet.test(l))) {
      blocks.push({ kind: "ul", items: lines.map((l) => inline(l.replace(bullet, ""))) });
    } else if (lines.every((l) => numbered.test(l))) {
      blocks.push({ kind: "ol", items: lines.map((l) => inline(l.replace(numbered, ""))) });
    } else {
      // A paragraph that opens a list ("Top three:\n- a\n- b") splits in two.
      const firstItem = lines.findIndex((l) => bullet.test(l) || numbered.test(l));
      if (firstItem > 0 && lines.slice(firstItem).every((l) => bullet.test(l) || numbered.test(l))) {
        blocks.push({ kind: "p", parts: inline(lines.slice(0, firstItem).join(" ")) });
        const rest = lines.slice(firstItem);
        const isNumbered = numbered.test(rest[0]!);
        blocks.push({ kind: isNumbered ? "ol" : "ul", items: rest.map((l) => inline(l.replace(isNumbered ? numbered : bullet, ""))) });
      } else {
        blocks.push({ kind: "p", parts: inline(lines.join("\n")) });
      }
    }
  }
  return blocks;
}

function inline(text: string): Inline[] {
  const parts: Inline[] = [];
  const pattern = /\*\*([^*]+)\*\*|`([^`]+)`/g;
  let last = 0;
  for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
    if (m.index > last) parts.push({ kind: "text", text: text.slice(last, m.index) });
    parts.push(m[1] !== undefined ? { kind: "bold", text: m[1] } : { kind: "code", text: m[2]! });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ kind: "text", text: text.slice(last) });
  return parts;
}
