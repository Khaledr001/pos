import { TABLE_SHAPES } from "@devsfleet/shared-types";
import { z } from "zod";

export const ListFloorSchema = z.object({ branchId: z.string().uuid().optional() });
export type ListFloorDto = z.infer<typeof ListFloorSchema>;

const AreaFields = {
  name: z.string().trim().min(1).max(60),
  sortOrder: z.coerce.number().int().min(0).max(1000),
  isActive: z.boolean(),
};

export const CreateDiningAreaSchema = z.object({
  branchId: z.string().uuid(),
  name: AreaFields.name,
  sortOrder: AreaFields.sortOrder.default(0),
  isActive: AreaFields.isActive.default(true),
});
export type CreateDiningAreaDto = z.infer<typeof CreateDiningAreaSchema>;

/** An area stays at its branch: its tables and their open bills are there. */
export const UpdateDiningAreaSchema = z.object(AreaFields).partial();
export type UpdateDiningAreaDto = z.infer<typeof UpdateDiningAreaSchema>;

/** Grid cells. 60×40 is far more floor than any till screen will draw legibly. */
const cell = (max: number) => z.coerce.number().int().min(0).max(max);
const span = z.coerce.number().int().min(1).max(12);

const TableFields = {
  areaId: z.string().uuid().nullable(),
  label: z.string().trim().min(1).max(20),
  seats: z.coerce.number().int().min(1).max(50),
  shape: z.enum(TABLE_SHAPES),
  x: cell(59),
  y: cell(39),
  w: span,
  h: span,
  isActive: z.boolean(),
};

export const CreateDiningTableSchema = z.object({
  branchId: z.string().uuid(),
  areaId: TableFields.areaId.default(null),
  label: TableFields.label,
  seats: TableFields.seats.default(4),
  shape: TableFields.shape.default("square"),
  x: TableFields.x.default(0),
  y: TableFields.y.default(0),
  w: TableFields.w.default(2),
  h: TableFields.h.default(2),
  isActive: TableFields.isActive.default(true),
});
export type CreateDiningTableDto = z.infer<typeof CreateDiningTableSchema>;

export const UpdateDiningTableSchema = z.object(TableFields).partial();
export type UpdateDiningTableDto = z.infer<typeof UpdateDiningTableSchema>;

/** Many tables dragged at once, saved as one change. */
export const ArrangeDiningTablesSchema = z.object({
  tables: z
    .array(z.object({ id: z.string().uuid(), x: TableFields.x, y: TableFields.y, w: TableFields.w, h: TableFields.h, areaId: TableFields.areaId.optional() }))
    .min(1)
    .max(500),
});
export type ArrangeDiningTablesDto = z.infer<typeof ArrangeDiningTablesSchema>;
