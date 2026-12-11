import type { PrintFormat, SyncStatusSnapshot } from "@devsfleet/shared-types";
import type {
  PosCashier,
  PosHeldCart,
  KitchenStatus,
  PosCashSession,
  PosCustomer,
  PosModifierGroup,
  PosProduct,
  PosTerminalConfig,
  PosPurchaseOrder,
  PosPurchaseOrderDetails,
  PosTransfer,
  PosQuotationDraft,
  PosQuotationReceipt,
  PosReturnDraft,
  PosReturnReceipt,
  PosSaleDraft,
  PosSaleReceipt,
  PosVariantUnit,
} from "./pos-data.js";

/**
 * The privileged surface the preload script exposes on `window`.
 *
 * Typed here, in the renderer's own terms, rather than by importing
 * electron/preload.ts — that file lives in the main process's bundle and
 * importing it would pull Electron types into the browser build.
 *
 * `window.devsfleet` is UNDEFINED when the renderer runs in a plain browser
 * tab (`pnpm --filter @devsfleet/pos dev` without Electron). Nothing may assume
 * it exists; go through `posData` in ./pos-data.ts, which picks the right
 * adapter.
 */
export interface DevsfleetBridge {
  auth: {
    /**
     * The PIN crosses into the main process and no further. The refresh token
     * it earns is stored there, outside the window, so a compromised renderer
     * cannot walk off with a terminal's long-lived credentials.
     */
    pinLogin(pin: string): Promise<PosCashier>;
    /** A supervisor's PIN, checked against a specific permission. Returns their name. */
    managerOverride(
      pin: string,
      requiredPermission: string,
    ): Promise<{ managerName: string; grant: string }>;
  };
  catalog: {
    search(query: string, limit?: number): Promise<PosProduct[]>;
    byBarcode(barcode: string): Promise<PosProduct | null>;
    unitsForVariant(variantId: string): Promise<PosVariantUnit[]>;
    modifierGroups(productId: string): Promise<PosModifierGroup[]>;
  };
  terminal: {
    config(): Promise<PosTerminalConfig>;
    orderPrefix(): Promise<string>;
    setOrderPrefix(prefix: string): Promise<string>;
  };
  customers: {
    search(query: string): Promise<PosCustomer[]>;
    /** Offline-capable: written locally under a terminal-minted id, then pushed. */
    createCustomer(input: {
      name: string;
      phone?: string;
      company?: string;
      trn?: string;
      email?: string;
      creditLimit?: string;
    }): Promise<PosCustomer>;
    /** Settle an old credit invoice. Folded into the drawer when cash and a session are given. */
    payment(input: {
      customerId: string;
      cashSessionId: string | null;
      amount: string;
      method: string;
      reference: string | null;
      notes: string | null;
      occurredAt: string;
    }): Promise<unknown>;
  };
  /**
   * Online-only by nature: stock at another branch, and stock a supplier has
   * not delivered yet, are both things this terminal cannot know offline.
   * Routed through the main process so the call is authenticated — see
   * electron/ipc/index.ts.
   *
   * Typed as the API's raw envelope because that is what the main process
   * passes back untouched; callers read `.data`.
   */
  transfers: {
    list(): Promise<{ data: PosTransfer[] }>;
    request(input: {
      fromBranchId: string;
      items: Array<{ variantId: string; quantity: number }>;
      notes?: string;
    }): Promise<unknown>;
    receive(id: string): Promise<unknown>;
    branches(): Promise<{ data: Array<{ id: string; name: string }> }>;
  };

  purchases: {
    /** `[sent, partial]` — each the API's own `{items, total}` envelope. */
    expected(): Promise<Array<{ data: { items: PosPurchaseOrder[]; total: number } }>>;
    detail(id: string): Promise<{ data: PosPurchaseOrderDetails }>;
    receive(input: unknown): Promise<unknown>;
  };

  cash: {
    current(): Promise<PosCashSession | null>;
    open(openingAmount: string): Promise<PosCashSession>;
    close(countedAmount: string, notes?: string): Promise<void>;
    movement(
      type: "cash_in" | "cash_out",
      amount: string,
      reason: string,
    ): Promise<void>;
  };
  carts: {
    /** Parked carts live on the terminal — parking one must work offline. */
    hold(cart: {
      label: string | null;
      lineCount: number;
      total: string;
      customerName: string | null;
      cartData: unknown;
    }): Promise<PosHeldCart>;
    list(): Promise<PosHeldCart[]>;
    restore(id: string): Promise<unknown>;
    discard(id: string): Promise<void>;
  };
  sales: {
    commit(draft: PosSaleDraft): Promise<PosSaleReceipt>;
    recent(limit?: number): Promise<PosSaleReceipt[]>;
    find(reference: string): Promise<PosSaleReceipt | null>;
    commitReturn(draft: PosReturnDraft): Promise<PosReturnReceipt>;
    /**
     * Void a synced sale. Online only — rejects when the terminal is offline
     * or the sale has never reached the server.
     */
    voidSale(localId: string, reason: string): Promise<void>;
  };
  quotations: {
    save(draft: PosQuotationDraft): Promise<PosQuotationReceipt>;
    list(): Promise<PosQuotationReceipt[]>;
  };
  sync: {
    now(): Promise<SyncStatusSnapshot>;
    status(): Promise<SyncStatusSnapshot>;
    onStatusChange(callback: (status: SyncStatusSnapshot) => void): () => void;
  };
  printer: {
    printReceipt(saleId: string, format?: PrintFormat, duplicate?: boolean): Promise<void>;
    printTest(format: PrintFormat): Promise<void>;
    probe(): Promise<{ format: PrintFormat; devicePath: string; reachable: boolean }>;
    list(): Promise<Array<{ name: string; isDefault: boolean }>>;
    getConfig(): Promise<{ devicePath: string; format: PrintFormat }>;
    setConfig(config: { devicePath: string; format: PrintFormat }): Promise<void>;
  };
  kitchen: {
    status(): Promise<KitchenStatus>;
    retry(): Promise<void>;
    /** Moves a station's waiting tickets to another; returns how many moved. */
    reroute(fromCode: string, toCode: string): Promise<number>;
    /** Queues a REPRINT of a sale's kitchen tickets; returns how many. */
    reprint(saleLocalId: string): Promise<number>;
    test(code: string): Promise<void>;
  };
  /** Restaurant open bills; typed by the wrappers in ./tabs.ts. */
  tabs: {
    floor(): Promise<unknown>;
    get(localId: string): Promise<unknown>;
    open(input: unknown): Promise<unknown>;
    addItems(tabLocalId: string, items: unknown[], userId: string | null): Promise<unknown>;
    send(tabLocalId: string): Promise<{ sent: number; tickets: number }>;
    change(tabLocalId: string, change: unknown): Promise<unknown>;
    changeItem(itemLocalId: string, change: unknown): Promise<{ tickets: number }>;
    printBill(bill: unknown): Promise<void>;
  };
  cashDrawer: {
    open(reason: string): Promise<void>;
  };
  scanner: {
    onScan(callback: (barcode: string) => void): () => void;
  };
  device: {
    info(): Promise<{
      deviceId: string | null;
      branchId: string | null;
      apiUrl: string | null;
      hardwareId: string;
      version: string;
    }>;
    activate(activationCode: string, apiUrl: string): Promise<{ deviceId: string }>;
    /**
     * Undo `activate` and wipe the local database. Rejects if anything in the
     * outbox has not synced yet.
     */
    unpair(force?: boolean): Promise<void>;
  };

  outbox: {
    attentionItems(): Promise<
      Array<{
        localId: string;
        entity: string;
        kind: "rejected" | "warning";
        reason: string;
        occurredAt: string;
        attempts: number;
      }>
    >;
    retry(localId: string): Promise<void>;
    discard(localId: string): Promise<void>;
    acknowledgeWarning(localId: string): Promise<void>;
  };
}

declare global {
  interface Window {
    devsfleet: DevsfleetBridge;
  }
}
