import { createHash } from "node:crypto";
import { hostname, networkInterfaces, platform } from "node:os";
import type { IpcMain } from "electron";
import { app } from "electron";
import * as repo from "../db/repositories.js";
import { getDatabase, resetDatabase } from "../db/sqlite.js";
import { verifyPinLocally } from "../db/local-auth.js";
import { ApiError, authorizedRequest, branchId as terminalBranchId, loginWithPin, verifyOverride } from "../sync/api-client.js";
import { syncNow } from "../sync/index.js";
import { enqueueFollowUpTickets } from "../kitchen/queue.js";
import { kickKitchenQueue } from "../kitchen/worker.js";
import * as tabs from "../db/tabs.js";

/**
 * Every handler the preload bridge declares, in one place.
 *
 * Each one is a thin wrapper over `repositories.ts` — the main process holds no
 * business logic of its own. Totals, floors and tax are computed by
 * `@devsfleet/shared-utils`, the same code the API runs, so a receipt printed
 * offline and the invoice the server later issues cannot disagree.
 */
export function registerDataHandlers(ipcMain: IpcMain): void {
  ipcMain.handle("catalog:search", (_event, query: string, limit?: number) =>
    repo.searchProducts(query ?? "", limit),
  );
  ipcMain.handle("catalog:by-barcode", (_event, barcode: string) =>
    repo.findByBarcode(barcode ?? ""),
  );
  ipcMain.handle("catalog:units-for-variant", (_event, variantId: string) =>
    repo.unitsForVariant(variantId ?? ""),
  );
  ipcMain.handle("catalog:modifier-groups", (_event, productId: string) =>
    repo.modifierGroupsFor(productId ?? ""),
  );
  ipcMain.handle("terminal:config", () => repo.terminalConfig());
  ipcMain.handle("terminal:order-prefix", () => repo.getState("order_prefix") ?? "");
  ipcMain.handle("terminal:set-order-prefix", (_event, prefix: string) => {
    // Short and plain: it is printed huge on the slip and called out loud.
    const clean = String(prefix ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 3);
    repo.setState("order_prefix", clean || null);
    return clean;
  });
  ipcMain.handle("customers:search", (_event, query: string) =>
    repo.searchCustomers(query ?? ""),
  );
  ipcMain.handle("customers:create", (_event, input: repo.NewCustomerInput) => {
    const customer = repo.createCustomer(input);
    // Nudge the sync loop so the server assigns a real id promptly — the
    // local row is re-keyed to it on settlement. Fire-and-forget: the
    // customer already exists locally and the sale must not wait.
    syncNow();
    return customer;
  });
  ipcMain.handle("customers:payment", (_event, input: repo.AccountPaymentInput) => {
    const payment = repo.recordAccountPayment(input);
    syncNow();
    return payment;
  });

  /**
   * TRANSFERS and RECEIVING — the two screens that are online-only by nature.
   *
   * Stock at another branch, and stock a supplier has not delivered yet, are
   * both things this terminal cannot know offline: there is no local mirror
   * for either, and inventing one would mean a cashier acting on a figure
   * that was true yesterday. So these proxy straight to the API — but from
   * the MAIN process, which holds the terminal's tokens and refreshes them.
   * The renderer's own api-client could not: nothing writes its token under
   * Electron PIN login, and sign-out clears it, so both screens were making
   * unauthenticated calls and rendering an empty list on a working till.
   *
   * `branchId` is taken from the terminal's own state, never from the
   * renderer — a till may only receive stock into the branch it is standing
   * in, and letting the caller name it would make that the renderer's choice.
   */
  ipcMain.handle("transfers:list", () => {
    const branch = terminalBranchId();
    if (!branch) throw new Error("This terminal is not bound to a branch yet.");
    return authorizedRequest("GET", `/transfers?branchId=${encodeURIComponent(branch)}`);
  });
  ipcMain.handle("transfers:request", (_event, input: { fromBranchId: string; items: unknown[]; notes?: string }) => {
    const branch = terminalBranchId();
    if (!branch) throw new Error("This terminal is not bound to a branch yet.");
    return authorizedRequest("POST", "/transfers", {
      fromBranchId: input.fromBranchId,
      toBranchId: branch,
      items: input.items,
      ...(input.notes ? { notes: input.notes } : {}),
    });
  });
  ipcMain.handle("transfers:receive", (_event, id: string) =>
    authorizedRequest("POST", `/transfers/${id}/receive`, {}),
  );
  ipcMain.handle("transfers:branches", () => authorizedRequest("GET", "/branches"));

  ipcMain.handle("purchases:expected", () => {
    const branch = terminalBranchId();
    if (!branch) throw new Error("This terminal is not bound to a branch yet.");
    const scope = `branchId=${encodeURIComponent(branch)}`;
    return Promise.all([
      authorizedRequest("GET", `/purchases?${scope}&status=sent`),
      authorizedRequest("GET", `/purchases?${scope}&status=partial`),
    ]);
  });
  ipcMain.handle("purchases:detail", (_event, id: string) =>
    authorizedRequest("GET", `/purchases/${id}`),
  );
  ipcMain.handle("purchases:receive", (_event, input: unknown) =>
    authorizedRequest("POST", "/purchases/receive", input),
  );

  ipcMain.handle("cash:current", () => repo.getOpenCashSession());
  ipcMain.handle("cash:open", (_event, openingAmount: string) =>
    repo.openCashSession(String(openingAmount ?? "0"), repo.getState("branch_id")),
  );
  ipcMain.handle("cash:close", (_event, countedAmount: string, notes?: string) => {
    repo.closeCashSession(String(countedAmount ?? "0"), notes);
    syncNow();
  });
  ipcMain.handle(
    "cash:movement",
    (_event, type: "cash_in" | "cash_out", amount: string, reason: string) => {
      repo.recordCashMovement(type, String(amount ?? "0"), reason ?? "");
    },
  );

  ipcMain.handle("carts:hold", (_event, cart: Parameters<typeof repo.holdCart>[0]) =>
    repo.holdCart(cart),
  );
  ipcMain.handle("carts:list", () => repo.listHeldCarts());
  ipcMain.handle("carts:restore", (_event, id: string) => repo.restoreHeldCart(id));
  ipcMain.handle("carts:discard", (_event, id: string) => repo.discardHeldCart(id));

  ipcMain.handle("sales:commit", (_event, draft: repo.SaleDraftInput) => {
    const receipt = repo.commitSale(draft);
    // The kitchen first: its printers are on the shop's network and need no server.
    if (receipt.kitchenTickets) kickKitchenQueue();
    // Fire and forget. Waiting for the server would put the counter behind the
    // shop's internet connection, which is precisely what offline-first means
    // to avoid.
    syncNow();
    return receipt;
  });
  // --- restaurant: open bills ---------------------------------------------
  // Each change syncs at once: another till may be standing at the same table.
  ipcMain.handle("tabs:floor", () => tabs.floorPlan());
  ipcMain.handle("tabs:get", (_event, localId: string) => tabs.getTab(String(localId)));
  ipcMain.handle("tabs:open", (_event, input: tabs.OpenTabInput) => {
    const tab = tabs.openTab(input);
    syncNow();
    return tab;
  });
  ipcMain.handle("tabs:add-items", (_event, tabLocalId: string, items: tabs.TabItemInput[], userId: string | null) => {
    const tab = tabs.addTabItems(String(tabLocalId), items ?? [], userId ?? null);
    syncNow();
    return tab;
  });
  ipcMain.handle("tabs:send", (_event, tabLocalId: string) => {
    const result = tabs.sendTab(String(tabLocalId));
    if (result.tickets > 0) kickKitchenQueue();
    syncNow();
    return result;
  });
  ipcMain.handle("tabs:change", (_event, tabLocalId: string, change: tabs.TabChange) => {
    const tab = tabs.changeTab(String(tabLocalId), change);
    syncNow();
    return tab;
  });
  ipcMain.handle("tabs:change-item", (_event, itemLocalId: string, change: tabs.TabItemChange) => {
    const result = tabs.changeTabItem(String(itemLocalId), change);
    if (result.tickets > 0) kickKitchenQueue();
    syncNow();
    return result;
  });

  ipcMain.handle("sales:recent", (_event, limit?: number) => repo.recentSales(limit));
  ipcMain.handle("sales:find", (_event, reference: string) => repo.findSale(reference ?? ""));
  ipcMain.handle("sales:commit-return", (_event, draft: repo.ReturnDraftInput) => {
    const receipt = repo.commitReturn(draft);
    syncNow();
    return receipt;
  });

  /**
   * Void a sale outright. ONLINE ONLY, and deliberately so.
   *
   * Everything else a till does is queued through the outbox and reconciled
   * later. A void cannot be: it addresses a sale by its SERVER id, restocks
   * every line and reverses every payment in one server transaction, and the
   * server refuses it once anything on that sale has been returned. Queuing
   * one would mean promising the cashier an outcome that a return pushed
   * from another terminal an hour earlier can invalidate — the till would
   * print "voided" for a sale the business never voided.
   *
   * So a sale that has not synced has no server id and cannot be voided at
   * all. That is not a gap to paper over: until it syncs, no other terminal
   * and no report has ever seen it, and a full-quantity RETURN — which does
   * work offline — reverses it in every way that matters to the shop.
   */
  ipcMain.handle("sales:void", async (_event, localId: string, reason: string) => {
    const sale = repo.findSale(String(localId ?? "")) as
      | { serverId?: string | null; saleNumber?: string | null }
      | null;

    if (!sale) throw new Error("That sale is not on this terminal.");
    if (!sale.serverId) {
      throw new Error(
        "This sale has not reached the server yet, so it cannot be voided. " +
          "Sync first, or take everything back as a return instead.",
      );
    }
    if (!String(reason ?? "").trim()) throw new Error("A void needs a reason.");

    await authorizedRequest("POST", `/sales/${sale.serverId}/void`, {
      reason: String(reason).trim(),
    });

    // Only now — the server is the authority on whether the void happened.
    repo.markSaleVoided(String(localId));

    // Tell the kitchen to stop: a VOID ticket to every station that got the order.
    const db = getDatabase();
    const voidTickets = db.transaction(() => enqueueFollowUpTickets(db, String(localId), "void", String(reason).trim()))();
    if (voidTickets > 0) kickKitchenQueue();
  });

  ipcMain.handle("quotations:save", (_event, draft: repo.SaleDraftInput) => {
    const receipt = repo.saveQuotation(draft);
    syncNow();
    return receipt;
  });
  ipcMain.handle("quotations:list", () => repo.listQuotations());

  ipcMain.handle("auth:pin-login", async (_event, pin: string) => {
    const pinValue = String(pin ?? "");

    try {
      const user = await loginWithPin(pinValue);
      tabs.rememberSignedIn(user.permissions);
      syncNow();
      return user;
    } catch (err) {
      /**
       * The server has spoken. Trust it, whatever it said.
       *
       * `ApiError` means a real HTTP response came back — wrong PIN, a
       * locked account, a deactivated device. Falling back to the local
       * mirror here would mean a server-side lockout or deactivation could
       * be worked around simply by asking the same wrong question of a
       * (possibly stale) local copy instead. Only a request that never got
       * an answer at all — the network genuinely unreachable — falls
       * through to it.
       */
      if (err instanceof ApiError) throw err;

      const branch = repo.getState("branch_id");
      if (!branch) throw err;

      const user = verifyPinLocally(pinValue, branch);
      tabs.rememberSignedIn(user.permissions);
      // No fresh token to sync with — this still uses whatever the device
      // last stored, and simply does nothing useful if that has expired too.
      syncNow();
      return user;
    }
  });

  /**
   * An override approves ONE action. It does not change who is signed in.
   *
   * The previous implementation called `loginWithPin`, which stores tokens —
   * so approving a discount silently swapped the cashier's session for the
   * manager's, and every sale, drawer movement and audit row after it named
   * the wrong person. The server now answers without minting anything.
   *
   * This needs the network, like PIN login itself, and for the same reason:
   * checking a PIN offline means keeping something PIN-equivalent on a machine
   * that sits in a shop. Callers must treat a rejection as "ask a manager to
   * come to the till", not as a failure to retry.
   */
  ipcMain.handle(
    "auth:manager-override",
    async (_event, pin: string, requiredPermission: string, reason?: string) => {
      try {
        const result = await verifyOverride(
          String(pin ?? ""),
          String(requiredPermission ?? ""),
          reason ? String(reason) : undefined,
        );
        // The grant travels back to the renderer so it can be attached to the
        // document being approved. It is opaque here and stays opaque there.
        return { managerName: result.approvedBy.name, grant: result.grant };
      } catch (err) {
        if (err instanceof ApiError) throw err;

        /**
         * A genuinely unreachable server, not a refusal — `ApiError` would
         * have been thrown for anything the server actually answered, wrong
         * PIN included.
         *
         * There is deliberately no local fallback here, unlike PIN sign-in.
         * Verifying identity locally would be the easy half; the sale still
         * needs the APPROVAL to reach the server as something it will trust,
         * and nothing on this terminal can sign a grant the server would
         * accept — that needs a device-signing-key architecture that does not
         * exist. A local-only "approval" would let the cashier proceed
         * believing it worked, and the sale would be refused on push every
         * single time, discovered only once it lands in the rejected-items
         * list Stage 1.4 built — worse than refusing here, plainly, while the
         * manager is still standing at the till and can decide what to do.
         */
        throw new Error(
          "A manager's approval needs the network. Reconnect, or handle this sale once back online.",
        );
      }
    },
  );

  ipcMain.handle("device:info", () => ({
    deviceId: repo.getState("device_id"),
    branchId: repo.getState("branch_id"),
    apiUrl: repo.getState("api_url"),
    hardwareId: hardwareId(),
    version: app.getVersion(),
  }));

  /**
   * Bind this installation to a device row.
   *
   * Deliberately manual: an operator pastes the terminal id and branch id an
   * administrator created for them. A self-registering terminal is a terminal
   * anybody with the installer can add to your tenant.
   */
  ipcMain.handle(
    "device:activate",
    (_event, activationCode: string, apiUrl: string) => {
      const [device, branch] = String(activationCode ?? "").split(":");
      if (!device || !branch) {
        throw new Error("Activation code must be <terminal-id>:<branch-id>");
      }

      repo.setState("api_url", String(apiUrl ?? "").replace(/\/+$/, ""));
      repo.setState("device_id", device.trim());
      repo.setState("branch_id", branch.trim());
      repo.setState("hardware_id", hardwareId());

      syncNow();
      return { deviceId: device.trim() };
    },
  );

  /**
   * Undo device:activate. Refused while anything in the outbox has not
   * reached the server: unpairing wipes the whole local database, including
   * OUTBOX rows, and an unsynced sale is a day's takings with nowhere else to
   * go once this runs.
   */
  ipcMain.handle("device:unpair", (_event, force = false) => {
    const { pending, failed } = repo.outboxCounts();
    if (pending + failed > 0 && !force) {
      /**
       * Refusing outright is right by default, but it cannot be the ONLY
       * answer: draining the outbox needs a signed-in session, and the
       * reason to be unpairing is usually that nobody can sign in — a till
       * bound to the wrong branch, or to a server that no longer answers.
       * Refusal alone leaves that terminal unrecoverable from its own UI.
       * `force` is the deliberate, typed-confirmation way out.
       *
       * The count leads the message because the renderer parses it back out
       * to name what would be lost; custom Error properties do not survive
       * Electron's IPC serialisation, so the message is the channel.
       */
      throw new Error(
        `${pending + failed} sale(s) have not synced to the server yet. ` +
          "Sync — or resolve the Sync Attention Queue — before unpairing this terminal.",
      );
    }
    resetDatabase();
  });

  /**
   * The outbox items a human has to look at: a permanent rejection, or a push
   * that succeeded with a caveat. See `outboxAttentionItems` for why both
   * belong in one list.
   */
  ipcMain.handle("outbox:attention-items", () => repo.outboxAttentionItems());

  ipcMain.handle("outbox:retry", (_event, localId: string) => {
    repo.retryOutboxItem(String(localId ?? ""));
    syncNow();
  });

  ipcMain.handle("outbox:discard", (_event, localId: string) => {
    repo.discardOutboxItem(String(localId ?? ""));
  });

  ipcMain.handle("outbox:acknowledge-warning", (_event, localId: string) => {
    repo.acknowledgeWarning(String(localId ?? ""));
  });
}

/**
 * A stable fingerprint for this machine.
 *
 * MAC address plus hostname plus platform, hashed. Not a security boundary —
 * it is how the server notices the same terminal reinstalled versus a second
 * one quietly sharing an activation.
 */
function hardwareId(): string {
  const macs = Object.values(networkInterfaces())
    .flat()
    .filter((iface): iface is NonNullable<typeof iface> => Boolean(iface))
    .filter((iface) => !iface.internal && iface.mac && iface.mac !== "00:00:00:00:00:00")
    .map((iface) => iface.mac)
    .sort();

  return createHash("sha256")
    .update([...macs, hostname(), platform()].join("|"))
    .digest("hex")
    .slice(0, 32);
}
