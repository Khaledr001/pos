import { randomUUID } from "node:crypto";
import { and, eq, isNull, schema, type Transaction } from "@devsfleet/db";
import { hasPermission, isTabOpen, type Permission, type SyncPushResult } from "@devsfleet/shared-types";
import { AppError, ERROR_CODES } from "@devsfleet/shared-utils";
import { Injectable } from "@nestjs/common";
import { RequestContext } from "../../common/context/request-context.js";
import { TenantDatabase } from "../../database/tenant-database.service.js";
import { OverrideGrantsService } from "../auth/override-grants.service.js";
import { StockService } from "../inventory/stock.service.js";
import { assertActive } from "./menu.service.js";
import { recordWaste } from "./recipes.js";
import { closeSettledTabs } from "./tab-settlement.js";
import type { AddTabItemPayload, OpenTabPayload, TabChangePayload, TabItemChangePayload } from "./tabs-dto.js";

type Tab = typeof schema.diningTabs.$inferSelect;
type Item = typeof schema.diningTabItems.$inferSelect;

/** Far more hops than a dining room produces; a cycle would be a bug, and this stops it looping. */
const MAX_MERGE_HOPS = 20;

/**
 * Open bills as the tills push them.
 *
 * Every till at a branch shares the branch's bills, and any of them may have
 * been offline when it changed one. So nothing here overwrites: a bill is
 * opened once, an item is added once, and everything after that (sent, voided,
 * given away, moved, merged) is an event applied on top, recorded in
 * `dining_tab_events` under the id the till minted for it. A retried push
 * finds its event there and changes nothing.
 *
 * Conflicts resolve towards keeping what happened in the room:
 *  - an item for a bill another till has closed goes onto a new bill on the
 *    same table, with a warning, rather than being lost or charged to nobody;
 *  - anything sent to a bill that was merged follows it to where it went.
 *
 * A change the server refuses leaves the till showing something untrue, so
 * the bill is touched (its `updated_at` bumped) on the way out: every till's
 * next pull brings it back in line.
 */
@Injectable()
export class TabsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly grants: OverrideGrantsService,
    private readonly stock: StockService,
  ) {}

  async openTab(localId: string, payload: OpenTabPayload, branchId: string): Promise<SyncPushResult> {
    const user = RequestContext.requireUser();
    const tenantId = RequestContext.requireTenantId();
    return this.db.run(async (tx) => {
      await assertActive(tx);
      const known = await tx.query.diningTabs.findFirst({ where: (t, { eq: e }) => e(t.localId, localId), columns: { id: true } });
      if (known) return { localId, outcome: "duplicate", serverId: known.id };

      const table = await tableAt(tx, payload.tableId, branchId);
      const [tab] = await tx
        .insert(schema.diningTabs)
        .values({
          tenantId,
          branchId,
          // A table removed from the plan while the till was offline: the bill
          // still stands, under the name the waiter knew it by.
          tableId: table?.id ?? null,
          tableLabel: table?.label ?? payload.tableLabel,
          orderType: payload.orderType,
          covers: payload.covers,
          label: payload.label,
          customerId: await customerId(tx, payload.customerId),
          waiterId: user.id,
          openedAt: new Date(payload.openedAt),
          localId,
          deviceId: user.deviceId ?? null,
          syncedAt: new Date(),
          syncStatus: "synced",
        })
        .returning({ id: schema.diningTabs.id });
      return { localId, outcome: "applied", serverId: tab!.id };
    });
  }

  async addItem(localId: string, payload: AddTabItemPayload, branchId: string): Promise<SyncPushResult> {
    const user = RequestContext.requireUser();
    const tenantId = RequestContext.requireTenantId();
    return this.guarded(payload.tabLocalId, null, () =>
      this.db.run(async (tx) => {
        await assertActive(tx);
        const known = await tx.query.diningTabItems.findFirst({ where: (t, { eq: e }) => e(t.localId, localId), columns: { id: true } });
        if (known) return { localId, outcome: "duplicate", serverId: known.id };

        let tab = await resolveTab(tx, payload.tabLocalId, branchId);
        if (!tab) return notYet(localId, "The bill this item is for");

        let warning: SyncPushResult["warning"];
        if (!isTabOpen(tab.status)) {
          // Rung up on a till that hadn't heard the bill was paid. The guests
          // still ate it: it goes on a fresh bill at the same table.
          const closed = tab;
          tab = await openFollowOn(tx, closed, tenantId, user.id, user.deviceId ?? null);
          const where = closed.tableLabel ? `Table ${closed.tableLabel}` : (closed.label ?? "the same order");
          warning = {
            type: "tab_closed",
            message: `${payload.productName} was added after the bill was closed. It is on a new bill for ${where}.`,
            context: { closedTabId: closed.id, newTabId: tab.id, newTabLocalId: tab.localId },
          };
        } else if (tab.status === "billed") {
          // The printed bill no longer covers everything; it has to be printed again.
          await tx.update(schema.diningTabs).set({ status: "open", billedAt: null }).where(eq(schema.diningTabs.id, tab.id));
        }

        const [item] = await tx
          .insert(schema.diningTabItems)
          .values({
            tenantId,
            tabId: tab.id,
            variantId: payload.variantId,
            productName: payload.productName,
            variantName: payload.variantName,
            sku: payload.sku,
            quantity: String(payload.quantity),
            unitPrice: payload.unitPrice,
            taxPercent: payload.taxPercent,
            modifiers: payload.modifiers,
            kitchenNote: payload.kitchenNote,
            seat: payload.seat,
            course: payload.course,
            addedBy: user.id,
            addedAt: new Date(payload.addedAt),
            sentAt: payload.sentAt ? new Date(payload.sentAt) : null,
            localId,
            deviceId: user.deviceId ?? null,
            syncedAt: new Date(),
            syncStatus: "synced",
          })
          .returning({ id: schema.diningTabItems.id });

        return warning
          ? { localId, outcome: "applied_with_warning", serverId: item!.id, message: warning.message, warning }
          : { localId, outcome: "applied", serverId: item!.id };
      }),
    );
  }

  async changeTab(localId: string, payload: TabChangePayload, branchId: string): Promise<SyncPushResult> {
    const user = RequestContext.requireUser();
    const tenantId = RequestContext.requireTenantId();
    const { change } = payload;
    return this.guarded(payload.tabLocalId, null, () =>
      this.db.run(async (tx) => {
        await assertActive(tx);
        if (await eventKnown(tx, localId)) return { localId, outcome: "duplicate" };

        const tab = await resolveTab(tx, payload.tabLocalId, branchId);
        if (!tab) return notYet(localId, "This bill");
        const open = isTabOpen(tab.status);

        switch (change.kind) {
          case "transfer": {
            if (open) {
              const table = await tableAt(tx, change.tableId, branchId);
              await tx
                .update(schema.diningTabs)
                .set({ tableId: table?.id ?? null, tableLabel: table?.label ?? change.tableLabel })
                .where(eq(schema.diningTabs.id, tab.id));
            }
            break;
          }
          case "covers":
            if (open) await tx.update(schema.diningTabs).set({ covers: change.covers }).where(eq(schema.diningTabs.id, tab.id));
            break;
          case "label":
            if (open) await tx.update(schema.diningTabs).set({ label: change.label }).where(eq(schema.diningTabs.id, tab.id));
            break;
          case "billed":
            if (open) {
              await tx
                .update(schema.diningTabs)
                .set({ status: "billed", billedAt: new Date(payload.occurredAt) })
                .where(eq(schema.diningTabs.id, tab.id));
            }
            break;
          case "merge": {
            const target = await resolveTab(tx, change.intoTabLocalId, branchId);
            if (!target) return notYet(localId, "The bill this one is being merged into");
            if (target.id === tab.id || !open) break;
            if (!isTabOpen(target.status)) {
              throw new AppError(ERROR_CODES.CONFLICT, `That bill${target.tableLabel ? ` on Table ${target.tableLabel}` : ""} has already been paid.`);
            }
            await tx
              .update(schema.diningTabItems)
              .set({ tabId: target.id })
              .where(and(eq(schema.diningTabItems.tabId, tab.id), isNull(schema.diningTabItems.settledSaleId)));
            await tx
              .update(schema.diningTabs)
              .set({ status: "closed", closedAt: new Date(payload.occurredAt), mergedIntoTabId: target.id })
              .where(eq(schema.diningTabs.id, tab.id));
            await tx
              .update(schema.diningTabs)
              .set({
                status: "open",
                billedAt: null,
                covers: tab.covers || target.covers ? (tab.covers ?? 0) + (target.covers ?? 0) : null,
              })
              .where(eq(schema.diningTabs.id, target.id));
            break;
          }
          case "void": {
            if (!open) break;
            // A bill with food on it is voided an item at a time, each with its
            // own reason and approval; this is for one opened by mistake.
            const owing = await tx
              .select({ id: schema.diningTabItems.id })
              .from(schema.diningTabItems)
              .where(and(eq(schema.diningTabItems.tabId, tab.id), isNull(schema.diningTabItems.settledSaleId), isNull(schema.diningTabItems.voidedAt)))
              .limit(1);
            if (owing.length > 0) throw new AppError(ERROR_CODES.CONFLICT, "This bill still has items on it. Void them first.");
            const paid = await tx
              .select({ id: schema.diningTabItems.id })
              .from(schema.diningTabItems)
              .where(and(eq(schema.diningTabItems.tabId, tab.id), isNull(schema.diningTabItems.voidedAt)))
              .limit(1);
            await tx
              .update(schema.diningTabs)
              // Part-paid and the rest voided is a paid bill, not a voided one.
              .set(paid.length > 0 ? { status: "closed", closedAt: new Date(payload.occurredAt) } : { status: "voided", closedAt: new Date(payload.occurredAt), voidReason: change.reason })
              .where(eq(schema.diningTabs.id, tab.id));
            break;
          }
        }

        await recordEvent(tx, { tenantId, localId, tabId: tab.id, itemId: null, change, userId: user.id, approvedBy: null, deviceId: user.deviceId ?? null, occurredAt: payload.occurredAt });
        return { localId, outcome: "applied" };
      }),
    );
  }

  async changeItem(localId: string, payload: TabItemChangePayload, branchId: string): Promise<SyncPushResult> {
    const user = RequestContext.requireUser();
    const tenantId = RequestContext.requireTenantId();
    const { change } = payload;

    // Signature checks, before the transaction: a forged or expired grant
    // simply adds nothing, and the user's own permissions decide.
    const approvals = "grant" in change && change.grant ? await this.grants.verify([change.grant]) : [];
    const authority = (permission: Permission): { allowed: boolean; approvedBy: string | null } => {
      if (hasPermission(user.permissions, permission)) return { allowed: true, approvedBy: user.id };
      const grant = approvals.find((a) => a.permission === permission);
      return grant ? { allowed: true, approvedBy: grant.sub } : { allowed: false, approvedBy: null };
    };

    return this.guarded(null, payload.itemLocalId, () =>
      this.db.run(async (tx) => {
        await assertActive(tx);
        if (await eventKnown(tx, localId)) return { localId, outcome: "duplicate" };

        const item = await lockItem(tx, payload.itemLocalId);
        if (!item) return notYet(localId, "This item");
        const tab = await tx.query.diningTabs.findFirst({ where: (t, { eq: e }) => e(t.id, item.tabId) });
        if (!tab || tab.branchId !== branchId) throw new AppError(ERROR_CODES.NOT_FOUND, "This item is on a bill at another branch.");

        let approvedBy: string | null = null;
        const at = new Date(payload.occurredAt);

        switch (change.kind) {
          case "sent":
            if (!item.sentAt) await tx.update(schema.diningTabItems).set({ sentAt: at }).where(eq(schema.diningTabItems.id, item.id));
            break;

          case "void": {
            if (item.voidedAt) break;
            if (item.settledSaleId) throw new AppError(ERROR_CODES.CONFLICT, `${item.productName} has already been paid for. Refund it from the sale instead.`);
            // Taking an unsent item off is a correction. Once the kitchen has
            // it, it is food that may already be cooking: a manager decides.
            if (item.sentAt) {
              const allowed = authority("restaurant:void");
              if (!allowed.allowed) {
                throw new AppError(
                  ERROR_CODES.INSUFFICIENT_PERMISSIONS,
                  `${item.productName} had already gone to the kitchen. Voiding it needs a manager's approval.`,
                );
              }
              approvedBy = allowed.approvedBy;
            }
            await tx
              .update(schema.diningTabItems)
              .set({
                voidedAt: at,
                voidedBy: user.id,
                voidApprovedBy: approvedBy,
                voidReason: change.reason,
                voidWasMade: change.wasMade === undefined ? null : change.wasMade ? 1 : 0,
              })
              .where(eq(schema.diningTabItems.id, item.id));
            // Cooked and thrown away: its ingredients are gone even though
            // nobody paid, and the ledger says why.
            if (change.wasMade && item.sentAt) {
              await recordWaste(this.stock, {
                tx,
                branchId: tab.branchId,
                variantId: item.variantId,
                modifierIds: (item.modifiers ?? []).map((m) => m.modifierId),
                quantity: item.quantity,
                referenceId: item.id,
                notes: `Voided after it was made: ${change.reason}`,
                ...(user.deviceId ? { deviceId: user.deviceId } : {}),
              });
            }
            await closeSettledTabs(tx, [item.tabId]);
            break;
          }

          case "comp": {
            if (item.compedAt) break;
            if (item.settledSaleId) throw new AppError(ERROR_CODES.CONFLICT, `${item.productName} has already been paid for.`);
            if (item.voidedAt) throw new AppError(ERROR_CODES.CONFLICT, `${item.productName} has been voided.`);
            const allowed = authority("restaurant:comp");
            if (!allowed.allowed) {
              throw new AppError(ERROR_CODES.INSUFFICIENT_PERMISSIONS, `Giving ${item.productName} away needs a manager's approval.`);
            }
            approvedBy = allowed.approvedBy;
            await tx
              .update(schema.diningTabItems)
              .set({ compedAt: at, compedBy: user.id, compApprovedBy: approvedBy, compReason: change.reason })
              .where(eq(schema.diningTabItems.id, item.id));
            break;
          }

          case "move": {
            const target = await resolveTab(tx, change.toTabLocalId, branchId);
            if (!target) return notYet(localId, "The bill this item is moving to");
            if (target.id === item.tabId) break;
            if (item.settledSaleId) throw new AppError(ERROR_CODES.CONFLICT, `${item.productName} has already been paid for.`);
            if (item.voidedAt) throw new AppError(ERROR_CODES.CONFLICT, `${item.productName} has been voided.`);
            if (!isTabOpen(target.status)) throw new AppError(ERROR_CODES.CONFLICT, "The bill it was moving to has already been paid.");
            await tx.update(schema.diningTabItems).set({ tabId: target.id }).where(eq(schema.diningTabItems.id, item.id));
            if (target.status === "billed") {
              await tx.update(schema.diningTabs).set({ status: "open", billedAt: null }).where(eq(schema.diningTabs.id, target.id));
            }
            await closeSettledTabs(tx, [item.tabId]);
            break;
          }
        }

        await recordEvent(tx, {
          tenantId,
          localId,
          tabId: item.tabId,
          itemId: item.id,
          // The grant is a credential, not a record of anything: who approved is kept in `approvedBy`.
          change: "grant" in change ? { ...change, grant: undefined } : change,
          userId: user.id,
          approvedBy,
          deviceId: user.deviceId ?? null,
          occurredAt: payload.occurredAt,
        });
        return { localId, outcome: "applied" };
      }),
    );
  }

  /**
   * Run a change; if the server refuses it, touch the bill it was about so
   * every till re-pulls the truth, then let the refusal through. The touch is
   * its own transaction: the refused one has rolled back.
   */
  private async guarded(tabLocalId: string | null, itemLocalId: string | null, run: () => Promise<SyncPushResult>): Promise<SyncPushResult> {
    try {
      return await run();
    } catch (error) {
      if (error instanceof AppError) await this.touch(tabLocalId, itemLocalId).catch(() => undefined);
      throw error;
    }
  }

  private async touch(tabLocalId: string | null, itemLocalId: string | null): Promise<void> {
    await this.db.run(async (tx) => {
      let tabId: string | undefined;
      if (tabLocalId) {
        tabId = (await tx.query.diningTabs.findFirst({ where: (t, { eq: e }) => e(t.localId, tabLocalId), columns: { id: true } }))?.id;
      } else if (itemLocalId) {
        tabId = (await tx.query.diningTabItems.findFirst({ where: (t, { eq: e }) => e(t.localId, itemLocalId), columns: { tabId: true } }))?.tabId;
      }
      if (!tabId) return;
      const now = new Date();
      await tx.update(schema.diningTabs).set({ updatedAt: now }).where(eq(schema.diningTabs.id, tabId));
      await tx.update(schema.diningTabItems).set({ updatedAt: now }).where(eq(schema.diningTabItems.tabId, tabId));
    });
  }
}

/**
 * Not refused: the bill or item it's about is in the same push or an earlier
 * one that hasn't landed yet. The till keeps it and tries again.
 */
function notYet(localId: string, what: string): SyncPushResult {
  return { localId, outcome: "deferred", code: ERROR_CODES.NOT_FOUND, message: `${what} has not reached the server yet.` };
}

/** The bill a till names, locked, followed through any merges to the one it lives on now. */
async function resolveTab(tx: Transaction, localId: string, branchId: string): Promise<Tab | null> {
  let [tab] = await tx.select().from(schema.diningTabs).where(eq(schema.diningTabs.localId, localId)).for("update");
  for (let hops = 0; tab?.mergedIntoTabId && hops < MAX_MERGE_HOPS; hops++) {
    [tab] = await tx.select().from(schema.diningTabs).where(eq(schema.diningTabs.id, tab.mergedIntoTabId)).for("update");
  }
  if (!tab) return null;
  if (tab.branchId !== branchId) throw new AppError(ERROR_CODES.NOT_FOUND, "This bill belongs to another branch.");
  return tab;
}

async function lockItem(tx: Transaction, localId: string): Promise<Item | null> {
  const [item] = await tx.select().from(schema.diningTabItems).where(eq(schema.diningTabItems.localId, localId)).for("update");
  return item ?? null;
}

/** A table at this branch, or null when there's none or it has been removed. */
async function tableAt(tx: Transaction, tableId: string | null, branchId: string) {
  if (!tableId) return null;
  const table = await tx.query.diningTables.findFirst({
    where: (t, { and: a, eq: e, isNull: n }) => a(e(t.id, tableId), n(t.deletedAt)),
    columns: { id: true, label: true, branchId: true },
  });
  if (table && table.branchId !== branchId) throw new AppError(ERROR_CODES.VALIDATION_FAILED, "That table is at another branch.");
  return table ?? null;
}

/** A customer opened at the till this shift is known by the id the till minted. */
async function customerId(tx: Transaction, reference: string | null): Promise<string | null> {
  if (!reference) return null;
  const customer = await tx.query.customers.findFirst({
    where: (t, { eq: e, or: o }) => o(e(t.id, reference), e(t.localId, reference)),
    columns: { id: true },
  });
  return customer?.id ?? null;
}

async function openFollowOn(tx: Transaction, closed: Tab, tenantId: string, userId: string, deviceId: string | null): Promise<Tab> {
  const [tab] = await tx
    .insert(schema.diningTabs)
    .values({
      tenantId,
      branchId: closed.branchId,
      tableId: closed.tableId,
      tableLabel: closed.tableLabel,
      orderType: closed.orderType,
      label: closed.label,
      customerId: closed.customerId,
      waiterId: userId,
      openedAt: new Date(),
      // Minted here, so every till, including the one that added the item, can name it.
      localId: randomUUID(),
      deviceId,
      syncedAt: new Date(),
      syncStatus: "synced",
    })
    .returning();
  return tab!;
}

async function eventKnown(tx: Transaction, localId: string): Promise<boolean> {
  const row = await tx.query.diningTabEvents.findFirst({ where: (t, { eq: e }) => e(t.localId, localId), columns: { id: true } });
  return !!row;
}

async function recordEvent(
  tx: Transaction,
  event: {
    tenantId: string;
    localId: string;
    tabId: string;
    itemId: string | null;
    change: { kind: string };
    userId: string;
    approvedBy: string | null;
    deviceId: string | null;
    occurredAt: string;
  },
): Promise<void> {
  const { kind, ...rest } = event.change;
  await tx.insert(schema.diningTabEvents).values({
    tenantId: event.tenantId,
    localId: event.localId,
    tabId: event.tabId,
    itemId: event.itemId,
    kind,
    payload: JSON.parse(JSON.stringify(rest)) as Record<string, unknown>,
    userId: event.userId,
    approvedBy: event.approvedBy,
    deviceId: event.deviceId,
    occurredAt: new Date(event.occurredAt),
  });
}

