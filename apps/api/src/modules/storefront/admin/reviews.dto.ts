import { REVIEW_STATUSES } from "@devsfleet/shared-types";
import { z } from "zod";

const flag = z
  .enum(["true", "false"])
  .optional()
  .transform((v) => (v === undefined ? undefined : v === "true"));

/** Rating, verified and search narrow the list AND the status counts; the status tab only narrows the list. */
export const ReviewFiltersSchema = z.object({
  status: z.enum(REVIEW_STATUSES).optional(),
  rating: z.coerce.number().int().min(1).max(5).optional(),
  verified: flag,
  productId: z.string().uuid().optional(),
  q: z.string().trim().max(100).optional().transform((v) => v || undefined),
});

export const ListReviewsSchema = ReviewFiltersSchema.extend({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(25),
});
export type ListReviewsDto = z.infer<typeof ListReviewsSchema>;

export const ModerateReviewSchema = z
  .object({
    status: z.enum(REVIEW_STATUSES),
    /** The shop's public answer under the review. An empty string removes it. */
    reply: z.string().trim().max(2000),
  })
  .partial()
  .refine((v) => v.status !== undefined || v.reply !== undefined, { message: "Nothing to change" });
export type ModerateReviewDto = z.infer<typeof ModerateReviewSchema>;
