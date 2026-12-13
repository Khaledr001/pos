import type {
  AssistantMessageStatus,
  AssistantResultKind,
  AssistantRunEventType,
  AssistantRunStatus,
  AssistantToolStep,
} from "@devsfleet/shared-types";
import { sql } from "drizzle-orm";
import { index, integer, jsonb, numeric, pgTable, smallint, text, timestamp, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";
import { primaryId, softDelete, timestamps } from "./_shared.js";
import { users } from "./auth.js";
import { tenantScope } from "./tenants.js";

/**
 * THE BACK-OFFICE ASSISTANT
 *
 * A chat in the admin panel that reads through tools and never writes. RLS
 * keeps tenants apart; a chat is also private to the person who started it,
 * which the service enforces with `userId`.
 */

export const assistantChats = pgTable(
  "assistant_chats",
  {
    id: primaryId(),
    ...tenantScope(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: varchar({ length: 120 }).notNull().default("New chat"),
    ...timestamps(),
    ...softDelete(),
  },
  (t) => [index("idx_assistant_chats_user").on(t.userId, t.updatedAt)],
);

export const assistantMessages = pgTable(
  "assistant_messages",
  {
    id: primaryId(),
    ...tenantScope(),
    chatId: uuid()
      .notNull()
      .references(() => assistantChats.id, { onDelete: "cascade" }),
    role: varchar({ length: 10 }).$type<"user" | "assistant">().notNull(),
    text: text().notNull().default(""),
    status: varchar({ length: 10 }).$type<AssistantMessageStatus>().notNull().default("done"),
    /** The run writing this reply. Null on the person's own messages. */
    runId: uuid(),
    toolSteps: jsonb().$type<AssistantToolStep[]>().notNull().default([]),
    /** Rows the person ticked in the panel and sent with this message. */
    selectedIds: jsonb().$type<string[]>().notNull().default([]),
    /** 1 helpful, -1 not; null until rated. */
    rating: smallint(),
    ratingNote: text(),
    ...timestamps(),
  },
  (t) => [index("idx_assistant_messages_chat").on(t.chatId, t.createdAt)],
);

/**
 * One reply being written: the model calls, the tokens and what they cost.
 *
 * `costUsd` is the platform's spend estimate (D19), compared against the
 * plan's monthly allowance and never shown to the tenant in dollars. It is a
 * numeric so the month's sum is exact; it is not a `Money` value.
 */
export const assistantRuns = pgTable(
  "assistant_runs",
  {
    id: primaryId(),
    ...tenantScope(),
    chatId: uuid()
      .notNull()
      .references(() => assistantChats.id, { onDelete: "cascade" }),
    /** The assistant message this run writes into. */
    messageId: uuid()
      .notNull()
      .references(() => assistantMessages.id, { onDelete: "cascade" }),
    userId: uuid().references(() => users.id, { onDelete: "set null" }),
    status: varchar({ length: 10 }).$type<AssistantRunStatus>().notNull().default("running"),
    model: varchar({ length: 60 }),
    rounds: integer().notNull().default(0),
    promptTokens: integer().notNull().default(0),
    completionTokens: integer().notNull().default(0),
    cacheHitTokens: integer().notNull().default(0),
    costUsd: numeric({ precision: 12, scale: 6 }).notNull().default("0"),
    error: text(),
    startedAt: timestamp({ withTimezone: true, mode: "date" }).notNull().defaultNow(),
    finishedAt: timestamp({ withTimezone: true, mode: "date" }),
  },
  (t) => [
    index("idx_assistant_runs_tenant_started").on(t.tenantId, t.startedAt),
    index("idx_assistant_runs_running").on(t.status).where(sql`status = 'running'`),
  ],
);

/**
 * What a run streamed, numbered from 1. A browser that loses its connection
 * reconnects with the last number it saw and is sent the rest from here.
 */
export const assistantRunEvents = pgTable(
  "assistant_run_events",
  {
    id: primaryId(),
    ...tenantScope(),
    runId: uuid()
      .notNull()
      .references(() => assistantRuns.id, { onDelete: "cascade" }),
    seq: integer().notNull(),
    type: varchar({ length: 10 }).$type<AssistantRunEventType>().notNull(),
    data: jsonb().$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp({ withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("uq_assistant_run_events_seq").on(t.runId, t.seq)],
);

/**
 * A result a tool found, for the side panel. It keeps the question (`ref`),
 * not a copy of the rows: the panel asks the same report again when it is
 * opened, so a result from last week shows this week's stock.
 */
export const assistantResults = pgTable(
  "assistant_results",
  {
    id: primaryId(),
    ...tenantScope(),
    chatId: uuid()
      .notNull()
      .references(() => assistantChats.id, { onDelete: "cascade" }),
    messageId: uuid()
      .notNull()
      .references(() => assistantMessages.id, { onDelete: "cascade" }),
    kind: varchar({ length: 20 }).$type<AssistantResultKind>().notNull(),
    label: varchar({ length: 200 }).notNull(),
    /** The tool's input, as the model sent it after validation. */
    query: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    /** Ids of the rows found, in order, so the model can refer to "the third one". */
    itemIds: jsonb().$type<string[]>().notNull().default([]),
    total: integer(),
    createdAt: timestamp({ withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("idx_assistant_results_message").on(t.messageId)],
);

/**
 * A change the assistant suggested, as a card the person confirms or cancels.
 *
 * `request` is the exact call the admin panel makes on Confirm, built here
 * and not by the model, so what is confirmed is what is shown. The call goes
 * to the ordinary route, with its own permission check and audit row.
 */
export const assistantActions = pgTable(
  "assistant_actions",
  {
    id: primaryId(),
    ...tenantScope(),
    chatId: uuid()
      .notNull()
      .references(() => assistantChats.id, { onDelete: "cascade" }),
    messageId: uuid()
      .notNull()
      .references(() => assistantMessages.id, { onDelete: "cascade" }),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: varchar({ length: 40 }).notNull(),
    summary: text().notNull(),
    request: jsonb().$type<{ method: string; path: string; body?: unknown }>().notNull(),
    /** proposed → confirmed | cancelled | expired, then confirmed → done | failed. */
    status: varchar({ length: 10 }).notNull().default("proposed"),
    expiresAt: timestamp({ withTimezone: true, mode: "date" }).notNull(),
    decidedAt: timestamp({ withTimezone: true, mode: "date" }),
    result: jsonb().$type<Record<string, unknown>>(),
    error: text(),
    ...timestamps(),
  },
  (t) => [index("idx_assistant_actions_message").on(t.messageId)],
);

export type AssistantChat = typeof assistantChats.$inferSelect;
export type AssistantMessage = typeof assistantMessages.$inferSelect;
export type AssistantRun = typeof assistantRuns.$inferSelect;
export type AssistantResult = typeof assistantResults.$inferSelect;
export type AssistantAction = typeof assistantActions.$inferSelect;
