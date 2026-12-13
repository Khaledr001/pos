import { Module } from "@nestjs/common";
import { CHAT_MODEL } from "./chat-model.js";
import { LlmService } from "./llm.service.js";

/**
 * The AI module is the model client and nothing else: DeepSeek's
 * chat-completion client, also bound as the `ChatModel` the assistant uses.
 * Conversation state belongs to whoever holds the conversation (the
 * assistant module, later the WhatsApp module). Deliberately no `dto.ts`: there is no HTTP
 * boundary here to validate against, which is also why this module departs
 * from the usual five-file shape in `modules/README.md`.
 */
@Module({
  providers: [LlmService, { provide: CHAT_MODEL, useExisting: LlmService }],
  exports: [LlmService, CHAT_MODEL],
})
export class AiModule {}
