import type { AuthenticatedUser, SyncPushRequest } from "@devsfleet/shared-types";
import { describe, expect, it, vi } from "vitest";
import { RequestContext } from "../../common/context/request-context.js";
import type { TenantDatabase } from "../../database/tenant-database.service.js";
import type { CashRegisterService } from "../cash-register/cash-register.service.js";
import type { CustomersService } from "../customers/customers.service.js";
import type { QuotationsService } from "../quotations/quotations.service.js";
import { TabNotYetSyncedError } from "../restaurant/tab-settlement.js";
import type { TabsService } from "../restaurant/tabs.service.js";
import type { SalesService } from "../sales/sales.service.js";
import { SyncService } from "./sync.service.js";

const USER: AuthenticatedUser = {
  id: "u1",
  tenantId: "t1",
  branchId: "b1",
  roleId: "r1",
  roleName: "cashier",
  permissions: ["*"],
  abac: { maxDiscountPercent: "10", maxSaleAmount: "1000", canApproveRefund: true, canViewCost: false, allowedBranchIds: [] },
  isPlatformAdmin: false,
  planId: "pro",
  trialEndsAt: null,
};

const DEVICE = "6f1e8a52-0d5c-4a8e-9f0a-2b7c1d3e4f50";
const BRANCH = "1d593922-b510-43cf-8e57-09e5fe2275fb";
const OTHER_DEVICE = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";

function setup(sales: Partial<SalesService> = {}) {
  const tx = {
    query: {
      devices: { findFirst: vi.fn(async () => ({ id: DEVICE, branchId: BRANCH, isActive: true })) },
      sales: { findFirst: vi.fn(async () => undefined) },
      cashSessions: { findFirst: vi.fn(async () => undefined) },
      customers: { findFirst: vi.fn(async () => undefined) },
    },
    update: () => ({ set: () => ({ where: async () => undefined }) }),
  };
  const db = { run: async (fn: (t: unknown) => unknown) => fn(tx) } as unknown as TenantDatabase;
  const cash = { open: vi.fn(async () => ({ id: "srv-1", sessionNumber: "SHJ-CS-1", status: "open" })), close: vi.fn() };
  const tabs = {
    openTab: vi.fn(async (localId: string) => ({ localId, outcome: "applied", serverId: "tab-1" })),
    addItem: vi.fn(async (localId: string) => ({ localId, outcome: "applied", serverId: "item-1" })),
    changeTab: vi.fn(async (localId: string) => ({ localId, outcome: "applied" })),
    changeItem: vi.fn(async (localId: string) => ({ localId, outcome: "applied" })),
  };
  const service = new SyncService(
    db,
    sales as SalesService,
    cash as unknown as CashRegisterService,
    {} as CustomersService,
    {} as QuotationsService,
    tabs as unknown as TabsService,
  );
  const push = (request: SyncPushRequest, user: AuthenticatedUser = USER) =>
    RequestContext.run({ requestId: "t", startedAt: 0, user, tenantId: "t1" }, () => service.push(request));
  return { cash, tabs, push };
}

function one(entity: string, payload: Record<string, unknown>) {
  return {
    request: {
      deviceId: DEVICE,
      lastCheckpoint: null,
      items: [{ localId: "c99b57fe-7eea-4708-a015-686ae14502a4", entity, sequence: 1, occurredAt: "2026-12-11T14:43:36.819Z", payload }],
    } as SyncPushRequest,
  };
}

function drawerOpen(payload: Record<string, unknown>): SyncPushRequest {
  return {
    deviceId: DEVICE,
    lastCheckpoint: null,
    items: [
      {
        localId: "c99b57fe-7eea-4708-a015-686ae14502a4",
        entity: "cash_session",
        sequence: 1,
        occurredAt: "2026-12-11T14:43:36.819Z",
        payload,
      },
    ],
  } as SyncPushRequest;
}

describe("SyncService.push — cash_session", () => {
  it("opens the drawer against the terminal that pushed it, so the one-open-drawer rule is per till", async () => {
    const { cash, push } = setup();
    const res = await push(drawerOpen({ branchId: BRANCH, openingAmount: "100.00", openedAt: "2026-12-11T14:43:36.819Z" }));

    expect(res.results[0]?.outcome).toBe("applied");
    expect(cash.open).toHaveBeenCalledWith(expect.objectContaining({ deviceId: DEVICE, branchId: BRANCH }));
  });

  it("ignores a device id claimed in the payload", async () => {
    const { cash, push } = setup();
    await push(drawerOpen({ branchId: BRANCH, deviceId: OTHER_DEVICE, openingAmount: "100.00" }));

    expect(cash.open).toHaveBeenCalledWith(expect.objectContaining({ deviceId: DEVICE }));
  });
});

const TAB = "0b9f1c62-3a51-4d8e-a7c4-5e6f7a8b9c0d";
const VARIANT = "3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f";

describe("SyncService.push — open bills", () => {
  it("hands each bill entity to TabsService with the pushing terminal's branch", async () => {
    const s = setup();
    await s.push(one("dining_tab", { orderType: "dine_in", openedAt: "2026-12-11T14:43:36.819Z" }).request);
    await s.push(
      one("dining_tab_item", {
        tabLocalId: TAB,
        variantId: VARIANT,
        productName: "Burger",
        quantity: 1,
        unitPrice: "30.00",
        addedAt: "2026-12-11T14:43:36.819Z",
      }).request,
    );
    await s.push(one("dining_tab_change", { tabLocalId: TAB, change: { kind: "billed" }, occurredAt: "2026-12-11T14:43:36.819Z" }).request);
    await s.push(one("dining_tab_item_change", { itemLocalId: TAB, change: { kind: "sent" }, occurredAt: "2026-12-11T14:43:36.819Z" }).request);

    expect(s.tabs.openTab).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ orderType: "dine_in", tableId: null }), BRANCH);
    expect(s.tabs.addItem).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ tabLocalId: TAB, quantity: 1 }), BRANCH);
    expect(s.tabs.changeTab).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ change: { kind: "billed" } }), BRANCH);
    expect(s.tabs.changeItem).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ change: { kind: "sent" } }), BRANCH);
  });

  it("refuses a malformed change rather than retrying it forever", async () => {
    const s = setup();
    const res = await s.push(one("dining_tab_change", { tabLocalId: TAB, change: { kind: "teleport" }, occurredAt: "2026-12-11T14:43:36.819Z" }).request);
    expect(res.results[0]?.outcome).toBe("rejected");
    expect(s.tabs.changeTab).not.toHaveBeenCalled();
  });

  it("needs restaurant:order to touch a bill", async () => {
    const s = setup();
    const cashier = { ...USER, permissions: ["sale:create"] } as AuthenticatedUser;
    const res = await s.push(one("dining_tab", { orderType: "dine_in", openedAt: "2026-12-11T14:43:36.819Z" }).request, cashier);
    expect(res.results[0]).toMatchObject({ outcome: "rejected", code: "INSUFFICIENT_PERMISSIONS" });
  });

  const sale = { branchId: BRANCH, tabLocalId: TAB, lines: [{ variantId: VARIANT, quantity: 1, tabItemLocalId: TAB }] };

  it("reports a sale that paid for items already paid as applied, with the refund warning", async () => {
    const warning = { type: "already_settled" as const, message: "Paid twice: Burger was already paid for or voided. A refund is owed." };
    const s = setup({ create: vi.fn(async () => ({ id: "s1", saleNumber: "INV-1", dueAmount: "0", settlementWarning: warning })) });
    const res = await s.push(one("sale", sale).request);
    expect(res.results[0]).toMatchObject({ outcome: "applied_with_warning", serverId: "s1", warning, message: warning.message });
  });

  it("retries a sale whose bill hasn't reached the server, instead of refusing it", async () => {
    const s = setup({
      create: vi.fn(async () => {
        throw new TabNotYetSyncedError("The bill this sale pays has not reached the server yet.");
      }),
    });
    const res = await s.push(one("sale", sale).request);
    expect(res.results[0]?.outcome).toBe("deferred");
  });
});
