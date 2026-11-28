import { COURIER_CODES } from "@devsfleet/shared-types";
import { z } from "zod";

const text = (max: number) => z.string().trim().max(max);

export const PickupSchema = z
  .object({
    contactName: text(100).min(1),
    phone: text(30).min(5),
    address: text(300).min(3),
    /** The shop's own region zone code (emirate, division). */
    zone: text(20).min(1),
    area: text(100).optional(),
    city: text(100).optional(),
    lat: z.number().min(-90).max(90).nullable().optional(),
    lng: z.number().min(-180).max(180).nullable().optional(),
  })
  .strict();

/** Credentials as typed. Write-only: values are encrypted and never returned. A blank value keeps the stored one. */
const CredentialsSchema = z.record(z.string().regex(/^[a-zA-Z]{1,40}$/), z.string().max(1000));

const accountFields = {
  label: text(100).min(1),
  mode: z.enum(["sandbox", "live"]),
  branchId: z.string().uuid().nullable(),
  isDefault: z.boolean(),
  pickup: PickupSchema.nullable(),
  externalStoreId: text(100).nullable(),
  defaults: z.record(z.string().max(40), z.union([z.string().max(200), z.number(), z.boolean()])),
  credentials: CredentialsSchema,
};

export const CreateCourierAccountSchema = z
  .object({ courier: z.enum(COURIER_CODES), ...accountFields })
  .partial({ branchId: true, isDefault: true, pickup: true, externalStoreId: true, defaults: true, credentials: true, mode: true })
  .strict();
export type CreateCourierAccountDto = z.infer<typeof CreateCourierAccountSchema>;

export const UpdateCourierAccountSchema = z
  .object({ ...accountFields, isActive: z.boolean() })
  .partial()
  .strict();
export type UpdateCourierAccountDto = z.infer<typeof UpdateCourierAccountSchema>;

export const RemittanceQuerySchema = z.object({
  accountId: z.string().uuid().optional(),
  state: z.enum(["unremitted", "remitted", "all"]).default("unremitted"),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});
export type RemittanceQueryDto = z.infer<typeof RemittanceQuerySchema>;

export const MarkRemittedSchema = z
  .object({
    shipmentIds: z.array(z.string().uuid()).min(1).max(500),
    reference: text(100).min(1),
    remittedAt: z.coerce.date().optional(),
  })
  .strict();
export type MarkRemittedDto = z.infer<typeof MarkRemittedSchema>;
