import { KITCHEN_PRINTER_ADDRESS, KITCHEN_STATION_CODE, ORDER_TYPES } from "@devsfleet/shared-types";
import { z } from "zod";
import { zMoney } from "../../common/validation/money.js";

/**
 * A partial update of the restaurant settings. Any field left out keeps its
 * stored value; the service checks the result as a whole (the default order
 * type must be one of the offered ones, and so on).
 */
export const UpdateRestaurantSettingsSchema = z.object({
  enabled: z.boolean().optional(),
  orderTypes: z.array(z.enum(ORDER_TYPES)).min(1, "Offer at least one order type").optional(),
  defaultOrderType: z.enum(ORDER_TYPES).optional(),
  serviceCharge: z
    .object({
      percent: z.coerce.number().min(0).max(30, "A service charge above 30% is almost certainly a typo").optional(),
      orderTypes: z.array(z.enum(ORDER_TYPES)).optional(),
      taxable: z.boolean().optional(),
      minCovers: z.coerce.number().int().min(0).max(100).optional(),
    })
    .optional(),
  tipsEnabled: z.boolean().optional(),
  retailTools: z.boolean().optional(),
});
export type UpdateRestaurantSettingsDto = z.infer<typeof UpdateRestaurantSettingsSchema>;

const ModifierSchema = z.object({
  /** Present to keep an existing modifier (its id is what reports count by); absent to add one. */
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(100),
  priceDelta: zMoney().default("0"),
  isActive: z.boolean().default(true),
});

const GroupFields = {
  name: z.string().trim().min(1).max(100),
  minSelect: z.coerce.number().int().min(0).max(20),
  maxSelect: z.coerce.number().int().min(1).max(20),
  isActive: z.boolean(),
  sortOrder: z.coerce.number().int().min(0).max(10_000),
  /**
   * The group's whole list, in order. A modifier missing from it is retired
   * (soft-deleted), never erased: old receipts and reports still name it.
   */
  modifiers: z.array(ModifierSchema).min(1, "A group needs at least one choice").max(50),
};

export const CreateModifierGroupSchema = z.object({
  ...GroupFields,
  minSelect: GroupFields.minSelect.default(0),
  maxSelect: GroupFields.maxSelect.default(1),
  isActive: GroupFields.isActive.default(true),
  sortOrder: GroupFields.sortOrder.default(0),
});
export type CreateModifierGroupDto = z.infer<typeof CreateModifierGroupSchema>;

export const UpdateModifierGroupSchema = z.object(GroupFields).partial();
export type UpdateModifierGroupDto = z.infer<typeof UpdateModifierGroupSchema>;

export const SetProductModifierGroupsSchema = z.object({
  /** In the order the till should ask them. Empty detaches them all. */
  groupIds: z.array(z.string().uuid()).max(20),
});
export type SetProductModifierGroupsDto = z.infer<typeof SetProductModifierGroupsSchema>;

// --- kitchen stations --------------------------------------------------------

const stationCode = z
  .string()
  .trim()
  .toLowerCase()
  .regex(KITCHEN_STATION_CODE, "Use lowercase letters, numbers, - or _, e.g. grill");

const printerAddress = z
  .string()
  .trim()
  .regex(KITCHEN_PRINTER_ADDRESS, "Use tcp://<printer IP>:9100 for a network printer, or /dev/usb/lp1 for one plugged into the till");

const StationFields = {
  name: z.string().trim().min(1).max(60),
  /** Empty or null: not set up yet, and the till holds its tickets. */
  printerAddress: z.union([printerAddress, z.literal("").transform(() => null), z.null()]),
  paperWidth: z.union([z.literal(58), z.literal(80)]),
  copies: z.coerce.number().int().min(1).max(5),
  sortOrder: z.coerce.number().int().min(0).max(1000),
  isActive: z.boolean(),
};

export const ListKitchenStationsSchema = z.object({ branchId: z.string().uuid().optional() });
export type ListKitchenStationsDto = z.infer<typeof ListKitchenStationsSchema>;

export const CreateKitchenStationSchema = z.object({
  branchId: z.string().uuid(),
  code: stationCode,
  name: StationFields.name,
  printerAddress: StationFields.printerAddress.default(null),
  paperWidth: StationFields.paperWidth.default(80),
  copies: StationFields.copies.default(1),
  sortOrder: StationFields.sortOrder.default(0),
  isActive: StationFields.isActive.default(true),
});
export type CreateKitchenStationDto = z.infer<typeof CreateKitchenStationSchema>;

/** The branch and code can't change: products route by the code, and a station belongs to its branch. */
export const UpdateKitchenStationSchema = z.object({
  name: StationFields.name.optional(),
  printerAddress: StationFields.printerAddress.optional(),
  paperWidth: StationFields.paperWidth.optional(),
  copies: StationFields.copies.optional(),
  sortOrder: StationFields.sortOrder.optional(),
  isActive: StationFields.isActive.optional(),
});
export type UpdateKitchenStationDto = z.infer<typeof UpdateKitchenStationSchema>;

/** Null sends the dish (or category) nowhere; for a product it means "follow the category". */
export const SetKitchenStationSchema = z.object({ kitchenStation: stationCode.nullable() });
export type SetKitchenStationDto = z.infer<typeof SetKitchenStationSchema>;
