import { Money } from "@devsfleet/shared-utils";
import { z } from "zod";
import { zMoney } from "../../common/validation/money.js";

export const RecipeOwnerKindSchema = z.enum(["dish", "option"]);
export type RecipeOwnerKind = z.infer<typeof RecipeOwnerKindSchema>;

export const ListRecipeItemsSchema = z.object({
  search: z.string().trim().max(100).optional(),
});
export type ListRecipeItemsDto = z.infer<typeof ListRecipeItemsSchema>;

const RecipeComponentInputSchema = z.object({
  componentVariantId: z.string().uuid(),
  /** In the ingredient's base unit, per one dish or option. */
  quantity: zMoney({ positive: "Each ingredient needs a quantity above zero" }),
  wastePercent: zMoney()
    .refine((v) => !Money.greaterThan(Money.toMinor(v), Money.toMinor("100")), "Waste can't be more than 100%")
    .default("0"),
});

export const SetRecipeSchema = z.object({
  components: z
    .array(RecipeComponentInputSchema)
    .max(50)
    .refine((c) => new Set(c.map((x) => x.componentVariantId)).size === c.length, "An ingredient is listed twice. Put the total on one line."),
});
export type SetRecipeDto = z.infer<typeof SetRecipeSchema>;

export const RecordWasteSchema = z.object({
  branchId: z.string().uuid(),
  /** A dish (its recipe is written off) or an ingredient (written off itself). */
  variantId: z.string().uuid(),
  /** Options that were on the dish, whose recipes went in the bin with it. */
  modifierIds: z.array(z.string().uuid()).max(30).default([]),
  quantity: zMoney({ positive: "Write off a quantity above zero" }),
  reason: z.string().trim().min(1, "Say why it was thrown away").max(200),
});
export type RecordWasteDto = z.infer<typeof RecordWasteSchema>;

export const ListWasteSchema = z.object({
  branchId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type ListWasteDto = z.infer<typeof ListWasteSchema>;
