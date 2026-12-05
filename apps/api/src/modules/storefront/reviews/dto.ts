import { REVIEW_FITS, REVIEW_SORTS } from "@devsfleet/shared-types";
import { z } from "zod";

/** Blank is "not given", so an empty optional box is not a validation error. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : undefined));

export const WriteReviewSchema = z.object({
  productId: z.string().uuid(),
  /** Which size or colour, when the shopper says. Must be one of this product's. */
  variantId: z.string().uuid().optional(),
  rating: z.coerce.number().int().min(1).max(5),
  title: optionalText(120),
  body: z.string().trim().min(3, "Say a few words about it").max(2000),
  fit: z.enum(REVIEW_FITS).optional(),
  /**
   * Honeypot. Hidden from people, so only a script fills it. Answered as a
   * success and nothing is stored, which tells the bot nothing.
   */
  website: z.string().max(200).optional(),
});
export type WriteReviewDto = z.infer<typeof WriteReviewSchema>;

export const ReviewPageQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  sort: z.enum(REVIEW_SORTS).default("recent"),
});
export type ReviewPageQueryDto = z.infer<typeof ReviewPageQuerySchema>;
