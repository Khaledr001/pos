import { and, asc, eq, inArray, isNull, schema, type Transaction } from "@devsfleet/db";
import type { TableShape } from "@devsfleet/shared-types";
import { AppError, ERROR_CODES } from "@devsfleet/shared-utils";
import { Injectable } from "@nestjs/common";
import { assertBranchInScope, branchFilter } from "../../common/context/branch-scope.js";
import { RequestContext } from "../../common/context/request-context.js";
import { TenantDatabase } from "../../database/tenant-database.service.js";
import type {
  ArrangeDiningTablesDto,
  CreateDiningAreaDto,
  CreateDiningTableDto,
  ListFloorDto,
  UpdateDiningAreaDto,
  UpdateDiningTableDto,
} from "./floor-dto.js";
import { assertActive } from "./menu.service.js";

export interface DiningAreaView {
  id: string;
  branchId: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
}

export interface DiningTableView {
  id: string;
  branchId: string;
  areaId: string | null;
  label: string;
  seats: number;
  shape: TableShape;
  x: number;
  y: number;
  w: number;
  h: number;
  isActive: boolean;
  /** Bills still open on it. A table with one can't be removed. */
  openTabs: number;
}

export interface FloorView {
  areas: DiningAreaView[];
  tables: DiningTableView[];
}

/**
 * The floor plan: areas ("Terrace") and the tables in them. Tills pull both
 * and draw them; they never edit them. Removal is a soft delete, which is how
 * a till learns a table is gone.
 */
@Injectable()
export class FloorService {
  constructor(private readonly db: TenantDatabase) {}

  async floor(query: ListFloorDto): Promise<FloorView> {
    return this.db.run(async (tx) => {
      await assertActive(tx);
      const areas = await tx
        .select(areaColumns)
        .from(schema.diningAreas)
        .where(and(isNull(schema.diningAreas.deletedAt), branchFilter(schema.diningAreas.branchId, query.branchId)))
        .orderBy(asc(schema.diningAreas.sortOrder), asc(schema.diningAreas.name));
      const tables = await tx
        .select(tableColumns)
        .from(schema.diningTables)
        .where(and(isNull(schema.diningTables.deletedAt), branchFilter(schema.diningTables.branchId, query.branchId)))
        .orderBy(asc(schema.diningTables.label));
      const open = await openTabCounts(tx, tables.map((t) => t.id));
      return { areas, tables: tables.map((t) => ({ ...t, openTabs: open.get(t.id) ?? 0 })) };
    });
  }

  async createArea(dto: CreateDiningAreaDto): Promise<DiningAreaView> {
    assertBranchInScope(dto.branchId);
    const tenantId = RequestContext.requireTenantId();
    return this.db.run(async (tx) => {
      await assertActive(tx);
      await assertBranch(tx, dto.branchId);
      const [row] = await tx.insert(schema.diningAreas).values({ tenantId, ...dto }).returning(areaColumns);
      return row!;
    });
  }

  async updateArea(id: string, dto: UpdateDiningAreaDto): Promise<DiningAreaView> {
    return this.db.run(async (tx) => {
      await assertActive(tx);
      const area = await findArea(tx, id);
      assertBranchInScope(area.branchId);
      const [row] = await tx.update(schema.diningAreas).set(dto).where(eq(schema.diningAreas.id, id)).returning(areaColumns);
      return row!;
    });
  }

  /** Its tables stay, unassigned: removing a room's name doesn't clear the bills on its tables. */
  async removeArea(id: string): Promise<void> {
    await this.db.run(async (tx) => {
      await assertActive(tx);
      const area = await findArea(tx, id);
      assertBranchInScope(area.branchId);
      await tx.update(schema.diningTables).set({ areaId: null }).where(eq(schema.diningTables.areaId, id));
      await tx.update(schema.diningAreas).set({ deletedAt: new Date() }).where(eq(schema.diningAreas.id, id));
    });
  }

  async createTable(dto: CreateDiningTableDto): Promise<DiningTableView> {
    assertBranchInScope(dto.branchId);
    const tenantId = RequestContext.requireTenantId();
    return this.db.run(async (tx) => {
      await assertActive(tx);
      await assertBranch(tx, dto.branchId);
      if (dto.areaId) await assertAreaAt(tx, dto.areaId, dto.branchId);
      await assertLabelFree(tx, dto.branchId, dto.label);
      const [row] = await tx.insert(schema.diningTables).values({ tenantId, ...dto }).returning(tableColumns);
      return { ...row!, openTabs: 0 };
    });
  }

  async updateTable(id: string, dto: UpdateDiningTableDto): Promise<DiningTableView> {
    return this.db.run(async (tx) => {
      await assertActive(tx);
      const table = await findTable(tx, id);
      assertBranchInScope(table.branchId);
      if (dto.areaId) await assertAreaAt(tx, dto.areaId, table.branchId);
      if (dto.label && dto.label !== table.label) await assertLabelFree(tx, table.branchId, dto.label);
      const [row] = await tx.update(schema.diningTables).set(dto).where(eq(schema.diningTables.id, id)).returning(tableColumns);
      const open = await openTabCounts(tx, [id]);
      return { ...row!, openTabs: open.get(id) ?? 0 };
    });
  }

  /** Positions only, for a drag that moved several tables. All or nothing. */
  async arrangeTables(dto: ArrangeDiningTablesDto): Promise<FloorView> {
    const branchIds = await this.db.run(async (tx) => {
      await assertActive(tx);
      const ids = dto.tables.map((t) => t.id);
      const found = await tx
        .select({ id: schema.diningTables.id, branchId: schema.diningTables.branchId })
        .from(schema.diningTables)
        .where(and(inArray(schema.diningTables.id, ids), isNull(schema.diningTables.deletedAt)));
      if (found.length !== new Set(ids).size) throw new AppError(ERROR_CODES.NOT_FOUND, "A table on the plan no longer exists. Reload it.");
      const branchOf = new Map(found.map((t) => [t.id, t.branchId]));
      for (const t of found) assertBranchInScope(t.branchId);

      for (const t of dto.tables) {
        if (t.areaId) await assertAreaAt(tx, t.areaId, branchOf.get(t.id)!);
        await tx
          .update(schema.diningTables)
          .set({ x: t.x, y: t.y, w: t.w, h: t.h, ...(t.areaId !== undefined ? { areaId: t.areaId } : {}) })
          .where(eq(schema.diningTables.id, t.id));
      }
      return [...new Set(found.map((t) => t.branchId))];
    });
    return this.floor({ branchId: branchIds.length === 1 ? branchIds[0] : undefined });
  }

  /** Refused while a bill is open on it: the waiter would lose the table the guests are sitting at. */
  async removeTable(id: string): Promise<void> {
    await this.db.run(async (tx) => {
      await assertActive(tx);
      const table = await findTable(tx, id);
      assertBranchInScope(table.branchId);
      const open = await openTabCounts(tx, [id]);
      if (open.get(id)) {
        throw new AppError(ERROR_CODES.CONFLICT, `Table ${table.label} has an open bill. Settle or move it first.`);
      }
      await tx.update(schema.diningTables).set({ deletedAt: new Date() }).where(eq(schema.diningTables.id, id));
    });
  }
}

const areaColumns = {
  id: schema.diningAreas.id,
  branchId: schema.diningAreas.branchId,
  name: schema.diningAreas.name,
  sortOrder: schema.diningAreas.sortOrder,
  isActive: schema.diningAreas.isActive,
};

const tableColumns = {
  id: schema.diningTables.id,
  branchId: schema.diningTables.branchId,
  areaId: schema.diningTables.areaId,
  label: schema.diningTables.label,
  seats: schema.diningTables.seats,
  shape: schema.diningTables.shape,
  x: schema.diningTables.x,
  y: schema.diningTables.y,
  w: schema.diningTables.w,
  h: schema.diningTables.h,
  isActive: schema.diningTables.isActive,
};

async function assertBranch(tx: Transaction, branchId: string): Promise<void> {
  const branch = await tx.query.branches.findFirst({ where: (t, { eq: e }) => e(t.id, branchId), columns: { id: true } });
  if (!branch) throw new AppError(ERROR_CODES.NOT_FOUND, "Branch not found");
}

async function findArea(tx: Transaction, id: string) {
  const row = await tx.query.diningAreas.findFirst({
    where: (t, { and: a, eq: e, isNull: n }) => a(e(t.id, id), n(t.deletedAt)),
    columns: { id: true, branchId: true },
  });
  if (!row) throw new AppError(ERROR_CODES.NOT_FOUND, "Dining area not found");
  return row;
}

async function assertAreaAt(tx: Transaction, areaId: string, branchId: string): Promise<void> {
  const area = await findArea(tx, areaId);
  if (area.branchId !== branchId) throw new AppError(ERROR_CODES.VALIDATION_FAILED, "That area is at another branch.");
}

async function findTable(tx: Transaction, id: string) {
  const row = await tx.query.diningTables.findFirst({
    where: (t, { and: a, eq: e, isNull: n }) => a(e(t.id, id), n(t.deletedAt)),
    columns: { id: true, branchId: true, label: true },
  });
  if (!row) throw new AppError(ERROR_CODES.NOT_FOUND, "Table not found");
  return row;
}

async function assertLabelFree(tx: Transaction, branchId: string, label: string): Promise<void> {
  const taken = await tx.query.diningTables.findFirst({
    where: (t, { and: a, eq: e, isNull: n }) => a(e(t.branchId, branchId), e(t.label, label), n(t.deletedAt)),
    columns: { id: true },
  });
  if (taken) throw new AppError(ERROR_CODES.CONFLICT, `This branch already has a table called "${label}".`);
}

async function openTabCounts(tx: Transaction, tableIds: string[]): Promise<Map<string, number>> {
  if (tableIds.length === 0) return new Map();
  const rows = await tx
    .select({ tableId: schema.diningTabs.tableId })
    .from(schema.diningTabs)
    .where(and(inArray(schema.diningTabs.tableId, tableIds), inArray(schema.diningTabs.status, ["open", "billed"])));
  const counts = new Map<string, number>();
  for (const r of rows) if (r.tableId) counts.set(r.tableId, (counts.get(r.tableId) ?? 0) + 1);
  return counts;
}
