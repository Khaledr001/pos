import { and, asc, desc, eq, inArray, isNull, schema, sql, type Transaction } from "@devsfleet/db";
import {
  resolveTenantSettings,
  type AssistantChatSummary,
  type AssistantChatView,
  type AssistantMessageView,
  type AssistantResultRef,
  type AssistantResultView,
  type AssistantSendResult,
  type AssistantUsageView,
  type AuthenticatedUser,
} from "@devsfleet/shared-types";
import { AppError, ERROR_CODES } from "@devsfleet/shared-utils";
import { Inject, Injectable } from "@nestjs/common";
import type { Request, Response } from "express";
import { RequestContext } from "../../common/context/request-context.js";
import { TenantDatabase } from "../../database/tenant-database.service.js";
import { CHAT_MODEL, type ChatModel } from "../ai/chat-model.js";
import type { LlmMessage } from "../ai/llm.types.js";
import { ASSISTANT_RUN_LIMITS, monthWindow, spentThisMonth, usageView } from "./allowance.js";
import type { FeedbackDto, RenameChatDto, SendMessageDto, UpdateAssistantSettingsDto } from "./dto.js";
import { RunEvents } from "./run-events.js";
import { describeSelection } from "./selection.js";
import { AssistantRunner, quoteUserText } from "./runner.js";
import { PANEL_PAGE_SIZE } from "./tools/tool.js";
import { AssistantToolsService } from "./tools/registry.js";

type MessageRow = typeof schema.assistantMessages.$inferSelect;

/**
 * Chats, messages and the allowance. A chat belongs to the person who
 * started it: RLS keeps tenants apart, and every query here also filters on
 * the caller, so a colleague's chat is "not found" rather than readable.
 */
@Injectable()
export class AssistantService {
  /** Send times per person, for the per-minute limit. One API instance, so memory is enough. */
  private readonly sent = new Map<string, number[]>();

  constructor(
    private readonly db: TenantDatabase,
    @Inject(CHAT_MODEL) private readonly model: ChatModel,
    private readonly runner: AssistantRunner,
    private readonly events: RunEvents,
    private readonly tools: AssistantToolsService,
  ) {}

  async usage(): Promise<AssistantUsageView> {
    const user = RequestContext.requireUser();
    return this.db.run(async (tx) => {
      const { exhausted: _e, ...view } = await this.allowance(tx, user);
      return view;
    });
  }

  async listChats(): Promise<AssistantChatSummary[]> {
    const user = RequestContext.requireUser();
    const rows = await this.db.run((tx) =>
      tx
        .select({ id: schema.assistantChats.id, title: schema.assistantChats.title, updatedAt: schema.assistantChats.updatedAt })
        .from(schema.assistantChats)
        .where(and(eq(schema.assistantChats.userId, user.id), isNull(schema.assistantChats.deletedAt)))
        .orderBy(desc(schema.assistantChats.updatedAt))
        .limit(50),
    );
    return rows.map((r) => ({ ...r, updatedAt: r.updatedAt.toISOString() }));
  }

  async createChat(): Promise<AssistantChatSummary> {
    const user = RequestContext.requireUser();
    const [chat] = await this.db.run((tx) =>
      tx
        .insert(schema.assistantChats)
        .values({ tenantId: RequestContext.requireTenantId(), userId: user.id })
        .returning({ id: schema.assistantChats.id, title: schema.assistantChats.title, updatedAt: schema.assistantChats.updatedAt }),
    );
    return { ...chat!, updatedAt: chat!.updatedAt.toISOString() };
  }

  async getChat(id: string): Promise<AssistantChatView> {
    return this.db.run(async (tx) => {
      const chat = await this.ownChat(tx, id);
      const messages = await tx
        .select()
        .from(schema.assistantMessages)
        .where(eq(schema.assistantMessages.chatId, id))
        .orderBy(asc(schema.assistantMessages.createdAt), asc(schema.assistantMessages.role));
      const results = await this.resultsFor(tx, messages.map((m) => m.id));
      return {
        id: chat.id,
        title: chat.title,
        updatedAt: chat.updatedAt.toISOString(),
        messages: messages.map((m) => messageView(m, results.get(m.id) ?? [])),
      };
    });
  }

  async renameChat(id: string, dto: RenameChatDto): Promise<AssistantChatSummary> {
    return this.db.run(async (tx) => {
      await this.ownChat(tx, id);
      const [chat] = await tx
        .update(schema.assistantChats)
        .set({ title: dto.title })
        .where(eq(schema.assistantChats.id, id))
        .returning({ id: schema.assistantChats.id, title: schema.assistantChats.title, updatedAt: schema.assistantChats.updatedAt });
      return { ...chat!, updatedAt: chat!.updatedAt.toISOString() };
    });
  }

  async deleteChat(id: string): Promise<void> {
    await this.db.run(async (tx) => {
      await this.ownChat(tx, id);
      await tx.update(schema.assistantChats).set({ deletedAt: new Date() }).where(eq(schema.assistantChats.id, id));
    });
  }

  /**
   * Save the person's message and start the reply. Returns before the reply
   * is written; the browser follows it on `GET /assistant/runs/:id/events`.
   */
  async send(chatId: string, dto: SendMessageDto): Promise<AssistantSendResult> {
    const user = RequestContext.requireUser();
    if (!this.model.isConfigured()) {
      throw new AppError(ERROR_CODES.LLM_NOT_CONFIGURED, "The assistant isn't set up on this server yet.");
    }
    this.throttle(user.id);
    // Each running reply can spend up to the per-reply ceiling before the
    // allowance is checked again; capping them keeps the overshoot small.
    if (this.runner.runningFor(user.id) >= ASSISTANT_RUN_LIMITS.runningPerUser) {
      throw new AppError(ERROR_CODES.ASSISTANT_BUSY, "Wait for one of your replies to finish first.");
    }

    const prepared = await this.db.run(async (tx) => {
      const chat = await this.ownChat(tx, chatId);
      const allowance = await this.allowance(tx, user);
      if (!allowance.available) throw new AppError(ERROR_CODES.ASSISTANT_DISABLED, allowance.reason ?? "The assistant is not available.");
      if (allowance.exhausted) {
        throw new AppError(ERROR_CODES.ASSISTANT_ALLOWANCE_USED, `This month's assistant allowance is used up. It renews on ${allowance.renewsOn}.`);
      }

      // One reply at a time per chat: a second would answer a conversation that is still changing.
      const busy = await tx.query.assistantRuns.findFirst({
        where: (t, { and: a, eq: e }) => a(e(t.chatId, chatId), e(t.status, "running")),
        columns: { id: true },
      });
      if (busy && this.runner.isRunning(busy.id)) {
        throw new AppError(ERROR_CODES.ASSISTANT_BUSY, "Wait for the current reply to finish, or stop it.");
      }

      let selection: { label: string; ids: string[]; rows: string[] } | null = null;
      if (dto.selection) {
        const result = await tx.query.assistantResults.findFirst({
          where: (t, { and: a, eq: e }) => a(e(t.id, dto.selection!.resultId), e(t.chatId, chatId)),
          columns: { label: true, kind: true },
        });
        if (!result) throw new AppError(ERROR_CODES.NOT_FOUND, "The selected rows are no longer available.");
        // The ids come from the browser and are looked up by name below. Only
        // for someone who may still read that kind of list: a person whose
        // customer access was taken away can't keep naming customers through
        // an old result.
        if (!this.tools.mayRead(result.kind, user)) {
          throw new AppError(ERROR_CODES.INSUFFICIENT_PERMISSIONS, "You no longer have access to the rows you selected.");
        }
        const ids = [...new Set(dto.selection.ids)];
        selection = { label: result.label, ids, rows: await describeSelection(tx, result.kind, ids) };
      }

      const history = await this.history(tx, chatId);
      const tenantId = RequestContext.requireTenantId();

      const [userMessage] = await tx
        .insert(schema.assistantMessages)
        .values({ tenantId, chatId, role: "user", text: dto.text, status: "done", selectedIds: selection?.ids ?? [] })
        .returning();
      const [reply] = await tx
        .insert(schema.assistantMessages)
        // A moment later than the question, so the two always sort in order.
        .values({ tenantId, chatId, role: "assistant", text: "", status: "pending", createdAt: new Date(userMessage!.createdAt.getTime() + 1) })
        .returning();
      const [run] = await tx
        .insert(schema.assistantRuns)
        .values({ tenantId, chatId, messageId: reply!.id, userId: user.id })
        .returning({ id: schema.assistantRuns.id });
      await tx.update(schema.assistantMessages).set({ runId: run!.id }).where(eq(schema.assistantMessages.id, reply!.id));

      await tx
        .update(schema.assistantChats)
        .set({
          updatedAt: new Date(),
          ...(chat.title === "New chat" ? { title: titleFrom(dto.text) } : {}),
        })
        .where(eq(schema.assistantChats.id, chatId));

      const { exhausted: _e, ...usage } = allowance;
      return { runId: run!.id, userMessage: userMessage!, reply: { ...reply!, runId: run!.id }, history, selection, usage };
    });

    // Not awaited: the reply streams to the browser, which already has the run id.
    void this.runner.start({
      runId: prepared.runId,
      chatId,
      replyId: prepared.reply.id,
      user,
      history: prepared.history,
      text: dto.text,
      selection: prepared.selection,
    });

    return {
      runId: prepared.runId,
      userMessage: messageView(prepared.userMessage, []),
      reply: messageView(prepared.reply, []),
      usage: prepared.usage,
    };
  }

  /** Stop the reply being written in this chat, keeping what it had written. */
  async stop(chatId: string): Promise<{ stopped: boolean }> {
    return this.db.run(async (tx) => {
      await this.ownChat(tx, chatId);
      const running = await tx
        .select({ id: schema.assistantRuns.id })
        .from(schema.assistantRuns)
        .where(and(eq(schema.assistantRuns.chatId, chatId), eq(schema.assistantRuns.status, "running")));
      return { stopped: running.map((r) => this.runner.stop(r.id)).some(Boolean) };
    });
  }

  streamEvents(runId: string, after: number, req: Request, res: Response): Promise<void> {
    return this.events.pipe(runId, after, req, res);
  }

  /** A page of a result, loaded fresh from the same report the tool used. */
  async result(id: string, page: number): Promise<AssistantResultView> {
    const user = RequestContext.requireUser();
    const row = await this.db.run(async (tx) => {
      const [found] = await tx
        .select({ result: schema.assistantResults })
        .from(schema.assistantResults)
        .innerJoin(schema.assistantChats, eq(schema.assistantResults.chatId, schema.assistantChats.id))
        .where(and(eq(schema.assistantResults.id, id), eq(schema.assistantChats.userId, user.id), isNull(schema.assistantChats.deletedAt)))
        .limit(1);
      return found?.result;
    });
    if (!row) throw new AppError(ERROR_CODES.NOT_FOUND, "Result not found");

    const ctx = await this.runner.toolContext(user);
    const loaded = await this.tools.panelPage(row.kind, row.query, page, ctx);
    return {
      id: row.id,
      kind: row.kind,
      label: row.label,
      total: loaded.total,
      query: row.query,
      columns: loaded.columns,
      rows: loaded.rows,
      chart: loaded.chart ?? null,
      page,
      pageSize: PANEL_PAGE_SIZE,
      href: loaded.href,
    };
  }

  async feedback(messageId: string, dto: FeedbackDto): Promise<{ rating: 1 | -1 | null }> {
    const user = RequestContext.requireUser();
    return this.db.run(async (tx) => {
      const [found] = await tx
        .select({ id: schema.assistantMessages.id })
        .from(schema.assistantMessages)
        .innerJoin(schema.assistantChats, eq(schema.assistantMessages.chatId, schema.assistantChats.id))
        .where(and(eq(schema.assistantMessages.id, messageId), eq(schema.assistantMessages.role, "assistant"), eq(schema.assistantChats.userId, user.id)))
        .limit(1);
      if (!found) throw new AppError(ERROR_CODES.NOT_FOUND, "Message not found");
      await tx
        .update(schema.assistantMessages)
        .set({ rating: dto.rating, ratingNote: dto.rating === null ? null : (dto.note ?? null) })
        .where(eq(schema.assistantMessages.id, messageId));
      return { rating: dto.rating };
    });
  }

  async settings(): Promise<{ enabled: boolean; usage: AssistantUsageView }> {
    const user = RequestContext.requireUser();
    return this.db.run(async (tx) => {
      const tenant = await tx.query.tenants.findFirst({ columns: { settings: true } });
      const { exhausted: _e, ...usage } = await this.allowance(tx, user);
      return { enabled: resolveTenantSettings(tenant?.settings).assistant.enabled, usage };
    });
  }

  async updateSettings(dto: UpdateAssistantSettingsDto): Promise<{ enabled: boolean; usage: AssistantUsageView }> {
    const tenantId = RequestContext.requireTenantId();
    await this.db.run((tx) =>
      tx
        .update(schema.tenants)
        .set({ settings: sql`coalesce(${schema.tenants.settings}, '{}'::jsonb) || ${JSON.stringify({ assistant: { enabled: dto.enabled } })}::jsonb` })
        .where(eq(schema.tenants.id, tenantId)),
    );
    return this.settings();
  }

  // ---------------------------------------------------------------------------

  private async ownChat(tx: Transaction, id: string) {
    const user = RequestContext.requireUser();
    const chat = await tx.query.assistantChats.findFirst({
      where: (t, { and: a, eq: e, isNull: n }) => a(e(t.id, id), e(t.userId, user.id), n(t.deletedAt)),
    });
    if (!chat) throw new AppError(ERROR_CODES.NOT_FOUND, "Chat not found");
    return chat;
  }

  private async allowance(tx: Transaction, user: AuthenticatedUser) {
    const tenant = await tx.query.tenants.findFirst({ columns: { settings: true } });
    const settings = resolveTenantSettings(tenant?.settings);
    const now = new Date();
    const { start } = monthWindow(now, settings.locale.timezone);
    return usageView({ planId: user.planId, settings, spentUsd: await spentThisMonth(tx, start), now });
  }

  /**
   * The earlier turns, as the model reads them. Results stay out — their
   * figures may have changed — but their names go in, so "the second one"
   * still means something.
   */
  private async history(tx: Transaction, chatId: string): Promise<LlmMessage[]> {
    const rows = await tx
      .select()
      .from(schema.assistantMessages)
      .where(and(eq(schema.assistantMessages.chatId, chatId), inArray(schema.assistantMessages.status, ["done", "stopped"])))
      .orderBy(desc(schema.assistantMessages.createdAt))
      .limit(ASSISTANT_RUN_LIMITS.historyMessages);
    rows.reverse();
    const results = await this.resultsFor(tx, rows.map((r) => r.id));
    return rows
      .filter((r) => r.text.trim())
      .map((r) => {
        const shown = results.get(r.id) ?? [];
        const note = shown.length ? `\n[Shown in the panel: ${shown.map((s) => `${s.label}${s.total !== null ? ` (${s.total})` : ""}`).join("; ")}]` : "";
        const text = r.role === "user" ? quoteUserText(r.text) : r.text;
        return { role: r.role, content: `${text.slice(0, 4000)}${note}` } satisfies LlmMessage;
      });
  }

  private async resultsFor(tx: Transaction, messageIds: string[]): Promise<Map<string, AssistantResultRef[]>> {
    const map = new Map<string, AssistantResultRef[]>();
    if (!messageIds.length) return map;
    const rows = await tx
      .select({ id: schema.assistantResults.id, messageId: schema.assistantResults.messageId, kind: schema.assistantResults.kind, label: schema.assistantResults.label, total: schema.assistantResults.total })
      .from(schema.assistantResults)
      .where(inArray(schema.assistantResults.messageId, messageIds))
      .orderBy(asc(schema.assistantResults.createdAt));
    for (const r of rows) {
      const list = map.get(r.messageId) ?? [];
      list.push({ id: r.id, kind: r.kind, label: r.label, total: r.total });
      map.set(r.messageId, list);
    }
    return map;
  }

  private throttle(userId: string): void {
    const now = Date.now();
    const recent = (this.sent.get(userId) ?? []).filter((t) => now - t < 60_000);
    if (recent.length >= ASSISTANT_RUN_LIMITS.perMinute) {
      throw new AppError(ERROR_CODES.TOO_MANY_REQUESTS, "That's a lot of questions in a minute. Give it a moment.");
    }
    recent.push(now);
    this.sent.set(userId, recent);
  }
}

function messageView(m: MessageRow, results: AssistantResultRef[]): AssistantMessageView {
  return {
    id: m.id,
    role: m.role,
    text: m.text,
    status: m.status,
    runId: m.runId,
    toolSteps: m.toolSteps,
    results,
    selectedIds: m.selectedIds,
    rating: m.rating === 1 || m.rating === -1 ? m.rating : null,
    createdAt: m.createdAt.toISOString(),
  };
}

/** The first line of the first question, as the chat's name. */
export function titleFrom(text: string): string {
  const line = text.split("\n")[0]!.trim();
  return line.length > 60 ? `${line.slice(0, 57).trimEnd()}…` : line;
}
