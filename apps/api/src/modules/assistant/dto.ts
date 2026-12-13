import { ASSISTANT_LIMITS } from "@devsfleet/shared-types";
import { z } from "zod";

export const RenameChatSchema = z.object({
  title: z.string().trim().min(1).max(120),
});
export type RenameChatDto = z.infer<typeof RenameChatSchema>;

export const SendMessageSchema = z.object({
  text: z.string().trim().min(1, "Type a message").max(ASSISTANT_LIMITS.messageChars, `Keep it under ${ASSISTANT_LIMITS.messageChars} characters`),
  /** Rows ticked in the panel: which result they came from, and their ids. */
  selection: z
    .object({
      resultId: z.string().uuid(),
      ids: z.array(z.string().trim().min(1).max(80)).min(1).max(ASSISTANT_LIMITS.selectedIds),
    })
    .optional(),
});
export type SendMessageDto = z.infer<typeof SendMessageSchema>;

export const RunEventsQuerySchema = z.object({
  after: z.coerce.number().int().min(0).default(0),
});
export type RunEventsQueryDto = z.infer<typeof RunEventsQuerySchema>;

export const ResultPageSchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
});
export type ResultPageDto = z.infer<typeof ResultPageSchema>;

export const FeedbackSchema = z.object({
  rating: z.union([z.literal(1), z.literal(-1), z.null()]),
  note: z.string().trim().max(500).optional(),
});
export type FeedbackDto = z.infer<typeof FeedbackSchema>;

export const UpdateAssistantSettingsSchema = z.object({
  enabled: z.boolean(),
});
export type UpdateAssistantSettingsDto = z.infer<typeof UpdateAssistantSettingsSchema>;
