import { z } from "zod";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a YYYY-MM-DD date");

/** The longest window a restaurant report reads in one go: a year, plus a leap day. */
export const MAX_REPORT_DAYS = 366;

/**
 * Inclusive calendar dates in the business's own time zone, like every
 * report: "Friday" means Friday's trading in Dubai, including the late
 * service that is already Saturday in UTC.
 */
export const RestaurantReportSchema = z
  .object({
    branchId: z.string().uuid().optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, { message: "The start date is after the end date", path: ["from"] });
export type RestaurantReportDto = z.infer<typeof RestaurantReportSchema>;

export const VoidsReportSchema = z
  .object({
    branchId: z.string().uuid().optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
    /** How many of the latest entries to list. The totals always cover the whole window. */
    limit: z.coerce.number().int().min(1).max(500).default(200),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, { message: "The start date is after the end date", path: ["from"] });
export type VoidsReportDto = z.infer<typeof VoidsReportSchema>;
