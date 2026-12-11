import { ORDER_TYPES } from "@devsfleet/shared-types";
import { z } from "zod";
import { zMoney } from "../../common/validation/money.js";

/**
 * What a till pushes for an open bill. Each is applied once, keyed by the
 * push item's `localId`; the bill and its items are named by the ids the till
 * minted, since it may have opened them offline.
 */

export const OpenTabPayloadSchema = z.object({
  /** Null for a takeaway or delivery bill with no table. */
  tableId: z.string().uuid().nullable().default(null),
  /** As the till showed it, kept if the table has since been removed from the plan. */
  tableLabel: z.string().trim().max(20).nullable().default(null),
  orderType: z.enum(ORDER_TYPES),
  covers: z.coerce.number().int().min(1).max(500).nullable().default(null),
  label: z.string().trim().max(60).nullable().default(null),
  customerId: z.string().uuid().nullable().default(null),
  openedAt: z.string().datetime(),
});
export type OpenTabPayload = z.infer<typeof OpenTabPayloadSchema>;

const ModifierSnapshotSchema = z.object({
  modifierId: z.string().uuid(),
  groupId: z.string().uuid(),
  groupName: z.string().max(100),
  name: z.string().max(100),
  priceDelta: zMoney({ allowNegative: true }),
});

export const AddTabItemPayloadSchema = z.object({
  tabLocalId: z.string().uuid(),
  variantId: z.string().uuid(),
  productName: z.string().trim().min(1).max(300),
  variantName: z.string().max(200).nullable().default(null),
  sku: z.string().max(100).nullable().default(null),
  quantity: z.coerce.number().positive().max(100_000),
  /** The dish's own price, without its options: the options carry their own. */
  unitPrice: zMoney(),
  taxPercent: z.string().max(10).nullable().default(null),
  modifiers: z.array(ModifierSnapshotSchema).max(30).nullable().default(null),
  kitchenNote: z.string().trim().max(200).nullable().default(null),
  seat: z.coerce.number().int().min(1).max(100).nullable().default(null),
  course: z.coerce.number().int().min(1).max(9).nullable().default(null),
  addedAt: z.string().datetime(),
  /** Set when the till sent it to the kitchen in the same breath as adding it. */
  sentAt: z.string().datetime().nullable().default(null),
});
export type AddTabItemPayload = z.infer<typeof AddTabItemPayloadSchema>;

const reason = z.string().trim().min(1, "Give a reason").max(200);

export const TabChangeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("transfer"), tableId: z.string().uuid().nullable(), tableLabel: z.string().trim().max(20).nullable().default(null) }),
  z.object({ kind: z.literal("covers"), covers: z.coerce.number().int().min(1).max(500) }),
  z.object({ kind: z.literal("label"), label: z.string().trim().max(60).nullable() }),
  z.object({ kind: z.literal("billed") }),
  z.object({ kind: z.literal("merge"), intoTabLocalId: z.string().uuid() }),
  z.object({ kind: z.literal("void"), reason }),
]);

export const TabChangePayloadSchema = z.object({
  tabLocalId: z.string().uuid(),
  change: TabChangeSchema,
  occurredAt: z.string().datetime(),
});
export type TabChangePayload = z.infer<typeof TabChangePayloadSchema>;

export const TabItemChangeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("sent") }),
  z.object({
    kind: z.literal("void"),
    reason,
    /** The kitchen had already made it: food cost, not just a cancelled line. */
    wasMade: z.boolean().optional(),
    /** A manager's signed approval, needed once the kitchen has it. */
    grant: z.string().min(1).optional(),
  }),
  z.object({ kind: z.literal("comp"), reason, grant: z.string().min(1).optional() }),
  z.object({ kind: z.literal("move"), toTabLocalId: z.string().uuid() }),
]);

export const TabItemChangePayloadSchema = z.object({
  itemLocalId: z.string().uuid(),
  change: TabItemChangeSchema,
  occurredAt: z.string().datetime(),
});
export type TabItemChangePayload = z.infer<typeof TabItemChangePayloadSchema>;
