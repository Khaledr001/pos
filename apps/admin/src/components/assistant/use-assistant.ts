"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AssistantChatSummary,
  AssistantChatView,
  AssistantMessageView,
  AssistantResultRef,
  AssistantRunEvent,
  AssistantSendResult,
} from "@devsfleet/shared-types";
import { api, apiEventStream } from "@/lib/api-client";
import { setAssistantUsage } from "@/lib/assistant";

export interface Selection {
  resultId: string;
  ids: string[];
}

/** Reconnect attempts for one reply before falling back to reloading the chat. */
const RECONNECTS = 5;

/**
 * Everything the assistant page holds: the chat list, the open chat, and the
 * reply being written. A reply is followed on its event stream; if the
 * connection drops, it reconnects from the last event it saw, so the text
 * picks up where it stopped rather than starting again.
 */
export function useAssistant(initialChatId: string | null) {
  const [chats, setChats] = useState<AssistantChatSummary[]>([]);
  const [chatId, setChatId] = useState<string | null>(initialChatId);
  const [messages, setMessages] = useState<AssistantMessageView[]>([]);
  const [loadingChat, setLoadingChat] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [streamingRun, setStreamingRun] = useState<string | null>(null);
  const [openResult, setOpenResult] = useState<AssistantResultRef | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);

  const followers = useRef(new Map<string, AbortController>());
  const chatRef = useRef(chatId);
  chatRef.current = chatId;
  /** A chat `send` just created: it is already on screen, so opening it must not reset it. */
  const justCreated = useRef<string | null>(null);

  const refreshChats = useCallback(async () => {
    try {
      setChats(await api.get<AssistantChatSummary[]>("/assistant/chats"));
    } catch {
      // The list is a convenience; the open chat still works without it.
    }
  }, []);

  const patchMessage = useCallback((id: string, fn: (m: AssistantMessageView) => AssistantMessageView) => {
    setMessages((list) => list.map((m) => (m.id === id ? fn(m) : m)));
  }, []);

  const loadChat = useCallback(async (id: string) => {
    const chat = await api.get<AssistantChatView>(`/assistant/chats/${id}`);
    if (chatRef.current !== id) return null;
    setMessages(chat.messages);
    return chat;
  }, []);

  /** Follow a reply's events until it is done, reconnecting if the stream drops. */
  const follow = useCallback(
    async (runId: string, replyId: string) => {
      if (followers.current.has(runId)) return;
      const controller = new AbortController();
      followers.current.set(runId, controller);
      setStreamingRun(runId);
      let after = 0;
      let finished = false;
      let openedOne = false;

      const onEvent = (event: AssistantRunEvent) => {
        after = Math.max(after, event.seq);
        switch (event.type) {
          case "text":
            patchMessage(replyId, (m) => ({ ...m, text: m.text + event.data.delta }));
            break;
          case "tool":
            patchMessage(replyId, (m) => {
              const steps = [...m.toolSteps];
              steps[event.data.index] = event.data.step;
              return { ...m, toolSteps: steps };
            });
            break;
          case "result":
            patchMessage(replyId, (m) => ({ ...m, results: [...m.results.filter((r) => r.id !== event.data.id), event.data] }));
            // The first thing a reply finds goes straight to the panel.
            if (!openedOne) {
              openedOne = true;
              setOpenResult(event.data);
            }
            break;
          case "done":
            finished = true;
            patchMessage(replyId, (m) => ({ ...m, text: event.data.text, status: event.data.status }));
            if (event.data.usage) setAssistantUsage(event.data.usage);
            break;
          case "error":
            finished = true;
            patchMessage(replyId, (m) => ({ ...m, status: "error", text: m.text || event.data.message }));
            break;
        }
      };

      try {
        for (let attempt = 0; attempt <= RECONNECTS && !finished && !controller.signal.aborted; attempt++) {
          // A reconnect starts from scratch on screen only if nothing arrived yet.
          if (attempt > 0) await new Promise((r) => setTimeout(r, Math.min(500 * 2 ** attempt, 5000)));
          try {
            await apiEventStream<AssistantRunEvent>(`/assistant/runs/${runId}/events`, { signal: controller.signal, query: { after }, onEvent });
          } catch {
            if (controller.signal.aborted) return;
          }
        }
        if (!finished && !controller.signal.aborted && chatRef.current) {
          // The stream couldn't be followed; the saved chat has the answer.
          await loadChat(chatRef.current).catch(() => undefined);
        }
      } finally {
        followers.current.delete(runId);
        setStreamingRun((current) => (current === runId ? null : current));
        if (finished) void refreshChats();
      }
    },
    [loadChat, patchMessage, refreshChats],
  );

  // Open a chat: load it, and pick up a reply still being written.
  useEffect(() => {
    if (chatId && justCreated.current === chatId) {
      justCreated.current = null;
      return;
    }
    for (const c of followers.current.values()) c.abort();
    followers.current.clear();
    setStreamingRun(null);
    setOpenResult(null);
    setSelection(null);
    setError(null);
    if (!chatId) {
      setMessages([]);
      return;
    }
    setLoadingChat(true);
    loadChat(chatId)
      .then((chat) => {
        if (!chat) return;
        const pending = [...chat.messages].reverse().find((m) => m.role === "assistant" && m.status === "pending" && m.runId);
        if (pending?.runId) void follow(pending.runId, pending.id);
        const lastResult = [...chat.messages].reverse().find((m) => m.results.length)?.results.at(-1);
        if (lastResult) setOpenResult(lastResult);
      })
      .catch((e: Error) => setError(e.message || "This chat couldn't be opened."))
      .finally(() => setLoadingChat(false));
  }, [chatId, loadChat, follow]);

  useEffect(() => {
    void refreshChats();
    const current = followers.current;
    return () => {
      for (const c of current.values()) c.abort();
    };
  }, [refreshChats]);

  const send = useCallback(
    async (text: string): Promise<boolean> => {
      setError(null);
      try {
        let id = chatRef.current;
        if (!id) {
          const chat = await api.post<AssistantChatSummary>("/assistant/chats");
          id = chat.id;
          chatRef.current = id;
          justCreated.current = id;
          setChats((list) => [chat, ...list]);
          setChatId(id);
        }
        const out = await api.post<AssistantSendResult>(`/assistant/chats/${id}/messages`, {
          text,
          ...(selection?.ids.length ? { selection } : {}),
        });
        setSelection(null);
        setAssistantUsage(out.usage);
        setMessages((list) => [...list, out.userMessage, out.reply]);
        void follow(out.runId, out.reply.id);
        void refreshChats();
        return true;
      } catch (e) {
        setError(e instanceof Error ? e.message : "The message couldn't be sent.");
        return false;
      }
    },
    [follow, refreshChats, selection],
  );

  const stop = useCallback(async () => {
    if (!chatRef.current) return;
    try {
      await api.post(`/assistant/chats/${chatRef.current}/stop`);
    } catch {
      // The reply may have finished in the meantime; its stream says so.
    }
  }, []);

  const rename = useCallback(
    async (id: string, title: string) => {
      await api.patch(`/assistant/chats/${id}`, { title });
      await refreshChats();
    },
    [refreshChats],
  );

  const remove = useCallback(
    async (id: string) => {
      await api.delete(`/assistant/chats/${id}`);
      if (chatRef.current === id) setChatId(null);
      await refreshChats();
    },
    [refreshChats],
  );

  const rate = useCallback(
    async (messageId: string, rating: 1 | -1 | null, note?: string) => {
      patchMessage(messageId, (m) => ({ ...m, rating }));
      try {
        await api.post(`/assistant/messages/${messageId}/feedback`, { rating, ...(note ? { note } : {}) });
      } catch {
        patchMessage(messageId, (m) => ({ ...m, rating: null }));
      }
    },
    [patchMessage],
  );

  return {
    chats,
    chatId,
    setChatId,
    messages,
    loadingChat,
    error,
    setError,
    streaming: streamingRun !== null,
    send,
    stop,
    rename,
    remove,
    rate,
    openResult,
    setOpenResult,
    selection,
    setSelection,
  };
}
