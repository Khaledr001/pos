import { and, eq, inArray, isNull, schema, sql, type Transaction } from "@devsfleet/db";
import type { SyncWarning } from "@devsfleet/shared-types";
import { AppError, ERROR_CODES, Money } from "@devsfleet/shared-utils";

/** The open-bill parts of a sale as the till sends them. None on a sale rung up without a bill. */
export interface TabSettlementInput {
  branchId: string;
  tabLocalId?: string | undefined;
  lines: { variantId: string; quantity: number; discountPercent?: number | undefined; tabItemLocalId?: string | undefined }[];
}

export interface TabSettlementPlan {
  tabId: string;
  /** Index-aligned with the sale's lines: the bill item each one pays for, if any. */
  itemIds: (string | null)[];
  /** Lines paying for an item a manager gave away: a 100% discount there needs no discount authority. */
  compedLines: ReadonlySet<number>;
}

/**
 * Thrown when the bill or an item the sale names hasn't reached the server
 * yet. Not an AppError on purpose: the sync push reads that as transient and
 * retries, and the till pushes the bill before the sale anyway, so this only
 * happens when the bill's own push failed and is being retried too.
 */
export class TabNotYetSyncedError extends Error {}

/**
 * Check a sale that pays for items on an open bill, before anything is written.
 *
 * Refused: a line that names an item but not what was ordered (a different
 * dish or quantity), and the same item twice. NOT refused: an item another
 * till has already been paid for, or one voided since. By the time this sale
 * arrives the money was taken; refusing it would lose the record of that.
 * `finishTabSettlement` records it and returns a warning instead.
 */
export async function prepareTabSettlement(tx: Transaction, input: TabSettlementInput): Promise<TabSettlementPlan | null> {
  const named = input.lines.map((l) => l.tabItemLocalId ?? null);
  if (!input.tabLocalId) {
    if (named.some((id) => id !== null)) {
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, "A line names a bill item, but the sale names no bill.");
    }
    return null;
  }

  const tab = await tx.query.diningTabs.findFirst({
    where: (t, { eq: e }) => e(t.localId, input.tabLocalId!),
    columns: { id: true, branchId: true },
  });
  if (!tab) throw new TabNotYetSyncedError("The bill this sale pays has not reached the server yet.");
  if (tab.branchId !== input.branchId) {
    throw new AppError(ERROR_CODES.VALIDATION_FAILED, "This bill belongs to another branch.");
  }

  const localIds = named.filter((id): id is string => id !== null);
  if (new Set(localIds).size !== localIds.length) {
    throw new AppError(ERROR_CODES.VALIDATION_FAILED, "The same bill item is on this sale twice.");
  }

  const items =
    localIds.length > 0
      ? await tx
          .select({
            id: schema.diningTabItems.id,
            localId: schema.diningTabItems.localId,
            variantId: schema.diningTabItems.variantId,
            quantity: schema.diningTabItems.quantity,
            productName: schema.diningTabItems.productName,
            compedAt: schema.diningTabItems.compedAt,
            branchId: schema.diningTabs.branchId,
          })
          .from(schema.diningTabItems)
          .innerJoin(schema.diningTabs, eq(schema.diningTabs.id, schema.diningTabItems.tabId))
          .where(inArray(schema.diningTabItems.localId, localIds))
      : [];
  const byLocalId = new Map(items.map((i) => [i.localId, i]));

  const compedLines = new Set<number>();
  const itemIds = input.lines.map((line, index) => {
    if (!line.tabItemLocalId) return null;
    const item = byLocalId.get(line.tabItemLocalId);
    if (!item) throw new TabNotYetSyncedError("An item on this bill has not reached the server yet.");
    // Moved to another bill by another till is fine; to another branch is not.
    if (item.branchId !== input.branchId) {
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, `${item.productName} is on a bill at another branch.`);
    }
    if (item.variantId !== line.variantId || Money.toMinor(item.quantity) !== Money.toMinor(String(line.quantity))) {
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, `This sale's line for ${item.productName} doesn't match what was ordered.`, {
        tabItemLocalId: line.tabItemLocalId,
      });
    }
    if (item.compedAt && line.discountPercent === 100) compedLines.add(index);
    return item.id;
  });

  return { tabId: tab.id, itemIds, compedLines };
}

/**
 * Mark the items paid and close each bill nothing is left owing on.
 *
 * The update only takes items still unpaid and not voided, and it locks them,
 * so of two tills settling the same items at once exactly one claims each.
 * Whatever this sale couldn't claim was paid twice: the warning says which,
 * so a manager refunds it.
 */
export async function finishTabSettlement(tx: Transaction, plan: TabSettlementPlan, saleId: string): Promise<SyncWarning | null> {
  const wanted = plan.itemIds.filter((id): id is string => id !== null);
  if (wanted.length === 0) return null;

  const claimed = await tx
    .update(schema.diningTabItems)
    .set({ settledSaleId: saleId })
    .where(
      and(
        inArray(schema.diningTabItems.id, wanted),
        isNull(schema.diningTabItems.settledSaleId),
        isNull(schema.diningTabItems.voidedAt),
      ),
    )
    .returning({ id: schema.diningTabItems.id, tabId: schema.diningTabItems.tabId });

  await closeSettledTabs(tx, [plan.tabId, ...claimed.map((c) => c.tabId)]);

  const claimedIds = new Set(claimed.map((c) => c.id));
  const missed = wanted.filter((id) => !claimedIds.has(id));
  if (missed.length === 0) return null;

  const rows = await tx
    .select({ productName: schema.diningTabItems.productName, voidedAt: schema.diningTabItems.voidedAt })
    .from(schema.diningTabItems)
    .where(inArray(schema.diningTabItems.id, missed));
  const names = rows.map((r) => (r.voidedAt ? `${r.productName} (voided)` : r.productName));
  return {
    type: "already_settled",
    message: `Paid twice: ${names.join(", ")} ${names.length === 1 ? "was" : "were"} already paid for or voided. A refund is owed.`,
    context: { tabItemIds: missed },
  };
}

/**
 * A voided sale gives its items back to their bills, unpaid, and reopens a
 * bill it had closed: the guests still owe for what they ate.
 */
export async function releaseTabSettlement(tx: Transaction, saleId: string): Promise<void> {
  const released = await tx
    .update(schema.diningTabItems)
    .set({ settledSaleId: null })
    .where(eq(schema.diningTabItems.settledSaleId, saleId))
    .returning({ tabId: schema.diningTabItems.tabId });
  const tabIds = [...new Set(released.map((r) => r.tabId))];
  if (tabIds.length === 0) return;
  await tx
    .update(schema.diningTabs)
    .set({ status: "open", closedAt: null, billedAt: null })
    .where(and(inArray(schema.diningTabs.id, tabIds), eq(schema.diningTabs.status, "closed"), isNull(schema.diningTabs.mergedIntoTabId)));
}

/**
 * Close every open bill among these whose items are all paid for or voided,
 * and at least one was paid. An empty bill stays open: it was opened for
 * guests who haven't ordered yet, not settled.
 */
export async function closeSettledTabs(tx: Transaction, tabIds: string[]): Promise<void> {
  const ids = [...new Set(tabIds)];
  if (ids.length === 0) return;
  await tx
    .update(schema.diningTabs)
    .set({ status: "closed", closedAt: new Date() })
    .where(
      and(
        inArray(schema.diningTabs.id, ids),
        inArray(schema.diningTabs.status, ["open", "billed"]),
        // dining_tabs.id written out: Drizzle leaves an interpolated column
        // unqualified here, and inside the subquery a bare "id" is the item's.
        sql`EXISTS (SELECT 1 FROM dining_tab_items i WHERE i.tab_id = dining_tabs.id AND i.settled_sale_id IS NOT NULL)`,
        sql`NOT EXISTS (SELECT 1 FROM dining_tab_items i WHERE i.tab_id = dining_tabs.id AND i.settled_sale_id IS NULL AND i.voided_at IS NULL)`,
      ),
    );
}
