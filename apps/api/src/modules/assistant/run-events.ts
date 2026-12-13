import { and, asc, eq, gt, schema, sql } from "@devsfleet/db";
import type { AssistantRunEvent } from "@devsfleet/shared-types";
import { AppError, ERROR_CODES } from "@devsfleet/shared-utils";
import { Injectable, Logger } from "@nestjs/common";
import { EventEmitter } from "node:events";
import type { Request, Response } from "express";
import { RequestContext } from "../../common/context/request-context.js";
import { TenantDatabase } from "../../database/tenant-database.service.js";

type EventBody = Omit<AssistantRunEvent, "seq">;

/** How often streamed text is written down and sent, at most. */
const TEXT_FLUSH_MS = 120;
/** A comment line every so often keeps proxies from closing a quiet stream. */
const HEARTBEAT_MS = 15_000;

/**
 * The events of a reply being written, for the browser that is watching it.
 *
 * Every event is written to `assistant_run_events` with a number, then
 * broadcast in memory. A browser that connects (or reconnects) is sent what
 * it missed from the table, then follows the live broadcast — so a dropped
 * connection loses nothing, and a page opened mid-reply catches up.
 *
 * The broadcast is an in-process EventEmitter because the API runs as one
 * instance. A second instance would swap it for Redis pub/sub; the table
 * already makes the backfill instance-independent.
 */
@Injectable()
export class RunEvents {
  private readonly logger = new Logger(RunEvents.name);
  private readonly bus = new EventEmitter();

  constructor(private readonly db: TenantDatabase) {
    // One listener per open browser tab; the default warning at 10 is noise here.
    this.bus.setMaxListeners(0);
  }

  /** A writer for one run. Call from inside the run's request context. */
  writer(runId: string): RunWriter {
    return new RunWriter(runId, async (events) => {
      await this.db.run((tx) =>
        tx.insert(schema.assistantRunEvents).values(
          events.map((e) => ({
            tenantId: RequestContext.requireTenantId(),
            runId,
            seq: e.seq,
            type: e.type,
            data: e.data as unknown as Record<string, unknown>,
          })),
        ),
      );
      for (const e of events) this.bus.emit(runId, e);
    }, async () => {
      const [row] = await this.db.run((tx) =>
        tx
          .select({ seq: sql<number>`coalesce(max(${schema.assistantRunEvents.seq}), 0)::int` })
          .from(schema.assistantRunEvents)
          .where(eq(schema.assistantRunEvents.runId, runId)),
      );
      return row?.seq ?? 0;
    });
  }

  /**
   * Stream a run's events to the browser as server-sent events, starting
   * after `after`. Ends after the `done` or `error` event, or when the
   * browser goes away.
   *
   * Hand-written rather than `@Sse()`: the global response wrapper would
   * wrap every event in `{ success, data }`, and `compression` buffers the
   * body unless each write is flushed.
   */
  async pipe(runId: string, after: number, req: Request, res: Response): Promise<void> {
    const run = await this.db.run((tx) =>
      tx.query.assistantRuns.findFirst({
        where: (t, { eq: e }) => e(t.id, runId),
        columns: { id: true, userId: true, status: true },
      }),
    );
    if (!run || run.userId !== RequestContext.requireUser().id) {
      throw new AppError(ERROR_CODES.NOT_FOUND, "Reply not found");
    }

    res.status(200);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();

    const flushable = res as Response & { flush?: () => void };
    let last = after;
    let finished = false;
    const send = (event: AssistantRunEvent) => {
      if (finished || event.seq <= last) return;
      last = event.seq;
      res.write(`id: ${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      flushable.flush?.();
      if (event.type === "done" || event.type === "error") end();
    };

    // Subscribe before reading the backlog, so nothing written in between is lost.
    const queued: AssistantRunEvent[] = [];
    let live = false;
    const onEvent = (event: AssistantRunEvent) => (live ? send(event) : queued.push(event));
    this.bus.on(runId, onEvent);
    const heartbeat = setInterval(() => {
      res.write(": keep-alive\n\n");
      flushable.flush?.();
    }, HEARTBEAT_MS);

    const end = () => {
      if (finished) return;
      finished = true;
      clearInterval(heartbeat);
      this.bus.off(runId, onEvent);
      res.end();
    };
    req.on("close", end);

    try {
      const backlog = await this.db.run((tx) =>
        tx
          .select({ seq: schema.assistantRunEvents.seq, type: schema.assistantRunEvents.type, data: schema.assistantRunEvents.data })
          .from(schema.assistantRunEvents)
          .where(and(eq(schema.assistantRunEvents.runId, runId), gt(schema.assistantRunEvents.seq, after)))
          .orderBy(asc(schema.assistantRunEvents.seq)),
      );
      for (const row of backlog) send(row as unknown as AssistantRunEvent);
      live = true;
      for (const event of queued.splice(0)) send(event);
      // A run that ended before this stream opened, with nothing left to send.
      if (!finished && run.status !== "running" && backlog.length === 0 && queued.length === 0) end();
    } catch (error) {
      this.logger.error({ err: error, runId }, "Could not stream assistant events");
      end();
    }
  }
}

/**
 * Numbers a run's events and writes them in order. Text arrives a few
 * characters at a time, so it is gathered and written every ~120 ms rather
 * than as a row per token.
 */
export class RunWriter {
  private seq = 0;
  private pendingText = "";
  private timer: NodeJS.Timeout | null = null;
  private chain: Promise<void> = Promise.resolve();
  private failed = false;

  constructor(
    readonly runId: string,
    private readonly persist: (events: AssistantRunEvent[]) => Promise<void>,
    private readonly lastSeq: () => Promise<number> = async () => 0,
  ) {}

  /** Continue numbering after the run's last stored event. */
  async resumeAfter(): Promise<void> {
    this.seq = Math.max(this.seq, await this.lastSeq());
  }

  text(delta: string): void {
    if (!delta) return;
    this.pendingText += delta;
    this.timer ??= setTimeout(() => {
      this.timer = null;
      this.queue([]);
    }, TEXT_FLUSH_MS);
  }

  emit(event: EventBody): Promise<void> {
    return this.queue([event]);
  }

  /** Waits until everything emitted so far is written. */
  drain(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    return this.queue([]);
  }

  private queue(events: EventBody[]): Promise<void> {
    const batch: AssistantRunEvent[] = [];
    if (this.pendingText) {
      batch.push({ seq: ++this.seq, type: "text", data: { delta: this.pendingText } });
      this.pendingText = "";
    }
    for (const e of events) batch.push({ ...e, seq: ++this.seq } as AssistantRunEvent);
    if (!batch.length) return this.chain;
    this.chain = this.chain.then(async () => {
      if (this.failed) return;
      try {
        await this.persist(batch);
      } catch {
        // The reply itself is saved on the message at the end; a lost
        // stream event costs the live view, not the answer.
        this.failed = true;
      }
    });
    return this.chain;
  }
}
