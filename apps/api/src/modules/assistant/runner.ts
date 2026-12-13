import { readFileSync } from "node:fs";
import { join } from "node:path";
import { and, eq, isNull, schema, sql } from "@devsfleet/db";
import { resolveTenantSettings, type AssistantMessageStatus, type AssistantResultRef, type AssistantToolStep, type AuthenticatedUser } from "@devsfleet/shared-types";
import { AppError, ERROR_CODES } from "@devsfleet/shared-utils";
import { Inject, Injectable, Logger, type OnApplicationBootstrap } from "@nestjs/common";
import { branchFilter } from "../../common/context/branch-scope.js";
import { RequestContext } from "../../common/context/request-context.js";
import { localDate } from "../../common/db/report-window.js";
import { TenantDatabase } from "../../database/tenant-database.service.js";
import { CHAT_MODEL, type ChatModel } from "../ai/chat-model.js";
import type { LlmMessage } from "../ai/llm.types.js";
import { restaurantActive } from "../restaurant/pricing.js";
import { ASSISTANT_RUN_LIMITS, monthWindow, spentThisMonth, usageView } from "./allowance.js";
import { RunEvents, type RunWriter } from "./run-events.js";
import { AssistantToolsService } from "./tools/registry.js";
import type { ToolContext } from "./tools/tool.js";

export interface RunInput {
  runId: string;
  chatId: string;
  replyId: string;
  user: AuthenticatedUser;
  /** Earlier turns, oldest first, already cut to the history limit. */
  history: LlmMessage[];
  text: string;
  /** Rows ticked in the panel: the result they came from, and each row named with its ids. */
  selection: { label: string; rows: string[] } | null;
}

let promptCache: string | null = null;

/** The prompt files, read once. Copied next to the compiled code by `nest build` (nest-cli.json assets). */
export function basePrompt(): string {
  promptCache ??= ["system.md", "knowledge.md"].map((f) => readFileSync(join(__dirname, "prompt", f), "utf8").trim()).join("\n\n");
  return promptCache;
}

/**
 * Writes one assistant reply: model, tools, model again, until it answers.
 *
 * It runs in the background of the request that asked, re-entering a request
 * context made from that person's identity, so every tool and every query
 * sees exactly what they would see on the same screen. Nothing here can
 * write anything but the chat itself.
 */
@Injectable()
export class AssistantRunner implements OnApplicationBootstrap {
  private readonly logger = new Logger(AssistantRunner.name);
  private readonly active = new Map<string, AbortController>();

  constructor(
    private readonly db: TenantDatabase,
    @Inject(CHAT_MODEL) private readonly model: ChatModel,
    private readonly tools: AssistantToolsService,
    private readonly events: RunEvents,
  ) {}

  /** Starts the reply and returns at once; the browser follows it on the event stream. */
  start(input: RunInput): Promise<void> {
    const controller = new AbortController();
    this.active.set(input.runId, controller);
    const store = {
      requestId: `assistant:${input.runId}`,
      user: input.user,
      tenantId: input.user.tenantId ?? undefined,
      branchId: input.user.branchId,
      startedAt: Date.now(),
    };
    return RequestContext.run(store, () =>
      this.execute(input, controller.signal)
        .catch(async (error: unknown) => {
          this.logger.error({ err: error, runId: input.runId }, "Assistant run crashed");
          await this.fail(input, error).catch(() => undefined);
        })
        .finally(() => this.active.delete(input.runId)),
    );
  }

  /** Stops a reply in progress. False when it had already finished. */
  stop(runId: string): boolean {
    const controller = this.active.get(runId);
    if (!controller) return false;
    controller.abort();
    return true;
  }

  isRunning(runId: string): boolean {
    return this.active.has(runId);
  }

  /**
   * A reply that was being written when the API stopped will never finish:
   * nothing is running it any more. Mark those failed so the chat doesn't
   * show "thinking…" forever.
   */
  async onApplicationBootstrap(): Promise<void> {
    try {
      const orphaned = await this.db.runAsPlatformAdmin((tx) =>
        tx.selectDistinct({ tenantId: schema.assistantRuns.tenantId }).from(schema.assistantRuns).where(eq(schema.assistantRuns.status, "running")),
      );
      for (const { tenantId } of orphaned) {
        await this.db.runAs(tenantId, async (tx) => {
          const runs = await tx
            .update(schema.assistantRuns)
            .set({ status: "failed", error: "The server restarted while this reply was being written.", finishedAt: new Date() })
            .where(eq(schema.assistantRuns.status, "running"))
            .returning({ messageId: schema.assistantRuns.messageId });
          for (const run of runs) {
            await tx
              .update(schema.assistantMessages)
              .set({ status: "error", text: sql`case when ${schema.assistantMessages.text} = '' then 'This reply was interrupted. Please ask again.' else ${schema.assistantMessages.text} end` })
              .where(and(eq(schema.assistantMessages.id, run.messageId), eq(schema.assistantMessages.status, "pending")));
          }
        });
      }
    } catch (error) {
      this.logger.error({ err: error }, "Could not clear interrupted assistant replies");
    }
  }

  // ---------------------------------------------------------------------------

  private async execute(input: RunInput, signal: AbortSignal): Promise<void> {
    const writer = this.events.writer(input.runId);
    const ctx = await this.toolContext(input.user);
    const tools = this.tools.available(input.user, ctx.restaurant);
    const definitions = this.tools.definitions(tools);
    const unavailable = this.tools.all.filter((t) => !tools.includes(t)).map((t) => t.topic);

    const messages: LlmMessage[] = [
      { role: "system", content: `${basePrompt()}\n\n${await this.contextBlock(input, ctx, unavailable)}` },
      ...input.history,
      { role: "user", content: input.text },
    ];

    const out = await runToolLoop({
      model: this.model,
      tools: this.tools,
      definitions,
      ctx,
      messages,
      writer,
      signal,
      saveResult: (result) => this.saveResult(input, result),
      onCrash: (error) => this.logger.error({ err: error, runId: input.runId }, "Assistant reply failed"),
    });
    const { text, status } = out;

    await writer.drain();
    const usage = await this.finish(input, out);
    await writer.emit({ type: "done", data: { status, text, usage } });
    await writer.drain();
  }

  /** Closes a run that broke outside the tool loop, so the chat doesn't wait on it forever. */
  private async fail(input: RunInput, error: unknown): Promise<void> {
    const text = friendlyError(error);
    await this.finish(input, {
      text,
      status: "error",
      error: error instanceof Error ? error.message : String(error),
      steps: [],
      results: [],
      totals: { rounds: 0, prompt: 0, completion: 0, cacheHit: 0, cost: 0, model: null },
    });
    const writer = this.events.writer(input.runId);
    // Numbered after anything already streamed: a crash mid-run leaves earlier events in place.
    await writer.resumeAfter();
    await writer.emit({ type: "done", data: { status: "error", text, usage: null } });
    await writer.drain();
  }

  private async finish(
    input: RunInput,
    out: LoopOutcome,
  ) {
    const now = new Date();
    return this.db.run(async (tx) => {
      await tx
        .update(schema.assistantMessages)
        .set({ text: out.text, status: out.status, toolSteps: out.steps })
        .where(eq(schema.assistantMessages.id, input.replyId));
      await tx
        .update(schema.assistantRuns)
        .set({
          status: out.status === "done" ? "done" : out.status === "stopped" ? "stopped" : "failed",
          model: out.totals.model,
          rounds: out.totals.rounds,
          promptTokens: out.totals.prompt,
          completionTokens: out.totals.completion,
          cacheHitTokens: out.totals.cacheHit,
          costUsd: out.totals.cost.toFixed(6),
          error: out.error,
          finishedAt: now,
        })
        .where(eq(schema.assistantRuns.id, input.runId));
      await tx.update(schema.assistantChats).set({ updatedAt: now }).where(eq(schema.assistantChats.id, input.chatId));

      const tenant = await tx.query.tenants.findFirst({ columns: { settings: true } });
      const settings = resolveTenantSettings(tenant?.settings);
      const { start } = monthWindow(now, settings.locale.timezone);
      const { exhausted: _e, ...view } = usageView({ planId: input.user.planId, settings, spentUsd: await spentThisMonth(tx, start), now });
      return view;
    });
  }

  private async saveResult(input: RunInput, result: NonNullable<ToolRunResult["output"]["result"]>): Promise<AssistantResultRef> {
    const [row] = await this.db.run((tx) =>
      tx
        .insert(schema.assistantResults)
        .values({
          tenantId: RequestContext.requireTenantId(),
          chatId: input.chatId,
          messageId: input.replyId,
          kind: result.kind,
          label: result.label.slice(0, 200),
          query: JSON.parse(JSON.stringify(result.query)) as Record<string, unknown>,
          itemIds: result.itemIds.slice(0, 200),
          total: result.total,
        })
        .returning({ id: schema.assistantResults.id }),
    );
    return { id: row!.id, kind: result.kind, label: result.label, total: result.total };
  }

  /** Who the tools run for, and what they need to know about the business. Call inside that person's request context. */
  async toolContext(user: AuthenticatedUser): Promise<ToolContext> {
    return this.db.run(async (tx) => {
      const tenant = await tx.query.tenants.findFirst({ columns: { settings: true } });
      const settings = resolveTenantSettings(tenant?.settings);
      const branches = await tx
        .select({ id: schema.branches.id, name: schema.branches.name })
        .from(schema.branches)
        .where(and(isNull(schema.branches.deletedAt), branchFilter(schema.branches.id)))
        .orderBy(schema.branches.name);
      return {
        user,
        timeZone: settings.locale.timezone,
        today: localDate(new Date(), settings.locale.timezone),
        currency: settings.currency.base,
        branches,
        restaurant: restaurantActive(settings, user.planId),
      };
    });
  }

  private async contextBlock(input: RunInput, ctx: ToolContext, unavailable: string[]): Promise<string> {
    const { business, person } = await this.db.run(async (tx) => {
      const tenant = await tx.query.tenants.findFirst({ columns: { name: true, settings: true } });
      const me = await tx.query.users.findFirst({ where: (t, { eq: e }) => e(t.id, input.user.id), columns: { name: true } });
      return { business: resolveTenantSettings(tenant?.settings).legalName || tenant?.name || "this business", person: me?.name ?? "" };
    });
    const weekday = new Intl.DateTimeFormat("en-GB", { timeZone: ctx.timeZone, weekday: "long" }).format(new Date());
    const clean = (s: string) => s.replace(/[<>]/g, "").slice(0, 80);
    return [
      "<context>",
      `Business: ${clean(business)}${ctx.restaurant ? " (runs the restaurant module)" : ""}`,
      `Person: ${clean(person) || "a staff member"}, role ${clean(input.user.roleName)}`,
      `Today: ${weekday} ${ctx.today}, time zone ${ctx.timeZone}`,
      `Currency: ${ctx.currency}`,
      `Branches this person can see: ${ctx.branches.map((b) => clean(b.name)).join(", ") || "none"}`,
      unavailable.length ? `This person has no access to: ${unavailable.join("; ")}.` : null,
      "</context>",
      input.selection
        ? input.selection.rows.length
          ? `The person ticked these rows in the panel ("${clean(input.selection.label)}"). "These" or "the selected ones" means them:\n<data source="selection">\n${input.selection.rows.join("\n")}\n</data>`
          : "The person ticked rows in the panel, but none of them could be found any more."
        : null,
    ]
      .filter(Boolean)
      .join("\n");
  }
}

export interface LoopOutcome {
  text: string;
  status: AssistantMessageStatus;
  error: string | null;
  steps: AssistantToolStep[];
  results: AssistantResultRef[];
  totals: { rounds: number; prompt: number; completion: number; cacheHit: number; cost: number; model: string | null };
}

type ToolRunResult = Awaited<ReturnType<AssistantToolsService["run"]>>;

/**
 * Model, tools, model again, until it answers or a limit is reached.
 *
 * - At most `rounds` model calls. The last has no tools, so it must answer.
 * - Once the reply has cost `replyUsd`, the next call is that last one.
 * - Tool output goes back to the model inside a `<data>` block: the prompt
 *   tells it that what is in there is records, never instructions.
 * - An abort (Stop) keeps whatever text had been written.
 */
export async function runToolLoop(deps: {
  model: ChatModel;
  tools: Pick<AssistantToolsService, "find" | "run">;
  definitions: ReturnType<AssistantToolsService["definitions"]>;
  ctx: ToolContext;
  messages: LlmMessage[];
  writer: Pick<RunWriter, "text" | "emit">;
  signal: AbortSignal;
  saveResult: (result: NonNullable<ToolRunResult["output"]["result"]>) => Promise<AssistantResultRef>;
  onCrash?: (error: unknown) => void;
}): Promise<LoopOutcome> {
  const { model, tools, definitions, ctx, messages, writer, signal } = deps;
  const steps: AssistantToolStep[] = [];
  const results: AssistantResultRef[] = [];
  let text = "";
  let status: AssistantMessageStatus = "done";
  let error: string | null = null;
  const totals = { rounds: 0, prompt: 0, completion: 0, cacheHit: 0, cost: 0, model: null as string | null };

  try {
    for (let round = 0; round < ASSISTANT_RUN_LIMITS.rounds; round++) {
      const last = round === ASSISTANT_RUN_LIMITS.rounds - 1 || totals.cost >= ASSISTANT_RUN_LIMITS.replyUsd;
      let roundText = "";
      const result = await model.stream({
        messages,
        // The last round has no tools, so the loop always ends in an answer.
        ...(last ? {} : { tools: definitions, toolChoice: "auto" as const }),
        maxTokens: ASSISTANT_RUN_LIMITS.outputTokens,
        temperature: 0.3,
        signal,
        onText: (delta) => {
          // Text from an earlier round ("Let me check…") and the answer are one reply.
          if (!roundText && text) {
            text += "\n\n";
            writer.text("\n\n");
          }
          roundText += delta;
          text += delta;
          writer.text(delta);
        },
      });
      totals.rounds++;
      totals.prompt += result.usage.promptTokens;
      totals.completion += result.usage.completionTokens;
      totals.cacheHit += result.usage.cacheHitTokens;
      totals.cost += Number(result.usage.estimatedCostUsd);
      totals.model = result.usage.model;

      if (!result.toolCalls.length || last) break;

      messages.push({
        role: "assistant",
        content: result.content,
        toolCalls: result.toolCalls,
        ...(result.reasoningContent ? { reasoningContent: result.reasoningContent } : {}),
      });

      for (const call of result.toolCalls) {
        if (signal.aborted) throw abortError();
        const tool = tools.find(call.name);
        const index = steps.length;
        const step: AssistantToolStep = { tool: call.name, label: tool?.step ?? "Looked something up", ok: true };
        steps.push(step);
        await writer.emit({ type: "tool", data: { index, step } });

        const ran = await tools.run(call.name, call.arguments, ctx);
        steps[index] = { ...step, ok: ran.ok, detail: ran.output.detail };
        await writer.emit({ type: "tool", data: { index, step: steps[index]! } });

        if (ran.ok && ran.output.result && results.length < MAX_RESULTS) {
          const ref = await deps.saveResult(ran.output.result);
          results.push(ref);
          await writer.emit({ type: "result", data: ref });
        }
        messages.push({
          role: "tool",
          toolCallId: call.id,
          name: call.name,
          content: `<data source="${call.name}">\n${ran.output.summary}\n</data>`,
        });
      }
    }
    if (!text.trim()) {
      text =
        totals.cost >= ASSISTANT_RUN_LIMITS.replyUsd
          ? "That needed more work than one reply allows. Try asking about one thing at a time."
          : "I couldn't put an answer together for that. Could you ask it another way?";
      writer.text(text);
    }
  } catch (caught) {
    if (signal.aborted) {
      status = "stopped";
    } else {
      status = "error";
      error = caught instanceof Error ? caught.message : String(caught);
      const message = friendlyError(caught);
      text = text ? `${text}\n\n${message}` : message;
      if (!(caught instanceof AppError)) deps.onCrash?.(caught);
    }
  }

  return { text, status, error, steps, results, totals };
}

/** Results one reply may put in the panel. */
const MAX_RESULTS = 6;

function abortError(): Error {
  return Object.assign(new Error("Stopped"), { name: "AbortError" });
}

function friendlyError(error: unknown): string {
  if (error instanceof AppError) {
    if (error.code === ERROR_CODES.LLM_NOT_CONFIGURED) return "The assistant isn't set up on this server yet. Ask your administrator.";
    if (error.code === ERROR_CODES.LLM_REQUEST_FAILED) return "The assistant couldn't be reached just now. Please try again in a moment.";
  }
  return "Something went wrong while writing this reply. Please try again.";
}
