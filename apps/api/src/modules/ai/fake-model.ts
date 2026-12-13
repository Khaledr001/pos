import type { ChatModel } from "./chat-model.js";
import type { LlmChatResult, LlmStreamOptions, LlmToolCall } from "./llm.types.js";

/** One scripted model turn: some text, some tool calls, or both. */
export interface FakeTurn {
  text?: string;
  toolCalls?: Array<Omit<LlmToolCall, "id"> & { id?: string }>;
  costUsd?: string;
}

/**
 * A model that plays back a script, for tests. It records every request, so
 * a test can check what the model was shown (tools offered, tool results,
 * the prompt) without a network call or a bill.
 */
export class FakeModel implements ChatModel {
  readonly requests: LlmStreamOptions[] = [];
  private turn = 0;

  constructor(private readonly script: FakeTurn[] | ((request: LlmStreamOptions, turn: number) => FakeTurn)) {}

  isConfigured(): boolean {
    return true;
  }

  async stream(options: LlmStreamOptions): Promise<LlmChatResult> {
    // A copy: the caller keeps appending to the same array.
    this.requests.push({ ...options, messages: [...options.messages] });
    const index = this.turn++;
    const step = typeof this.script === "function" ? this.script(options, index) : (this.script[index] ?? { text: "" });
    if (options.signal?.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
    if (step.text) options.onText?.(step.text);
    return {
      content: step.text ?? null,
      toolCalls: (options.tools?.length ? (step.toolCalls ?? []) : []).map((c, i) => ({ id: c.id ?? `call_${index}_${i}`, name: c.name, arguments: c.arguments })),
      finishReason: step.toolCalls?.length ? "tool_calls" : "stop",
      usage: {
        model: "fake",
        promptTokens: 100,
        completionTokens: 20,
        totalTokens: 120,
        cacheHitTokens: 0,
        cacheMissTokens: 100,
        estimatedCostUsd: step.costUsd ?? "0.000100",
        latencyMs: 1,
      },
    };
  }
}
