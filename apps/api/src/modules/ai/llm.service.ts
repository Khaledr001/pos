import { AppError, ERROR_CODES } from "@devsfleet/shared-utils";
import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Env } from "../../config/env.js";
import { calculateDeepSeekCost, DEFAULT_DEEPSEEK_MODEL } from "./deepseek-pricing.js";
import type { ChatModel } from "./chat-model.js";
import type {
  LlmChatOptions,
  LlmChatResult,
  LlmMessage,
  LlmStreamOptions,
  LlmTool,
  LlmToolCall,
  LlmUsage,
} from "./llm.types.js";

const DEEPSEEK_BASE_URL = "https://api.deepseek.com";

interface DeepSeekUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  prompt_cache_hit_tokens?: number;
  prompt_cache_miss_tokens?: number;
}

interface DeepSeekChatResponse {
  model: string;
  choices: Array<{
    message: {
      content: string | null;
      reasoning_content?: string | null;
      tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }>;
    };
    finish_reason: string;
  }>;
  usage?: DeepSeekUsage;
}

/**
 * A chat-completion client for DeepSeek.
 *
 * DeepSeek's API is deliberately OpenAI-compatible — same `/chat/completions`
 * shape, same `tools` function-calling schema — so this is a thin typed
 * `fetch` wrapper rather than a vendored SDK. Pulling in a whole client
 * library to change one base URL and reshape the response once would be the
 * dependency this codebase otherwise avoids (D13, D16: one implementation,
 * not two, and no native/heavy dependency that only saves writing the
 * request by hand).
 *
 * `LLM_PROVIDER` in env still names openai/gemini/anthropic — that enum is
 * the record of an intended future, not working options. Only "deepseek" has
 * a client here; selecting anything else throws `LLM_NOT_CONFIGURED` rather
 * than silently doing nothing. See docs/DECISIONS.md D19.
 *
 * The back-office assistant calls `stream()` through the `ChatModel`
 * interface; the WhatsApp bot will call `chat()`.
 */
@Injectable()
export class LlmService implements ChatModel {
  private readonly logger = new Logger(LlmService.name);

  constructor(private readonly config: ConfigService<Env, true>) {}

  /** Whether a call could be made at all: a provider with a client, and its key. */
  isConfigured(): boolean {
    return this.config.get("LLM_PROVIDER", { infer: true }) === "deepseek" && !!this.config.get("DEEPSEEK_API_KEY", { infer: true });
  }

  async chat(options: LlmChatOptions): Promise<LlmChatResult> {
    const { apiKey, body, timeoutMs } = this.prepare(options);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const startedAt = Date.now();

    let response: Response;
    try {
      response = await this.post(apiKey, body, controller.signal);
    } catch (error) {
      throw unreachable(error, timeoutMs);
    } finally {
      clearTimeout(timer);
    }

    const latencyMs = Date.now() - startedAt;
    await this.assertOk(response);

    const payload = (await response.json()) as DeepSeekChatResponse;
    const choice = payload.choices[0];
    if (!choice) {
      throw new AppError(ERROR_CODES.LLM_REQUEST_FAILED, "DeepSeek returned no choices");
    }

    const toolCalls: LlmToolCall[] = (choice.message.tool_calls ?? []).map((call) => ({
      id: call.id,
      name: call.function.name,
      arguments: parseToolArguments(call.function.arguments),
    }));

    return {
      content: choice.message.content,
      ...(choice.message.reasoning_content ? { reasoningContent: choice.message.reasoning_content } : {}),
      toolCalls,
      finishReason: choice.finish_reason,
      usage: usageFrom(payload.model, payload.usage, latencyMs),
    };
  }

  /**
   * The same call as `chat`, streamed: reply text reaches `onText` as it is
   * written, and the result resolves once the model has finished its turn.
   *
   * The timeout is an idle timeout, not a total: a long answer that keeps
   * arriving is fine, a connection that goes quiet for `LLM_TIMEOUT_MS` is not.
   * An abort from `options.signal` rejects with the AbortError itself, so the
   * caller can tell "the person pressed Stop" from "DeepSeek failed".
   */
  async stream(options: LlmStreamOptions): Promise<LlmChatResult> {
    const { apiKey, body, timeoutMs } = this.prepare(options);

    const controller = new AbortController();
    let timedOut = false;
    let timer = setTimeout(onIdle, timeoutMs);
    function onIdle() {
      timedOut = true;
      controller.abort();
    }
    const resetTimer = () => {
      clearTimeout(timer);
      timer = setTimeout(onIdle, timeoutMs);
    };
    const onCallerAbort = () => controller.abort();
    if (options.signal?.aborted) controller.abort();
    options.signal?.addEventListener("abort", onCallerAbort, { once: true });

    const startedAt = Date.now();
    try {
      let response: Response;
      try {
        response = await this.post(apiKey, { ...body, stream: true, stream_options: { include_usage: true } }, controller.signal);
      } catch (error) {
        throw this.abortOr(error, options.signal, timedOut, timeoutMs);
      }
      await this.assertOk(response);
      if (!response.body) throw new AppError(ERROR_CODES.LLM_REQUEST_FAILED, "DeepSeek sent no response body");

      const acc = new StreamAccumulator();
      const decoder = new TextDecoder();
      const reader = response.body.getReader();
      let buffer = "";
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          resetTimer();
          buffer += decoder.decode(value, { stream: true });
          let newline: number;
          while ((newline = buffer.indexOf("\n")) >= 0) {
            const line = buffer.slice(0, newline).trim();
            buffer = buffer.slice(newline + 1);
            const delta = acc.line(line);
            if (delta) options.onText?.(delta);
          }
        }
        const tail = acc.line(buffer.trim());
        if (tail) options.onText?.(tail);
      } catch (error) {
        throw this.abortOr(error, options.signal, timedOut, timeoutMs);
      }

      return acc.result(Date.now() - startedAt);
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onCallerAbort);
    }
  }

  private prepare(options: LlmChatOptions) {
    const provider = this.config.get("LLM_PROVIDER", { infer: true });
    if (provider !== "deepseek") {
      throw new AppError(
        ERROR_CODES.LLM_NOT_CONFIGURED,
        `LLM_PROVIDER is "${provider}", but only "deepseek" has a client implemented.`,
      );
    }

    const apiKey = this.config.get("DEEPSEEK_API_KEY", { infer: true });
    if (!apiKey) {
      throw new AppError(ERROR_CODES.LLM_NOT_CONFIGURED, "DEEPSEEK_API_KEY is not set.");
    }

    const model = options.model || this.config.get("LLM_MODEL", { infer: true }) || DEFAULT_DEEPSEEK_MODEL;
    const maxTokens = options.maxTokens ?? this.config.get("LLM_MAX_TOKENS", { infer: true });
    const timeoutMs: number = options.timeoutMs ?? this.config.get("LLM_TIMEOUT_MS", { infer: true }) ?? 20_000;

    const body = {
      model,
      messages: options.messages.map(toWireMessage),
      max_tokens: maxTokens,
      ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
      ...(options.tools?.length ? { tools: options.tools.map(toWireTool) } : {}),
      ...(options.toolChoice ? { tool_choice: options.toolChoice } : {}),
      ...(options.responseFormat === "json" ? { response_format: { type: "json_object" } } : {}),
    };
    return { apiKey, body, timeoutMs };
  }

  private post(apiKey: string, body: unknown, signal: AbortSignal): Promise<Response> {
    return fetch(`${DEEPSEEK_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal,
    });
  }

  private async assertOk(response: Response): Promise<void> {
    if (response.ok) return;
    const body = await response.text().catch(() => "");
    this.logger.error({ status: response.status, body }, "DeepSeek returned an error");
    throw new AppError(ERROR_CODES.LLM_REQUEST_FAILED, `DeepSeek returned ${response.status}`, {
      status: response.status,
      body: body.slice(0, 2000),
    });
  }

  /** The caller's own abort passes through untouched; anything else becomes LLM_REQUEST_FAILED. */
  private abortOr(error: unknown, callerSignal: AbortSignal | undefined, timedOut: boolean, timeoutMs: number): unknown {
    if (callerSignal?.aborted && !timedOut) return error;
    if (error instanceof AppError) return error;
    return unreachable(timedOut ? Object.assign(new Error("idle"), { name: "AbortError" }) : error, timeoutMs);
  }
}

function unreachable(error: unknown, timeoutMs: number): AppError {
  const timedOut = error instanceof Error && error.name === "AbortError";
  return new AppError(
    ERROR_CODES.LLM_REQUEST_FAILED,
    timedOut ? `DeepSeek did not respond within ${timeoutMs}ms` : "Could not reach DeepSeek",
    { cause: error instanceof Error ? error.message : String(error) },
  );
}

function usageFrom(model: string, usage: DeepSeekUsage | undefined, latencyMs: number): LlmUsage {
  const promptTokens = usage?.prompt_tokens ?? 0;
  const cacheHitTokens = usage?.prompt_cache_hit_tokens ?? 0;
  // Fall back to "everything not a hit was a miss" for a response that
  // omits the split — better than silently pricing the tokens at zero.
  const cacheMissTokens = usage?.prompt_cache_miss_tokens ?? promptTokens - cacheHitTokens;
  const completionTokens = usage?.completion_tokens ?? 0;
  return {
    model,
    promptTokens,
    completionTokens,
    totalTokens: usage?.total_tokens ?? promptTokens + completionTokens,
    cacheHitTokens,
    cacheMissTokens,
    estimatedCostUsd: calculateDeepSeekCost({ model, cacheHitTokens, cacheMissTokens, completionTokens }),
    latencyMs,
  };
}

interface DeepSeekStreamChunk {
  model?: string;
  choices?: Array<{
    delta?: {
      content?: string | null;
      reasoning_content?: string | null;
      tool_calls?: Array<{ index: number; id?: string; function?: { name?: string; arguments?: string } }>;
    };
    finish_reason?: string | null;
  }>;
  usage?: DeepSeekUsage | null;
}

/**
 * Builds one completion out of DeepSeek's server-sent chunks.
 *
 * Tool calls arrive in pieces keyed by `index`: the first piece carries the
 * id and name, later ones append to the arguments string. The usage arrives
 * last, in a chunk with no choices (`stream_options.include_usage`).
 */
export class StreamAccumulator {
  private content = "";
  private reasoning = "";
  private model = DEFAULT_DEEPSEEK_MODEL as string;
  private finishReason = "stop";
  private usage: DeepSeekUsage | undefined;
  private readonly calls = new Map<number, { id: string; name: string; args: string }>();

  /** Feed one line of the stream; returns any reply text it carried. */
  line(line: string): string {
    if (!line.startsWith("data:")) return "";
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") return "";
    let chunk: DeepSeekStreamChunk;
    try {
      chunk = JSON.parse(data) as DeepSeekStreamChunk;
    } catch {
      return "";
    }
    if (chunk.model) this.model = chunk.model;
    if (chunk.usage) this.usage = chunk.usage;
    let text = "";
    for (const choice of chunk.choices ?? []) {
      if (choice.finish_reason) this.finishReason = choice.finish_reason;
      const delta = choice.delta;
      if (!delta) continue;
      if (delta.reasoning_content) this.reasoning += delta.reasoning_content;
      if (delta.content) {
        this.content += delta.content;
        text += delta.content;
      }
      for (const piece of delta.tool_calls ?? []) {
        const call = this.calls.get(piece.index) ?? { id: "", name: "", args: "" };
        if (piece.id) call.id = piece.id;
        if (piece.function?.name) call.name += piece.function.name;
        if (piece.function?.arguments) call.args += piece.function.arguments;
        this.calls.set(piece.index, call);
      }
    }
    return text;
  }

  result(latencyMs: number): LlmChatResult {
    const toolCalls: LlmToolCall[] = [...this.calls.entries()]
      .sort(([a], [b]) => a - b)
      .map(([, c]) => ({ id: c.id, name: c.name, arguments: parseToolArguments(c.args) }));
    return {
      content: this.content || null,
      ...(this.reasoning ? { reasoningContent: this.reasoning } : {}),
      toolCalls,
      finishReason: this.finishReason,
      usage: usageFrom(this.model, this.usage, latencyMs),
    };
  }
}

function toWireMessage(message: LlmMessage) {
  return {
    role: message.role,
    content: message.images?.length
      ? [
          ...(message.content ? [{ type: "text" as const, text: message.content }] : []),
          ...message.images.map((url) => ({ type: "image_url" as const, image_url: { url } })),
        ]
      : message.content,
    ...(message.toolCallId ? { tool_call_id: message.toolCallId } : {}),
    ...(message.name ? { name: message.name } : {}),
    ...(message.reasoningContent ? { reasoning_content: message.reasoningContent } : {}),
    ...(message.toolCalls?.length
      ? {
          tool_calls: message.toolCalls.map((call) => ({
            id: call.id,
            type: "function" as const,
            function: { name: call.name, arguments: JSON.stringify(call.arguments) },
          })),
        }
      : {}),
  };
}

function toWireTool(tool: LlmTool) {
  return {
    type: "function" as const,
    function: { name: tool.name, description: tool.description, parameters: tool.parameters },
  };
}

/** A malformed arguments string must not crash the caller's turn. */
function parseToolArguments(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
