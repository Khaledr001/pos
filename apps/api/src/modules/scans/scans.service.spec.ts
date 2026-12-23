import { AppError, ERROR_CODES } from "@devsfleet/shared-utils";
import { Test } from "@nestjs/testing";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RequestContext } from "../../common/context/request-context.js";
import { TenantDatabase } from "../../database/tenant-database.service.js";
import { ProductsService } from "../products/products.service.js";
import { PurchasesService } from "../purchases/purchases.service.js";
import { SuppliersService } from "../suppliers/suppliers.service.js";
import { SalesService } from "../sales/sales.service.js";
import { StorageService } from "../storage/storage.service.js";
import { learnAliases, partyCandidates } from "./matcher.js";
import { ScansService } from "./scans.service.js";
import { VisionReader } from "./vision-reader.js";

vi.mock("./matcher.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./matcher.js")>()),
  learnAliases: vi.fn(async () => {}),
  partyCandidates: vi.fn(async () => ({ candidates: [], pick: null })),
}));

const TENANT = "11111111-1111-4111-8111-111111111111";
const SCAN = "22222222-1111-4111-8111-111111111111";
const BRANCH = "33333333-1111-4111-8111-111111111111";
const SUPPLIER = "44444444-1111-4111-8111-111111111111";
const V1 = "55555555-1111-4111-8111-111111111111";
const CTN = "77777777-1111-4111-8111-111111111111";
const V2 = "66666666-1111-4111-8111-111111111111";

/**
 * The commit path, which is where a bug costs stock or money. Loading and
 * rendering a scan are stubbed: what matters here is what reaches
 * PurchasesService / SalesService, and that a scan is recorded at most once.
 */
describe("ScansService.commit", () => {
  let service: ScansService;
  let lines: Record<string, unknown>[];
  let scan: Record<string, unknown>;
  let updates: Record<string, unknown>[];
  const purchases = { receive: vi.fn() };
  const sales = { create: vi.fn() };
  const suppliers = { create: vi.fn() };
  let permissions: string[] = [];

  /** A query builder that resolves to `rows` however it is chained. */
  const rowsOf = (rows: unknown[]) => {
    const b: Record<string, unknown> = {};
    for (const m of ["from", "where", "orderBy", "for", "limit", "leftJoin"]) b[m] = () => b;
    b.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(rows).then(res, rej);
    return b;
  };

  const tx = {
    select: vi.fn(() => rowsOf(lines)),
    update: vi.fn(() => ({
      set: (values: Record<string, unknown>) => {
        updates.push(values);
        return rowsOf([]);
      },
    })),
  };

  const withUser = <T>(fn: () => T): T =>
    RequestContext.run(
      {
        requestId: "test",
        startedAt: Date.now(),
        tenantId: TENANT,
        branchId: null,
        user: { id: "user-1", tenantId: TENANT, branchId: null, permissions, planId: "pro" } as never,
      },
      fn,
    );

  const line = (over: Record<string, unknown>) => ({
    id: `line-${Math.random()}`,
    position: 1,
    rawText: "PVC elbow 3/4",
    quantity: "50.0000",
    unitPrice: "2.2000",
    unitId: null,
    state: "matched",
    variantId: V1,
    ...over,
  });

  beforeEach(async () => {
    vi.clearAllMocks();
    updates = [];
    permissions = [];
    scan = {
      id: SCAN,
      tenantId: TENANT,
      kind: "purchase",
      status: "review",
      branchId: BRANCH,
      supplierId: SUPPLIER,
      customerId: null,
      invoiceNumber: "INV-42",
      invoiceDate: "2026-12-01",
      paid: true,
      taxTreatment: "added",
      pageKeys: [],
    };
    lines = [
      line({ position: 1 }),
      line({ position: 2, rawText: "Ball valve", variantId: V2, quantity: "2.0000", unitPrice: "15.0000", unitId: CTN }),
      line({ position: 3, rawText: "Delivery", variantId: null, state: "skip", quantity: null, unitPrice: null }),
    ];
    purchases.receive.mockResolvedValue({ id: "grn-1", grnNumber: "GRN-1" });
    sales.create.mockResolvedValue({ id: "sale-1", saleNumber: "S-1" });

    const moduleRef = await Test.createTestingModule({
      providers: [
        ScansService,
        { provide: TenantDatabase, useValue: { run: (fn: (t: unknown) => unknown) => fn(tx) } },
        { provide: StorageService, useValue: {} },
        { provide: VisionReader, useValue: { isAvailable: () => true } },
        { provide: PurchasesService, useValue: purchases },
        { provide: SalesService, useValue: sales },
        { provide: ProductsService, useValue: {} },
        { provide: SuppliersService, useValue: suppliers },
      ],
    }).compile();
    service = moduleRef.get(ScansService);
    vi.spyOn(service as never, "load").mockImplementation((async () => ({ ...scan })) as never);
    vi.spyOn(service as never, "taxContext").mockResolvedValue({ mode: "exclusive", decimals: 2, rateOf: () => "5" } as never);
    vi.spyOn(service as never, "view").mockImplementation((async () => ({ id: SCAN })) as never);
  });

  it("receives the confirmed lines, skipping skipped ones, with the supplier's invoice details", async () => {
    await withUser(() => service.commit("purchase", SCAN));

    expect(purchases.receive).toHaveBeenCalledOnce();
    const dto = purchases.receive.mock.calls[0]![0];
    expect(dto).toMatchObject({
      branchId: BRANCH,
      supplierId: SUPPLIER,
      supplierInvoiceNumber: "INV-42",
      supplierInvoiceDate: "2026-12-01",
    });
    expect(dto.lines).toEqual([
      expect.objectContaining({ variantId: V1, quantity: 50, unitPrice: "2.2000" }),
      expect.objectContaining({ variantId: V2, quantity: 2, unitId: CTN, unitPrice: "15.0000" }),
    ]);
  });

  it("claims the scan before writing the receipt, then records which receipt it became", async () => {
    await withUser(() => service.commit("purchase", SCAN));
    expect(updates[0]).toMatchObject({ status: "committed", committedBy: "user-1" });
    expect(updates[1]).toEqual({ resultType: "receipt", resultId: "grn-1" });
  });

  it("learns what each confirmed line meant, for this supplier", async () => {
    await withUser(() => service.commit("purchase", SCAN));
    expect(learnAliases).toHaveBeenCalledWith(tx, TENANT, { type: "supplier", id: SUPPLIER }, [
      { text: "PVC elbow 3/4", variantId: V1, unitId: null },
      { text: "Ball valve", variantId: V2, unitId: CTN },
    ]);
  });

  it("still succeeds, linked to its receipt, when the wording can't be remembered", async () => {
    vi.mocked(learnAliases).mockRejectedValueOnce(new Error("deadlock"));
    await expect(withUser(() => service.commit("purchase", SCAN))).resolves.toEqual({ id: SCAN });
    expect(updates.at(-1)).toEqual({ resultType: "receipt", resultId: "grn-1" });
  });

  it("does not send the photos out again once scanning is switched off", async () => {
    scan.status = "failed";
    vi.spyOn(service as never, "availability").mockResolvedValue({
      view: { reason: "Scan invoice is switched off." },
      refusal: ERROR_CODES.SCAN_DISABLED,
    } as never);
    const start = vi.spyOn(service as never, "startReading").mockImplementation((() => {}) as never);
    await expect(withUser(() => service.retry("purchase", SCAN))).rejects.toMatchObject({ code: ERROR_CODES.SCAN_DISABLED });
    expect(start).not.toHaveBeenCalled();
    expect(updates).toEqual([]);
  });

  it("refuses a second commit", async () => {
    scan.status = "committed";
    await expect(withUser(() => service.commit("purchase", SCAN))).rejects.toMatchObject({
      code: ERROR_CODES.SCAN_ALREADY_COMMITTED,
    });
    expect(purchases.receive).not.toHaveBeenCalled();
  });

  it.each(["unmatched", "suggested"])("refuses while a line is %s, and names it", async (state) => {
    lines[1]!.state = state;
    await expect(withUser(() => service.commit("purchase", SCAN))).rejects.toMatchObject({
      code: ERROR_CODES.SCAN_LINES_UNRESOLVED,
      details: { lineIds: [lines[1]!.id] },
    });
    expect(updates).toEqual([]);
    expect(purchases.receive).not.toHaveBeenCalled();
  });

  it("refuses a line with no price rather than receiving it at zero", async () => {
    lines[0]!.unitPrice = null;
    await expect(withUser(() => service.commit("purchase", SCAN))).rejects.toMatchObject({ code: ERROR_CODES.VALIDATION_FAILED });
    expect(purchases.receive).not.toHaveBeenCalled();
  });

  it("takes the VAT out of prices that include it, so it isn't charged twice", async () => {
    scan.taxTreatment = "included";
    await withUser(() => service.commit("purchase", SCAN));
    expect(purchases.receive.mock.calls[0]![0].lines.map((l: { unitPrice: string }) => l.unitPrice)).toEqual(["2.0952", "14.2857"]);
  });

  it("refuses until someone says whether the prices include VAT", async () => {
    scan.taxTreatment = null;
    await expect(withUser(() => service.commit("purchase", SCAN))).rejects.toMatchObject({ code: ERROR_CODES.VALIDATION_FAILED });
    expect(updates).toEqual([]);
  });

  it("doesn't ask when there is no VAT to charge", async () => {
    scan.taxTreatment = null;
    vi.spyOn(service as never, "taxContext").mockResolvedValue({ mode: "exclusive", decimals: 2, rateOf: () => "0" } as never);
    await withUser(() => service.commit("purchase", SCAN));
    expect(purchases.receive).toHaveBeenCalledOnce();
  });

  it("refuses a purchase with no supplier", async () => {
    scan.supplierId = null;
    await expect(withUser(() => service.commit("purchase", SCAN))).rejects.toMatchObject({ code: ERROR_CODES.VALIDATION_FAILED });
  });

  describe("a supplier who isn't in the list yet", () => {
    beforeEach(() => {
      permissions = ["supplier:write"];
      suppliers.create.mockResolvedValue({ id: SUPPLIER });
      Object.assign(scan, {
        supplierId: null,
        partyName: "SAFFRON TIME TRADING LLC",
        partyDetails: { trn: "104207492000003", phone: "+971 50 354 5882", email: "not an email", address: "Sharjah" },
      });
    });

    it("is added with the paper's details, and the stock received from them", async () => {
      await withUser(() => service.commit("purchase", SCAN));
      expect(suppliers.create).toHaveBeenCalledExactlyOnceWith({
        name: "SAFFRON TIME TRADING LLC",
        trn: "104207492000003",
        phone: "+971 50 354 5882",
        address: "Sharjah",
        paymentTermDays: 0,
      });
      expect(purchases.receive.mock.calls[0]![0].supplierId).toBe(SUPPLIER);
      expect(updates).toContainEqual({ supplierId: SUPPLIER });
    });

    it("is still added when the tax number was misread", async () => {
      suppliers.create.mockRejectedValueOnce(new AppError(ERROR_CODES.VALIDATION_FAILED, "bad TRN"));
      await withUser(() => service.commit("purchase", SCAN));
      expect(suppliers.create.mock.calls[1]![0]).not.toHaveProperty("trn");
      expect(suppliers.create.mock.calls[1]![0].notes).toContain("104207492000003");
    });

    it("is not added twice when someone else just added them", async () => {
      vi.mocked(partyCandidates).mockResolvedValueOnce({ candidates: [], pick: SUPPLIER });
      await withUser(() => service.commit("purchase", SCAN));
      expect(suppliers.create).not.toHaveBeenCalled();
    });

    it("needs the permission to add suppliers", async () => {
      permissions = [];
      await expect(withUser(() => service.commit("purchase", SCAN))).rejects.toMatchObject({ code: ERROR_CODES.INSUFFICIENT_PERMISSIONS });
      expect(updates).toEqual([]);
    });
  });

  it("tells the receipt when the invoice charges no VAT, and leaves the prices alone", async () => {
    scan.taxTreatment = "none";
    await withUser(() => service.commit("purchase", SCAN));
    expect(purchases.receive).toHaveBeenCalledWith(expect.objectContaining({ lines: expect.arrayContaining([expect.objectContaining({ unitPrice: "2.2000" })]) }), { untaxed: true });
  });

  it("refuses when every line is skipped", async () => {
    for (const l of lines) l.state = "skip";
    await expect(withUser(() => service.commit("purchase", SCAN))).rejects.toMatchObject({ code: ERROR_CODES.VALIDATION_FAILED });
  });

  it("releases the claim when the receipt is refused, so it can be fixed and tried again", async () => {
    purchases.receive.mockRejectedValue(Object.assign(new Error("Supplier inactive"), { code: ERROR_CODES.VALIDATION_FAILED }));
    await expect(withUser(() => service.commit("purchase", SCAN))).rejects.toThrow("Supplier inactive");
    expect(updates.at(-1)).toEqual({ status: "review", committedBy: null, committedAt: null });
    expect(learnAliases).not.toHaveBeenCalled();
  });

  describe("sale", () => {
    beforeEach(() => {
      scan.kind = "sale";
      scan.supplierId = null;
    });

    it("records a dated, idempotent manual sale paid in cash", async () => {
      await withUser(() => service.commit("sale", SCAN));
      const dto = sales.create.mock.calls[0]![0];
      expect(dto).toMatchObject({
        branchId: BRANCH,
        source: "manual",
        localId: SCAN,
        occurredAt: "2026-12-01T08:00:00.000Z",
        customerId: null,
      });
      expect(dto.payments).toHaveLength(1);
      expect(dto.payments[0].method).toBe("cash");
      expect(Number(dto.payments[0].amount)).toBeGreaterThan(50 * 2.2 + 2 * 15);
      expect(updates[1]).toEqual({ resultType: "sale", resultId: "sale-1" });
    });

    it("takes no payment for a sale on account", async () => {
      scan.paid = false;
      scan.customerId = SUPPLIER;
      await withUser(() => service.commit("sale", SCAN));
      expect(sales.create.mock.calls[0]![0].payments).toEqual([]);
    });

    it("refuses an unpaid sale with no customer to owe it", async () => {
      scan.paid = false;
      await expect(withUser(() => service.commit("sale", SCAN))).rejects.toMatchObject({ code: ERROR_CODES.VALIDATION_FAILED });
      expect(sales.create).not.toHaveBeenCalled();
    });
  });
});
