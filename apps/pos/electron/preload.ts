import type { PrintFormat, SyncStatusSnapshot } from "@devsfleet/shared-types";
import { contextBridge, ipcRenderer } from "electron";

/**
 * The entire privileged surface available to the renderer.
 *
 * Deliberately a hand-written allowlist, not a generic `invoke(channel, args)`
 * passthrough. A generic bridge re-opens everything `contextIsolation` was
 * meant to close: the renderer could then call any registered handler with any
 * payload. Every capability the UI needs gets an explicit method here, and
 * nothing else is reachable.
 */

/**
 * Shapes are re-declared here rather than imported from the renderer's
 * src/lib/pos-data.ts. The preload script is a separate bundle in the main
 * process's world; importing renderer code into it would drag renderer
 * dependencies across the isolation boundary that this file exists to defend.
 */
interface BridgeProduct {
  /** The VARIANT id — the sellable unit. A sale line carries this, not productId. */
  id: string;
  productId: string;
  sku: string;
  barcode: string | null;
  name: string;
  variantName: string | null;
  unitAbbr: string;
  sellingPrice: string;
  minSellingPrice: string | null;
  taxPercent: string;
  stock: string;
  categoryName: string | null;
}

interface BridgeVariantUnit {
  id: string;
  unitId: string;
  unitName: string;
  unitAbbr: string;
  conversionFactor: string;
  barcode: string | null;
  priceOverride: string | null;
}

interface BridgeCustomer {
  id: string;
  name: string;
  company: string | null;
  phone: string | null;
  trn: string | null;
  priceListId: string | null;
  creditLimit: string;
  creditBalance: string;
  creditOnHold: boolean;
}

interface BridgeCashSession {
  id: string;
  openingAmount: string;
  openedAt: string;
  status: "open" | "closed";
  cashIn: string;
  cashOut: string;
  cashSales: string;
}

interface KitchenStatus {
  waiting: Array<{ stationCode: string; stationName: string | null; count: number; failing: boolean; lastError: string | null }>;
  stations: Array<{ id: string; code: string; name: string; printerAddress: string | null; paperWidth: 58 | 80; copies: number }>;
}

const api = {
  /**
   * Catalogue, read from the local SQLite mirror.
   *
   * Read-only by design: a terminal never edits a product. The catalogue
   * arrives by sync and leaves by sync, so there is no path by which one till
   * can disagree with another about what something costs.
   */
  catalog: {
    search: (query: string, limit?: number): Promise<BridgeProduct[]> =>
      ipcRenderer.invoke("catalog:search", query, limit),
    byBarcode: (barcode: string): Promise<BridgeProduct | null> =>
      ipcRenderer.invoke("catalog:by-barcode", barcode),
    unitsForVariant: (variantId: string): Promise<BridgeVariantUnit[]> =>
      ipcRenderer.invoke("catalog:units-for-variant", variantId),
    /** Restaurant: the option groups a dish offers. Empty for anything else. */
    modifierGroups: (productId: string): Promise<unknown[]> =>
      ipcRenderer.invoke("catalog:modifier-groups", productId),
  },

  /** What the last sync said about pricing and the restaurant module. */
  terminal: {
    config: (): Promise<{ pricing: unknown; restaurant: unknown }> => ipcRenderer.invoke("terminal:config"),
    /** Restaurant: what this till puts before its order numbers, so two tills never call the same one. */
    orderPrefix: (): Promise<string> => ipcRenderer.invoke("terminal:order-prefix"),
    setOrderPrefix: (prefix: string): Promise<string> => ipcRenderer.invoke("terminal:set-order-prefix", prefix),
  },

  customers: {
    search: (query: string): Promise<BridgeCustomer[]> =>
      ipcRenderer.invoke("customers:search", query),
    /**
     * Create one at the till, offline. Written to the local mirror under a
     * terminal-minted id and queued for push, so the cart can attach it
     * immediately — see repositories.ts's createCustomer.
     */
    createCustomer: (input: unknown): Promise<BridgeCustomer> =>
      ipcRenderer.invoke("customers:create", input),
    payment: (input: unknown): Promise<unknown> =>
      ipcRenderer.invoke("customers:payment", input),
  },

  /**
   * Inter-branch transfers and expected deliveries. Online-only by nature —
   * neither is mirrored locally — but proxied through the MAIN process so the
   * call carries the terminal's real, auto-refreshed token. See the handlers
   * in electron/ipc/index.ts for why the renderer cannot do this itself.
   */
  transfers: {
    list: (): Promise<unknown> => ipcRenderer.invoke("transfers:list"),
    /** The destination is always THIS terminal's branch; only the source is chosen. */
    request: (input: {
      fromBranchId: string;
      items: Array<{ variantId: string; quantity: number }>;
      notes?: string;
    }): Promise<unknown> => ipcRenderer.invoke("transfers:request", input),
    receive: (id: string): Promise<unknown> => ipcRenderer.invoke("transfers:receive", id),
    /** Other branches, to pick a source from. */
    branches: (): Promise<unknown> => ipcRenderer.invoke("transfers:branches"),
  },

  purchases: {
    /** Sent + partially-received orders for this branch, as a pair of responses. */
    expected: (): Promise<unknown> => ipcRenderer.invoke("purchases:expected"),
    detail: (id: string): Promise<unknown> => ipcRenderer.invoke("purchases:detail", id),
    receive: (input: unknown): Promise<unknown> =>
      ipcRenderer.invoke("purchases:receive", input),
  },

  cash: {
    current: (): Promise<BridgeCashSession | null> => ipcRenderer.invoke("cash:current"),
    open: (openingAmount: string): Promise<BridgeCashSession> =>
      ipcRenderer.invoke("cash:open", openingAmount),
    close: (countedAmount: string, notes?: string): Promise<void> =>
      ipcRenderer.invoke("cash:close", countedAmount, notes),
    movement: (
      type: "cash_in" | "cash_out",
      amount: string,
      reason: string,
    ): Promise<void> => ipcRenderer.invoke("cash:movement", type, amount, reason),
  },

  carts: {
    /** Parked carts live on the terminal — parking one must work offline. */
    hold: (cart: unknown): Promise<unknown> => ipcRenderer.invoke("carts:hold", cart),
    list: (): Promise<unknown[]> => ipcRenderer.invoke("carts:list"),
    restore: (id: string): Promise<unknown> => ipcRenderer.invoke("carts:restore", id),
    discard: (id: string): Promise<void> => ipcRenderer.invoke("carts:discard", id),
  },

  sales: {
    /**
     * Writes the sale to local SQLite and queues it in the outbox, then
     * returns. It deliberately does not wait for the network: the customer is
     * standing at the counter, and the sale is already real.
     */
    commit: (draft: unknown): Promise<unknown> => ipcRenderer.invoke("sales:commit", draft),
    recent: (limit?: number): Promise<unknown[]> =>
      ipcRenderer.invoke("sales:recent", limit),
    find: (reference: string): Promise<unknown> =>
      ipcRenderer.invoke("sales:find", reference),
    /** Same fire-and-forget posture as `commit` — the refund is already real. */
    commitReturn: (draft: unknown): Promise<unknown> =>
      ipcRenderer.invoke("sales:commit-return", draft),
    /**
     * Erase a sale that should never have been rung up. Unlike everything
     * else here this one waits for the server and rejects when offline —
     * see the `sales:void` handler for why it cannot be queued.
     */
    voidSale: (localId: string, reason: string): Promise<void> =>
      ipcRenderer.invoke("sales:void", localId, reason),
  },

  quotations: {
    save: (draft: unknown): Promise<unknown> => ipcRenderer.invoke("quotations:save", draft),
    list: (): Promise<unknown[]> => ipcRenderer.invoke("quotations:list"),
  },

  sync: {
    /** Force a sync cycle now — the "Sync" button on the status bar. */
    now: (): Promise<SyncStatusSnapshot> => ipcRenderer.invoke("sync:now"),
    status: (): Promise<SyncStatusSnapshot> => ipcRenderer.invoke("sync:status"),
    /** Push-based status updates, so the UI does not poll. */
    onStatusChange: (callback: (status: SyncStatusSnapshot) => void) => {
      const listener = (_: unknown, status: SyncStatusSnapshot) => callback(status);
      ipcRenderer.on("sync:status-changed", listener);
      return () => ipcRenderer.removeListener("sync:status-changed", listener);
    },
  },

  printer: {
    /**
     * Thermal 58mm/80mm or A4. Rendering happens in the main process. Omit
     * `format` to use this terminal's own configured printer — the cashier
     * does not choose a size at the till. `duplicate` marks the printed page
     * — pass true on a reprint of a sale that already left the till once.
     */
    printReceipt: (saleId: string, format?: PrintFormat, duplicate?: boolean): Promise<void> =>
      ipcRenderer.invoke("printer:receipt", saleId, format, duplicate ?? false),
    printTest: (format: PrintFormat): Promise<void> =>
      ipcRenderer.invoke("printer:test", format),
    /**
     * The configured format and whether the device is actually there. The sale
     * screen asks before auto-printing, so a till with no printer wired offers
     * the A4 copy rather than reporting a failure it could have predicted.
     */
    probe: (): Promise<{ format: PrintFormat; devicePath: string; reachable: boolean }> =>
      ipcRenderer.invoke("printer:probe"),
    list: (): Promise<Array<{ name: string; isDefault: boolean }>> =>
      ipcRenderer.invoke("printer:list"),
    getConfig: (): Promise<{ devicePath: string; format: PrintFormat }> =>
      ipcRenderer.invoke("printer:get-config"),
    setConfig: (config: { devicePath: string; format: PrintFormat }): Promise<void> =>
      ipcRenderer.invoke("printer:set-config", config),
  },

  /** Restaurant: tickets for the kitchen printers, queued locally and printed over the shop's network. */
  kitchen: {
    status: (): Promise<KitchenStatus> => ipcRenderer.invoke("kitchen:status"),
    retry: (): Promise<void> => ipcRenderer.invoke("kitchen:retry"),
    reroute: (fromCode: string, toCode: string): Promise<number> => ipcRenderer.invoke("kitchen:reroute", fromCode, toCode),
    reprint: (saleLocalId: string): Promise<number> => ipcRenderer.invoke("kitchen:reprint", saleLocalId),
    test: (code: string): Promise<void> => ipcRenderer.invoke("kitchen:test", code),
  },

  /**
   * Restaurant: open bills shared with every till at the branch. Each call
   * writes locally and queues the change for the server; none waits on it.
   * Shapes are the main process's (electron/db/tabs.ts), typed for the
   * renderer in src/lib/tabs.ts.
   */
  tabs: {
    floor: (): Promise<unknown> => ipcRenderer.invoke("tabs:floor"),
    get: (localId: string): Promise<unknown> => ipcRenderer.invoke("tabs:get", localId),
    open: (input: unknown): Promise<unknown> => ipcRenderer.invoke("tabs:open", input),
    addItems: (tabLocalId: string, items: unknown[], userId: string | null): Promise<unknown> =>
      ipcRenderer.invoke("tabs:add-items", tabLocalId, items, userId),
    send: (tabLocalId: string): Promise<{ sent: number; tickets: number }> => ipcRenderer.invoke("tabs:send", tabLocalId),
    change: (tabLocalId: string, change: unknown): Promise<unknown> => ipcRenderer.invoke("tabs:change", tabLocalId, change),
    changeItem: (itemLocalId: string, change: unknown): Promise<{ tickets: number }> =>
      ipcRenderer.invoke("tabs:change-item", itemLocalId, change),
    printBill: (bill: unknown): Promise<void> => ipcRenderer.invoke("tabs:print-bill", bill),
  },

  cashDrawer: {
    /**
     * Fires the ESC/POS kick pulse. Requires a reason so an unexplained drawer
     * opening is traceable — an unaudited "open drawer" button is a shrinkage
     * hole, not a feature.
     */
    open: (reason: string): Promise<void> => ipcRenderer.invoke("cash-drawer:open", reason),
  },

  scanner: {
    /**
     * USB HID scanners type their payload like a keyboard, so the renderer can
     * usually just listen for keypresses. This channel is for scanners in
     * serial mode, which the renderer cannot see at all.
     */
    onScan: (callback: (barcode: string) => void) => {
      const listener = (_: unknown, barcode: string) => callback(barcode);
      ipcRenderer.on("scanner:scan", listener);
      return () => ipcRenderer.removeListener("scanner:scan", listener);
    },
  },

  auth: {
    /**
     * The PIN goes to the main process, never to the renderer's own fetch. The
     * refresh token then lives outside the window, so a compromised renderer
     * cannot walk off with a terminal's long-lived credentials.
     */
    pinLogin: (
      pin: string,
    ): Promise<{ name: string; permissions: string[]; maxDiscountPercent: string }> =>
      ipcRenderer.invoke("auth:pin-login", pin),
    managerOverride: (
      pin: string,
      requiredPermission: string,
    ): Promise<{ managerName: string; grant: string }> =>
      ipcRenderer.invoke("auth:manager-override", pin, requiredPermission),
  },

  device: {
    /** Hardware fingerprint + registration state, shown on the settings screen. */
    info: (): Promise<{
      deviceId: string | null;
      branchId: string | null;
      apiUrl: string | null;
      hardwareId: string;
      version: string;
    }> => ipcRenderer.invoke("device:info"),
    /** Bind this installation to a device row using a one-time activation code. */
    activate: (activationCode: string, apiUrl: string): Promise<{ deviceId: string }> =>
      ipcRenderer.invoke("device:activate", activationCode, apiUrl),
    /**
     * Undo `activate` and wipe the local database. Rejects if anything in the
     * outbox has not synced yet — see the `device:unpair` IPC handler.
     */
    /** `force` discards unsynced outbox items — see the device:unpair handler. */
    unpair: (force = false): Promise<void> => ipcRenderer.invoke("device:unpair", force),
  },

  outbox: {
    /** Rejected pushes and applied-with-warning ones — see Settings. */
    attentionItems: (): Promise<
      Array<{
        localId: string;
        entity: string;
        kind: "rejected" | "warning";
        reason: string;
        occurredAt: string;
        attempts: number;
      }>
    > => ipcRenderer.invoke("outbox:attention-items"),
    retry: (localId: string): Promise<void> => ipcRenderer.invoke("outbox:retry", localId),
    discard: (localId: string): Promise<void> => ipcRenderer.invoke("outbox:discard", localId),
    acknowledgeWarning: (localId: string): Promise<void> =>
      ipcRenderer.invoke("outbox:acknowledge-warning", localId),
  },
} as const;

contextBridge.exposeInMainWorld("devsfleet", api);

export type DevsfleetBridge = typeof api;
