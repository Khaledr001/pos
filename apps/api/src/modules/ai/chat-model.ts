import type { LlmChatResult, LlmStreamOptions } from "./llm.types.js";

/**
 * What the assistant needs from a model: one streamed turn with tools.
 *
 * DeepSeek's client (`LlmService`) is the only implementation that ships;
 * tests use a scripted fake. A second provider implements this and is bound
 * to `CHAT_MODEL`, and nothing that calls it changes.
 */
export interface ChatModel {
  isConfigured(): boolean;
  stream(options: LlmStreamOptions): Promise<LlmChatResult>;
}

export const CHAT_MODEL = Symbol("CHAT_MODEL");
