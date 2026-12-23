import { createHash, randomUUID } from "node:crypto";
import { and, count, desc, eq, inArray, isNull, schema, sql, type Transaction } from "@devsfleet/db";
import {
  UNLIMITED,
  hasPermission,
  resolvePlan,
  resolveTenantSettings,
  type AuthenticatedUser,
  type ScanCandidate,
  type ScanKind,
  type ScanLineFlag,
  type ScanLineState,
  type ScanLineView,
  type ScanTaxTreatment,
  type ScanListItem,
  type ScanUsageView,
  type ScanView,
} from "@devsfleet/shared-types";
import { AppError, ERROR_CODES, Money, lineTaxFor } from "@devsfleet/shared-utils";
import { Injectable, Logger, type OnApplicationBootstrap } from "@nestjs/common";
import { assertBranchInScope, branchScope, requireBranchId } from "../../common/context/branch-scope.js";
import { RequestContext } from "../../common/context/request-context.js";
import { TenantDatabase } from "../../database/tenant-database.service.js";
import { monthWindow } from "../assistant/allowance.js";
import { ProductsService } from "../products/products.service.js";
import { CreateProductSchema } from "../products/dto.js";
import { ReceiveGoodsSchema } from "../purchases/dto.js";
import { PurchasesService } from "../purchases/purchases.service.js";
import { CreateSupplierSchema } from "../suppliers/dto.js";
import { SuppliersService } from "../suppliers/suppliers.service.js";
import { CreateSaleSchema } from "../sales/dto.js";
import { SalesService } from "../sales/sales.service.js";
import { StorageService } from "../storage/storage.service.js";
import type {
  AddLineDto,
  CreateLineProductDto,
  CreateScanDto,
  ListScansDto,
  LineSearchDto,
  UpdateLineDto,
  UpdateScanDto,
} from "./dto.js";
import {
  describeVariants,
  learnAliases,
  matchLines,
  nameCandidates,
  partyCandidates,
  resolveUnit,
  unitOptions,
  type LineToMatch,
  type Party,
} from "./matcher.js";
import { detectTreatment, recordedTotal, restateLines, type TaxContext } from "./tax.js";
import { VisionReader, type ReadLine } from "./vision-reader.js";

export const SCAN_LIMITS = {
  /** Pages (photos) of one invoice. */
  pages: 5,
  /** Per photo, after the browser has shrunk it. A 2000px JPEG is ~1 MB. */
  bytesPerPage: 8 * 1024 * 1024,
  /** Scans one person may start in an hour. */
  perHourPerUser: 20,
} as const;

const PAGE_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

export interface UploadedPage {
  buffer: Buffer;
  mimetype: string;
  size: number;
}

type ScanRow = typeof schema.documentScans.$inferSelect;
type LineRow = typeof schema.documentScanLines.$inferSelect;

/**
 * SCAN INVOICE
 *
 * Photo → read (vision model, transcription only) → matched → confirmed by a
 * person → a goods receipt or a sale, written by PurchasesService.receive and
 * SalesService.create. Nothing here moves stock or money itself.
 */
@Injectable()
export class ScansService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ScansService.name);
  /** Start times of each person's scans in the last hour. One API instance, so memory is enough. */
  private readonly recent = new Map<string, number[]>();

  constructor(
    private readonly db: TenantDatabase,
    private readonly storage: StorageService,
    private readonly reader: VisionReader,
    private readonly purchases: PurchasesService,
    private readonly sales: SalesService,
    private readonly products: ProductsService,
    private readonly suppliers: SuppliersService,
  ) {}

  /** A scan being read when the API stopped will never finish. Mark it failed so it can be retried or typed in. */
  async onApplicationBootstrap(): Promise<void> {
    try {
      const stuck = await this.db.runAsPlatformAdmin((tx) =>
        tx.selectDistinct({ tenantId: schema.documentScans.tenantId }).from(schema.documentScans).where(eq(schema.documentScans.status, "reading")),
      );
      for (const { tenantId } of stuck) {
        await this.db.runAs(tenantId, (tx) =>
          tx
            .update(schema.documentScans)
            .set({ status: "failed", error: "The server restarted while this invoice was being read. Try again, or type the lines in." })
            .where(eq(schema.documentScans.status, "reading")),
        );
      }
    } catch (error) {
      this.logger.error({ err: error }, "Could not clear interrupted invoice scans");
    }
  }

  // ---------------------------------------------------------------------------
  // Allowance
  // ---------------------------------------------------------------------------

  async usage(): Promise<ScanUsageView> {
    const user = RequestContext.requireUser();
    return this.db.run(async (tx) => (await this.availability(tx, user)).view);
  }

  private async availability(
    tx: Transaction,
    user: AuthenticatedUser,
  ): Promise<{ view: ScanUsageView; refusal: typeof ERROR_CODES.SCAN_DISABLED | typeof ERROR_CODES.SCAN_LIMIT_REACHED | null }> {
    const plan = resolvePlan(user.planId);
    const tenant = await tx.query.tenants.findFirst();
    const settings = resolveTenantSettings(tenant?.settings);
    const { start, renewsOn } = monthWindow(new Date(), settings.locale.timezone);
    const limit = plan.invoiceScansPerMonth;

    if (!plan.features.invoiceScan || limit === 0) {
      return {
        view: { available: false, reason: `Your ${plan.name} plan doesn't include Scan invoice.`, remaining: 0, renewsOn },
        refusal: ERROR_CODES.SCAN_DISABLED,
      };
    }
    if (!settings.invoiceScan.enabled) {
      return {
        view: {
          available: false,
          reason: "Scan invoice is switched off. An owner can turn it on in Settings; invoice photos are then read by DeepSeek.",
          remaining: 0,
          renewsOn,
        },
        refusal: ERROR_CODES.SCAN_DISABLED,
      };
    }
    if (limit === UNLIMITED) return { view: { available: true, reason: null, remaining: null, renewsOn }, refusal: null };

    const [row] = await tx
      .select({ used: count() })
      .from(schema.documentScans)
      .where(sql`${schema.documentScans.createdAt} >= ${start.toISOString()}`);
    const remaining = Math.max(0, limit - Number(row?.used ?? 0));
    return {
      view: {
        available: remaining > 0,
        reason: remaining > 0 ? null : `This month's ${limit} scans are used up. More on ${renewsOn}.`,
        remaining,
        renewsOn,
      },
      refusal: remaining > 0 ? null : ERROR_CODES.SCAN_LIMIT_REACHED,
    };
  }

  // ---------------------------------------------------------------------------
  // Upload and read
  // ---------------------------------------------------------------------------

  async create(kind: ScanKind, dto: CreateScanDto, pages: UploadedPage[]): Promise<{ id: string }> {
    const user = RequestContext.requireUser();
    const tenantId = RequestContext.requireTenantId();
    const branchId = requireBranchId(dto.branchId);

    if (pages.length === 0) throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Add a photo of the invoice.");
    if (pages.length > SCAN_LIMITS.pages) {
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, `An invoice can have up to ${SCAN_LIMITS.pages} photos.`);
    }
    for (const page of pages) {
      if (!PAGE_TYPES[page.mimetype]) throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Photos must be JPEG, PNG or WebP.");
      if (page.size > SCAN_LIMITS.bytesPerPage) throw new AppError(ERROR_CODES.VALIDATION_FAILED, "A photo is too large (over 8 MB).");
    }
    this.takeRateSlot(user.id);

    const hash = createHash("sha256");
    for (const page of pages) hash.update(page.buffer);
    const contentHash = hash.digest("hex");

    const existing = await this.db.run(async (tx) => {
      const { view, refusal } = await this.availability(tx, user);
      if (refusal) throw new AppError(refusal, view.reason ?? "Scan invoice isn't available.");
      // The same photo sent twice (a double tap, a retry) opens the scan already made from it.
      return tx.query.documentScans.findFirst({
        where: (t, { and: a, eq: e, inArray: i, isNull: n }) =>
          a(e(t.contentHash, contentHash), e(t.kind, kind), i(t.status, ["reading", "review"]), n(t.deletedAt)),
        columns: { id: true },
      });
    });
    if (existing) return existing;

    const pageKeys: string[] = [];
    for (const page of pages) {
      const key = `scans/${tenantId}/${randomUUID()}.${PAGE_TYPES[page.mimetype]}`;
      await this.storage.putPrivate(key, page.buffer, page.mimetype);
      pageKeys.push(key);
    }

    const readable = this.reader.isAvailable();
    const [scan] = await this.db.run((tx) =>
      tx
        .insert(schema.documentScans)
        .values({
          tenantId,
          branchId,
          kind,
          status: readable ? "reading" : "failed",
          error: readable ? null : "Photos can't be read automatically on this server yet. Type the lines in below.",
          pageKeys,
          contentHash,
          createdBy: user.id,
        })
        .returning({ id: schema.documentScans.id }),
    );
    if (readable) this.startReading(scan!.id, user);
    return { id: scan!.id };
  }

  /** Reading takes 5–30 s, so it runs after the upload returns, as the person who uploaded. */
  private startReading(scanId: string, user: AuthenticatedUser): void {
    const store = {
      requestId: `scan:${scanId}`,
      user,
      tenantId: user.tenantId ?? undefined,
      branchId: user.branchId,
      startedAt: Date.now(),
    };
    void RequestContext.run(store, () =>
      this.read(scanId).catch((error: unknown) => this.logger.error({ err: error, scanId }, "Invoice scan crashed")),
    );
  }

  private async read(scanId: string): Promise<void> {
    const scan = await this.db.run((tx) => tx.query.documentScans.findFirst({ where: (t, { eq: e }) => e(t.id, scanId) }));
    if (!scan) return;

    let result;
    try {
      const pages = await Promise.all(
        scan.pageKeys.map(async (key) => ({ data: await this.storage.getPrivate(key), contentType: contentTypeOf(key) })),
      );
      result = await this.reader.read(scan.kind, pages);
    } catch (error) {
      this.logger.warn({ err: error, scanId }, "Invoice could not be read");
      const message =
        error instanceof AppError && error.code === ERROR_CODES.SCAN_READER_UNAVAILABLE
          ? error.message
          : "The invoice couldn't be read just now. Try again, or type the lines in.";
      await this.db.run((tx) =>
        tx
          .update(schema.documentScans)
          .set({ status: "failed", error: message })
          .where(and(eq(schema.documentScans.id, scanId), eq(schema.documentScans.status, "reading"))),
      );
      return;
    }

    const { invoice } = result;
    await this.db.run(async (tx) => {
      const party = await partyCandidates(tx, scan.kind, invoice.partyName, invoice.party.trn);
      const partyRef: Party = { type: scan.kind === "purchase" ? "supplier" : "customer", id: party.pick };
      const matches = await matchLines(tx, invoice.lines.map(toMatch), partyRef);
      const priced = invoice.lines.map((l, i) => ({ variantId: matches[i]!.variantId, quantity: l.quantity, unitPrice: l.unitPrice }));
      const tax = await this.taxContext(tx, scan.kind, priced.flatMap((l) => (l.variantId ? [l.variantId] : [])));

      const [updated] = await tx
        .update(schema.documentScans)
        .set({
          status: "review",
          extracted: result.raw,
          partyName: invoice.partyName,
          partyDetails: invoice.party,
          taxTreatment: detectTreatment(scan.kind, priced, invoice, tax),
          ...(scan.kind === "purchase" ? { supplierId: party.pick } : { customerId: party.pick }),
          invoiceNumber: invoice.invoiceNumber,
          invoiceDate: invoice.invoiceDate,
          writtenTotal: invoice.writtenTotal,
          model: result.model,
          costUsd: result.costUsd,
          error: invoice.lines.length ? null : "No item rows were found on this invoice. Type the lines in, or try a clearer photo.",
        })
        // Discarded while it was being read: leave it discarded.
        .where(and(eq(schema.documentScans.id, scanId), eq(schema.documentScans.status, "reading")))
        .returning({ id: schema.documentScans.id });
      if (!updated) return;

      if (invoice.lines.length) {
        await tx.insert(schema.documentScanLines).values(
          invoice.lines.map((line, i) => {
            const match = matches[i]!;
            const flags = new Set<ScanLineFlag>(match.flags);
            if (line.unclear) flags.add("unclear");
            if (totalMismatch(line.quantity, line.unitPrice, line.lineTotal)) flags.add("total_mismatch");
            return {
              tenantId: scan.tenantId,
              scanId,
              position: i + 1,
              rawText: line.text,
              quantity: line.quantity,
              unitText: line.unit,
              unitPrice: line.unitPrice,
              lineTotal: line.lineTotal,
              code: line.code,
              state: match.state,
              flags: [...flags],
              candidates: match.candidates,
              variantId: match.variantId,
              unitId: match.unitId,
            };
          }),
        );
      }
    });
  }

  async retry(kind: ScanKind, id: string): Promise<ScanView> {
    const user = RequestContext.requireUser();
    await this.db.run(async (tx) => {
      const scan = await this.load(tx, kind, id, true);
      // Switched off since the upload means the photos may no longer be sent
      // out. A used-up month is fine: this scan was already counted.
      const { view, refusal } = await this.availability(tx, user);
      if (refusal === ERROR_CODES.SCAN_DISABLED) throw new AppError(refusal, view.reason ?? "Scan invoice isn't available.");
      if (scan.status !== "failed") throw new AppError(ERROR_CODES.CONFLICT, "Only an invoice that couldn't be read can be read again.");
      const [lines] = await tx.select({ n: count() }).from(schema.documentScanLines).where(eq(schema.documentScanLines.scanId, id));
      if (Number(lines?.n ?? 0) > 0) throw new AppError(ERROR_CODES.CONFLICT, "Lines have already been typed in for this invoice.");
      if (!this.reader.isAvailable()) {
        throw new AppError(ERROR_CODES.SCAN_READER_UNAVAILABLE, "Photos can't be read automatically on this server yet.");
      }
      // Every reading costs a model call, so a retry uses the same hourly slots as an upload.
      this.takeRateSlot(user.id);
      await tx.update(schema.documentScans).set({ status: "reading", error: null }).where(eq(schema.documentScans.id, id));
    });
    this.startReading(id, user);
    return this.get(kind, id);
  }

  // ---------------------------------------------------------------------------
  // Viewing
  // ---------------------------------------------------------------------------

  async list(kind: ScanKind, query: ListScansDto): Promise<{ items: ScanListItem[]; total: number }> {
    const scope = branchScope();
    return this.db.run(async (tx) => {
      const where = and(
        eq(schema.documentScans.kind, kind),
        isNull(schema.documentScans.deletedAt),
        query.status ? eq(schema.documentScans.status, query.status) : sql`${schema.documentScans.status} <> 'discarded'`,
        scope ? inArray(schema.documentScans.branchId, scope) : undefined,
      );
      const [total] = await tx.select({ n: count() }).from(schema.documentScans).where(where);
      const rows = await tx
        .select({
          scan: schema.documentScans,
          createdByName: schema.users.name,
          lineCount: sql<number>`(SELECT count(*)::int FROM document_scan_lines l WHERE l.scan_id = document_scans.id)`,
        })
        .from(schema.documentScans)
        .leftJoin(schema.users, eq(schema.users.id, schema.documentScans.createdBy))
        .where(where)
        .orderBy(desc(schema.documentScans.createdAt))
        .limit(query.limit)
        .offset((query.page - 1) * query.limit);

      const results = await this.resultRefs(tx, rows.map((r) => r.scan));
      return {
        total: Number(total?.n ?? 0),
        items: rows.map(({ scan, createdByName, lineCount }) => ({
          id: scan.id,
          kind: scan.kind,
          status: scan.status,
          partyName: scan.partyName,
          invoiceNumber: scan.invoiceNumber,
          invoiceDate: scan.invoiceDate,
          lineCount: Number(lineCount),
          createdByName,
          createdAt: scan.createdAt.toISOString(),
          result: results.get(scan.id) ?? null,
        })),
      };
    });
  }

  async get(kind: ScanKind, id: string): Promise<ScanView> {
    return this.db.run(async (tx) => this.view(tx, await this.load(tx, kind, id)));
  }

  /** One page of the invoice, for the review screen. Never a public URL: invoices name customers and prices. */
  async page(kind: ScanKind, id: string, n: number): Promise<{ data: Buffer; contentType: string }> {
    const scan = await this.db.run((tx) => this.load(tx, kind, id));
    const key = scan.pageKeys[n - 1];
    if (!key) throw new AppError(ERROR_CODES.NOT_FOUND, "That page doesn't exist");
    return { data: await this.storage.getPrivate(key), contentType: contentTypeOf(key) };
  }

  private async load(tx: Transaction, kind: ScanKind, id: string, lock = false): Promise<ScanRow> {
    const query = tx
      .select()
      .from(schema.documentScans)
      .where(and(eq(schema.documentScans.id, id), eq(schema.documentScans.kind, kind), isNull(schema.documentScans.deletedAt)));
    const [scan] = lock ? await query.for("update") : await query;
    // Another kind is "not found", not "forbidden": a sale scanner learns nothing about purchase scans.
    if (!scan) throw new AppError(ERROR_CODES.NOT_FOUND, "Scan not found");
    assertBranchInScope(scan.branchId);
    return scan;
  }

  private async view(tx: Transaction, scan: ScanRow): Promise<ScanView> {
    const lines = await tx
      .select()
      .from(schema.documentScanLines)
      .where(eq(schema.documentScanLines.scanId, scan.id))
      .orderBy(schema.documentScanLines.position);

    const chosenIds = [...new Set(lines.flatMap((l) => (l.variantId ? [l.variantId] : [])))];
    const described = await describeVariants(tx, chosenIds);
    const units = await unitOptions(tx, chosenIds);

    const supplier = scan.supplierId ? await tx.query.suppliers.findFirst({ where: (t, { eq: e }) => e(t.id, scan.supplierId!), columns: { name: true } }) : null;
    const customer = scan.customerId ? await tx.query.customers.findFirst({ where: (t, { eq: e }) => e(t.id, scan.customerId!), columns: { name: true } }) : null;
    const chosenParty = scan.kind === "purchase" ? scan.supplierId : scan.customerId;
    const party = !chosenParty && scan.status === "review" ? await partyCandidates(tx, scan.kind, scan.partyName, scan.partyDetails?.trn) : { candidates: [] };

    const lineViews: ScanLineView[] = lines.map((line) => {
      const v = line.variantId ? described.get(line.variantId) : undefined;
      const options = line.variantId ? (units.get(line.variantId) ?? []) : [];
      const unit = options.find((o) => o.id === line.unitId);
      return {
        id: line.id,
        position: line.position,
        rawText: line.rawText,
        quantity: line.quantity,
        unitText: line.unitText,
        unitPrice: line.unitPrice,
        lineTotal: line.lineTotal,
        code: line.code,
        state: line.state,
        flags: line.flags,
        variantId: line.variantId,
        unitId: line.unitId,
        chosen: v ? { name: v.name, variantName: v.variantName, sku: v.sku, unitName: unit?.name ?? options[0]?.name ?? null } : null,
        candidates: line.candidates,
        units: options.map((o) => ({ id: o.id, name: o.name, factor: o.factor })),
      };
    });

    const linesTotal = Money.add(
      0n,
      ...lines
        .filter((l) => l.state !== "skip" && l.quantity && l.unitPrice)
        .map((l) => Money.multiplyByQuantity(Money.toMinor(l.unitPrice!), l.quantity!)),
    );

    let recordedTotals: ScanView["recordedTotals"] = null;
    if (scan.status === "review") {
      const tax = await this.taxContext(tx, scan.kind, chosenIds);
      const counted = lines.filter((l) => l.state !== "skip");
      recordedTotals = {
        included: recordedTotal(scan.kind, counted, "included", tax),
        added: recordedTotal(scan.kind, counted, "added", tax),
        none: recordedTotal(scan.kind, counted, "none", tax),
      };
    }

    const results = await this.resultRefs(tx, [scan]);
    return {
      id: scan.id,
      kind: scan.kind,
      status: scan.status,
      branchId: scan.branchId,
      pageCount: scan.pageKeys.length,
      partyName: scan.partyName,
      supplierId: scan.supplierId,
      supplierName: supplier?.name ?? null,
      customerId: scan.customerId,
      customerName: customer?.name ?? null,
      partyCandidates: party.candidates,
      newSupplier: scan.status === "review" ? newSupplierOf(scan) : null,
      invoiceNumber: scan.invoiceNumber,
      invoiceDate: scan.invoiceDate,
      writtenTotal: scan.writtenTotal,
      paid: scan.paid,
      taxTreatment: scan.taxTreatment,
      recordedTotals,
      linesTotal: Money.toDecimalString(linesTotal, 2),
      error: scan.error,
      duplicateOf: scan.status === "committed" ? null : await this.duplicateOf(tx, scan),
      result: results.get(scan.id) ?? null,
      lines: lineViews,
      createdAt: scan.createdAt.toISOString(),
      committedAt: scan.committedAt?.toISOString() ?? null,
    };
  }

  /** The receipt or sale already recorded from the same supplier/customer invoice number, if any. */
  private async duplicateOf(tx: Transaction, scan: ScanRow): Promise<ScanView["duplicateOf"]> {
    if (!scan.invoiceNumber) return null;
    if (scan.kind === "purchase") {
      if (!scan.supplierId) return null;
      const receipt = await tx.query.goodsReceipts.findFirst({
        where: (t, { and: a, eq: e }) => a(e(t.supplierId, scan.supplierId!), e(t.supplierInvoiceNumber, scan.invoiceNumber!)),
        columns: { id: true, grnNumber: true },
      });
      return receipt ? { type: "receipt", id: receipt.id, number: receipt.grnNumber } : null;
    }
    const earlier = await tx.query.documentScans.findFirst({
      where: (t, { and: a, eq: e, ne }) =>
        a(e(t.kind, "sale"), e(t.status, "committed"), e(t.invoiceNumber, scan.invoiceNumber!), ne(t.id, scan.id)),
      columns: { id: true },
    });
    if (!earlier) return null;
    const ref = (await this.resultRefs(tx, [earlier as ScanRow])).get(earlier.id);
    return ref ?? null;
  }

  private async resultRefs(tx: Transaction, scans: Pick<ScanRow, "id">[]): Promise<Map<string, NonNullable<ScanView["result"]>>> {
    const out = new Map<string, NonNullable<ScanView["result"]>>();
    const ids = scans.map((s) => s.id);
    if (!ids.length) return out;
    const rows = await tx
      .select({ id: schema.documentScans.id, type: schema.documentScans.resultType, resultId: schema.documentScans.resultId })
      .from(schema.documentScans)
      .where(inArray(schema.documentScans.id, ids));
    const receiptIds = rows.filter((r) => r.type === "receipt" && r.resultId).map((r) => r.resultId!);
    const saleIds = rows.filter((r) => r.type === "sale" && r.resultId).map((r) => r.resultId!);
    const receipts = receiptIds.length
      ? await tx.select({ id: schema.goodsReceipts.id, number: schema.goodsReceipts.grnNumber }).from(schema.goodsReceipts).where(inArray(schema.goodsReceipts.id, receiptIds))
      : [];
    const sales = saleIds.length
      ? await tx.select({ id: schema.sales.id, number: schema.sales.saleNumber }).from(schema.sales).where(inArray(schema.sales.id, saleIds))
      : [];
    for (const r of rows) {
      const doc = r.type === "receipt" ? receipts.find((x) => x.id === r.resultId) : sales.find((x) => x.id === r.resultId);
      if (doc && r.type) out.set(r.id, { type: r.type, id: doc.id, number: doc.number });
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Review edits
  // ---------------------------------------------------------------------------

  async update(kind: ScanKind, id: string, dto: UpdateScanDto): Promise<ScanView> {
    return this.db.run(async (tx) => {
      const scan = await this.editable(tx, kind, id);
      if (dto.supplierId && kind !== "purchase") throw new AppError(ERROR_CODES.VALIDATION_FAILED, "A sale has a customer, not a supplier.");
      if (dto.customerId && kind !== "sale") throw new AppError(ERROR_CODES.VALIDATION_FAILED, "A purchase has a supplier, not a customer.");
      if (dto.invoiceDate && dto.invoiceDate > tomorrow()) {
        throw new AppError(ERROR_CODES.VALIDATION_FAILED, "The invoice date can't be in the future.");
      }
      if (dto.supplierId) await this.mustExist(tx, "suppliers", dto.supplierId);
      if (dto.customerId) await this.mustExist(tx, "customers", dto.customerId);

      await tx
        .update(schema.documentScans)
        .set({
          ...(dto.supplierId !== undefined ? { supplierId: dto.supplierId } : {}),
          ...(dto.customerId !== undefined ? { customerId: dto.customerId } : {}),
          ...(dto.invoiceNumber !== undefined ? { invoiceNumber: dto.invoiceNumber || null } : {}),
          ...(dto.invoiceDate !== undefined ? { invoiceDate: dto.invoiceDate } : {}),
          ...(dto.writtenTotal !== undefined ? { writtenTotal: dto.writtenTotal } : {}),
          ...(dto.paid !== undefined ? { paid: dto.paid } : {}),
          ...(dto.taxTreatment !== undefined ? { taxTreatment: dto.taxTreatment } : {}),
          ...(dto.partyName !== undefined ? { partyName: dto.partyName } : {}),
        })
        .where(eq(schema.documentScans.id, scan.id));
      return this.view(tx, (await this.load(tx, kind, id))!);
    });
  }

  async updateLine(kind: ScanKind, id: string, lineId: string, dto: UpdateLineDto): Promise<ScanView> {
    return this.db.run(async (tx) => {
      await this.editable(tx, kind, id);
      const line = await this.line(tx, id, lineId);
      const next: Partial<LineRow> = {
        ...(dto.rawText !== undefined ? { rawText: dto.rawText } : {}),
        ...(dto.quantity !== undefined ? { quantity: dto.quantity } : {}),
        ...(dto.unitText !== undefined ? { unitText: dto.unitText } : {}),
        ...(dto.unitPrice !== undefined ? { unitPrice: dto.unitPrice } : {}),
        ...(dto.lineTotal !== undefined ? { lineTotal: dto.lineTotal } : {}),
      };
      const merged = { ...line, ...next };

      if (dto.variantId !== undefined) {
        if (dto.variantId === null) {
          Object.assign(next, { variantId: null, unitId: null, state: "unmatched" satisfies ScanLineState });
        } else {
          if (!(await describeVariants(tx, [dto.variantId])).has(dto.variantId)) {
            throw new AppError(ERROR_CODES.PRODUCT_NOT_FOUND, "That product isn't available.");
          }
          const options = (await unitOptions(tx, [dto.variantId])).get(dto.variantId) ?? [];
          const unitId = dto.unitId !== undefined ? dto.unitId : resolveUnit(merged.unitText, options).unitId;
          if (unitId && !options.some((o) => o.id === unitId)) {
            throw new AppError(ERROR_CODES.VALIDATION_FAILED, "That unit isn't a packaging of this product.");
          }
          // A line made into a new product stays "new" while it points at that product.
          const state: ScanLineState = line.state === "new" && line.variantId === dto.variantId ? "new" : "matched";
          Object.assign(next, { variantId: dto.variantId, unitId, state });
        }
      } else if (dto.unitId !== undefined) {
        if (!line.variantId) throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Choose the product before its unit.");
        const options = (await unitOptions(tx, [line.variantId])).get(line.variantId) ?? [];
        if (dto.unitId && !options.some((o) => o.id === dto.unitId)) {
          throw new AppError(ERROR_CODES.VALIDATION_FAILED, "That unit isn't a packaging of this product.");
        }
        next.unitId = dto.unitId;
      }

      if (dto.state === "skip") next.state = "skip";
      if (dto.state === "unmatched") next.state = (next.variantId ?? line.variantId) ? "matched" : "unmatched";

      next.flags = recheckFlags({ ...line, ...next }, line, dto);
      await tx.update(schema.documentScanLines).set(next).where(eq(schema.documentScanLines.id, line.id));
      return this.view(tx, await this.load(tx, kind, id));
    });
  }

  /** Confirms every line still showing a suggestion, as the person's yes to all of them. */
  async acceptSuggestions(kind: ScanKind, id: string): Promise<ScanView> {
    return this.db.run(async (tx) => {
      await this.editable(tx, kind, id);
      await tx
        .update(schema.documentScanLines)
        .set({ state: "matched" })
        .where(and(eq(schema.documentScanLines.scanId, id), eq(schema.documentScanLines.state, "suggested")));
      return this.view(tx, await this.load(tx, kind, id));
    });
  }

  /** A row the reader missed, or every row when the photo couldn't be read. */
  async addLine(kind: ScanKind, id: string, dto: AddLineDto): Promise<ScanView> {
    return this.db.run(async (tx) => {
      const scan = await this.editable(tx, kind, id, true);
      const [last] = await tx
        .select({ max: sql<number>`coalesce(max(${schema.documentScanLines.position}), 0)::int` })
        .from(schema.documentScanLines)
        .where(eq(schema.documentScanLines.scanId, id));
      const party: Party = { type: kind === "purchase" ? "supplier" : "customer", id: kind === "purchase" ? scan.supplierId : scan.customerId };
      const [match] = await matchLines(tx, [{ text: dto.rawText, code: null, unit: dto.unitText ?? null }], party);
      await tx.insert(schema.documentScanLines).values({
        tenantId: scan.tenantId,
        scanId: id,
        position: Number(last?.max ?? 0) + 1,
        rawText: dto.rawText,
        quantity: dto.quantity ?? null,
        unitText: dto.unitText ?? null,
        unitPrice: dto.unitPrice ?? null,
        state: match!.state,
        flags: match!.flags,
        candidates: match!.candidates,
        variantId: match!.variantId,
        unitId: match!.unitId,
      });
      // Typing lines in is how a scan that couldn't be read gets reviewed after all.
      if (scan.status === "failed") {
        await tx.update(schema.documentScans).set({ status: "review" }).where(eq(schema.documentScans.id, id));
      }
      return this.view(tx, await this.load(tx, kind, id));
    });
  }

  async removeLine(kind: ScanKind, id: string, lineId: string): Promise<ScanView> {
    return this.db.run(async (tx) => {
      await this.editable(tx, kind, id);
      await this.line(tx, id, lineId);
      await tx.delete(schema.documentScanLines).where(eq(schema.documentScanLines.id, lineId));
      return this.view(tx, await this.load(tx, kind, id));
    });
  }

  /** Products for the picker: the closest names, plus an exact SKU or barcode. */
  async search(kind: ScanKind, id: string, lineId: string, query: LineSearchDto): Promise<ScanCandidate[]> {
    return this.db.run(async (tx) => {
      await this.load(tx, kind, id);
      const line = await this.line(tx, id, lineId);
      const [exact] = await tx
        .select({ id: schema.productVariants.id })
        .from(schema.productVariants)
        .where(
          and(
            isNull(schema.productVariants.deletedAt),
            sql`(lower(${schema.productVariants.sku}) = lower(${query.q}) OR ${schema.productVariants.barcode} = ${query.q})`,
          ),
        )
        .limit(1);
      const named = await nameCandidates(tx, query.q, 8);
      const ids = [...new Set([...(exact ? [exact.id] : []), ...named.map((n) => n.variantId)])];
      const described = await describeVariants(tx, ids);
      const units = await unitOptions(tx, ids);
      return ids.flatMap((variantId): ScanCandidate[] => {
        const v = described.get(variantId);
        if (!v) return [];
        const resolved = resolveUnit(line.unitText, units.get(variantId) ?? []);
        const unit = (units.get(variantId) ?? []).find((o) => o.id === resolved.unitId);
        return [
          {
            variantId,
            productId: v.productId,
            name: v.name,
            variantName: v.variantName,
            sku: v.sku,
            score: exact?.id === variantId ? 1 : (named.find((n) => n.variantId === variantId)?.score ?? 0),
            via: exact?.id === variantId ? "sku" : "name",
            unitId: resolved.unitId,
            unitName: unit?.name ?? null,
          },
        ];
      });
    });
  }

  /**
   * A product that isn't in the catalogue yet, made from the line. Created
   * through ProductsService.create, so plan limits, SKU rules and tax checks
   * all apply; flagged so a manager finishes its details later.
   */
  async createProductForLine(kind: ScanKind, id: string, lineId: string, dto: CreateLineProductDto): Promise<ScanView> {
    await this.db.run(async (tx) => {
      await this.editable(tx, kind, id);
      await this.line(tx, id, lineId);
    });
    const created = (await this.products.create(
      CreateProductSchema.parse({
        name: dto.name,
        unitId: dto.unitId,
        categoryId: dto.categoryId ?? null,
        ...(dto.sku ? { sku: dto.sku } : {}),
        attributes: { needsReview: true },
        variants: [{ sellingPrice: dto.sellingPrice, ...(dto.purchasePrice ? { purchasePrice: dto.purchasePrice } : {}) }],
      }),
    )) as { variants?: { id: string }[] };
    const variantId = created.variants?.[0]?.id;
    if (!variantId) throw new AppError(ERROR_CODES.INTERNAL_ERROR, "The product was created but its variant could not be found.");

    return this.db.run(async (tx) => {
      // Checked again: the invoice may have been recorded while the product was being made.
      await this.editable(tx, kind, id);
      await tx
        .update(schema.documentScanLines)
        .set({ variantId, unitId: null, state: "new", flags: sql`${schema.documentScanLines.flags} - 'unit_unknown'` })
        .where(eq(schema.documentScanLines.id, lineId));
      return this.view(tx, await this.load(tx, kind, id));
    });
  }

  async discard(kind: ScanKind, id: string): Promise<void> {
    const keys = await this.db.run(async (tx) => {
      const scan = await this.load(tx, kind, id, true);
      if (scan.status === "committed") throw new AppError(ERROR_CODES.SCAN_ALREADY_COMMITTED, "This invoice is already recorded; it can't be discarded.");
      await tx
        .update(schema.documentScans)
        .set({ status: "discarded", pageKeys: [], deletedAt: new Date() })
        .where(eq(schema.documentScans.id, id));
      return scan.pageKeys;
    });
    // Nothing will ever be recorded from it, so its photos have no reason to exist.
    for (const key of keys) await this.storage.deletePrivate(key).catch((err: unknown) => this.logger.warn({ err, key }, "Could not delete a scan photo"));
  }

  // ---------------------------------------------------------------------------
  // Commit
  // ---------------------------------------------------------------------------

  /**
   * Records the invoice: a goods receipt for a purchase, a sale for a sale.
   *
   * The scan is claimed first (locked, marked committed) and the document is
   * written after, by its own service in its own transaction. Two clicks can
   * therefore never record it twice; if writing the document fails, the claim
   * is released and the person sees why. A sale is additionally idempotent
   * on `localId = scan.id`.
   */
  async commit(kind: ScanKind, id: string): Promise<ScanView> {
    const user = RequestContext.requireUser();
    const claimed = await this.db.run(async (tx) => {
      const scan = await this.load(tx, kind, id, true);
      if (scan.status === "committed") throw new AppError(ERROR_CODES.SCAN_ALREADY_COMMITTED, "This invoice is already recorded.");
      if (scan.status !== "review") throw new AppError(ERROR_CODES.SCAN_NOT_READY, "This invoice has no lines to record yet.");

      const lines = await tx
        .select()
        .from(schema.documentScanLines)
        .where(eq(schema.documentScanLines.scanId, id))
        .orderBy(schema.documentScanLines.position);
      const open = lines.filter((l) => l.state === "unmatched" || l.state === "suggested");
      if (open.length) {
        throw new AppError(
          ERROR_CODES.SCAN_LINES_UNRESOLVED,
          `${open.length} ${open.length === 1 ? "line still needs" : "lines still need"} a product: choose one, create it, or skip the line.`,
          { lineIds: open.map((l) => l.id) },
        );
      }
      const recordable = lines.filter((l) => l.state === "matched" || l.state === "new");
      if (!recordable.length) throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Every line is skipped, so there is nothing to record.");
      for (const l of recordable) {
        if (!l.variantId || !l.quantity || Number(l.quantity) <= 0 || !l.unitPrice) {
          throw new AppError(ERROR_CODES.VALIDATION_FAILED, `Line ${l.position} needs a quantity and a price.`);
        }
      }
      if (kind === "purchase" && !scan.supplierId) {
        if (!newSupplierOf(scan)) throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Choose the supplier this invoice is from.");
        if (!hasPermission(user.permissions, "supplier:write")) {
          throw new AppError(ERROR_CODES.INSUFFICIENT_PERMISSIONS, `${scan.partyName} isn't in your suppliers. Choose another, or ask someone who can add suppliers.`);
        }
      }
      if (kind === "sale" && !scan.paid && !scan.customerId) {
        throw new AppError(ERROR_CODES.VALIDATION_FAILED, "An unpaid sale goes on a customer's account. Choose the customer.");
      }

      const tax = await this.taxContext(tx, kind, recordable.map((l) => l.variantId!));
      if (scan.taxTreatment === null && recordedTotal(kind, recordable, "included", tax) !== recordedTotal(kind, recordable, "added", tax)) {
        throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Say how the prices on this invoice treat VAT.");
      }

      await tx
        .update(schema.documentScans)
        .set({ status: "committed", committedBy: user.id, committedAt: new Date() })
        .where(eq(schema.documentScans.id, id));
      const treatment: ScanTaxTreatment = scan.taxTreatment ?? "added";
      return { scan, recordable: restateLines(recordable, treatment, tax), untaxed: treatment === "none" };
    });

    let result: { type: "receipt" | "sale"; id: string };
    try {
      // After the claim, so two clicks can't add the supplier twice.
      if (kind === "purchase" && !claimed.scan.supplierId) claimed.scan.supplierId = await this.addSupplier(claimed.scan);
      result =
        kind === "purchase"
          ? await this.receive(claimed.scan, claimed.recordable, claimed.untaxed)
          : await this.recordSale(claimed.scan, claimed.recordable, claimed.untaxed);
    } catch (error) {
      await this.db.run((tx) =>
        tx
          .update(schema.documentScans)
          .set({ status: "review", committedBy: null, committedAt: null })
          .where(eq(schema.documentScans.id, id)),
      );
      throw error;
    }

    await this.db.run((tx) =>
      tx
        .update(schema.documentScans)
        .set({ resultType: result.type, resultId: result.id })
        .where(eq(schema.documentScans.id, id)),
    );

    // On its own: the document is already written, so failing to remember its
    // wording must not undo the link to it or report the commit as failed.
    const party: Party = {
      type: kind === "purchase" ? "supplier" : "customer",
      id: kind === "purchase" ? claimed.scan.supplierId : claimed.scan.customerId,
    };
    try {
      await this.db.run((tx) =>
        learnAliases(
          tx,
          claimed.scan.tenantId,
          party,
          claimed.recordable.map((l) => ({ text: l.rawText, variantId: l.variantId!, unitId: l.unitId })),
        ),
      );
    } catch (error) {
      this.logger.warn({ err: error, scanId: id }, "Could not remember product names from a scanned invoice");
    }
    return this.get(kind, id);
  }

  /**
   * The supplier on the paper, added through SuppliersService with whatever
   * details were read. A TRN or email that doesn't check out is probably
   * misread: the supplier is added without it rather than the stock not received.
   */
  private async addSupplier(scan: ScanRow): Promise<string> {
    const trn = scan.partyDetails?.trn ?? null;
    // Someone may have added them since this invoice was read.
    const { pick } = await this.db.run((tx) => partyCandidates(tx, "purchase", scan.partyName, trn));
    let id = pick;
    if (!id) {
      const email = CreateSupplierSchema.shape.email.safeParse(scan.partyDetails?.email ?? undefined).data;
      const dto = CreateSupplierSchema.parse({
        name: scan.partyName,
        ...(scan.partyDetails?.phone ? { phone: scan.partyDetails.phone } : {}),
        ...(scan.partyDetails?.address ? { address: scan.partyDetails.address } : {}),
        ...(email ? { email } : {}),
      });
      const created = trn
        ? await this.suppliers.create({ ...dto, trn }).catch((error: unknown) => {
            if (!(error instanceof AppError) || error.code !== ERROR_CODES.VALIDATION_FAILED) throw error;
            return this.suppliers.create({ ...dto, notes: `Tax number read from a scanned invoice, not valid as read: ${trn}` });
          })
        : await this.suppliers.create(dto);
      id = created.id;
    }
    const supplierId = id;
    await this.db.run((tx) => tx.update(schema.documentScans).set({ supplierId }).where(eq(schema.documentScans.id, scan.id)));
    return supplierId;
  }

  private async receive(scan: ScanRow, lines: LineRow[], untaxed: boolean): Promise<{ type: "receipt"; id: string }> {
    const receipt = (await this.purchases.receive(
      ReceiveGoodsSchema.parse({
        branchId: scan.branchId,
        supplierId: scan.supplierId,
        ...(scan.invoiceNumber ? { supplierInvoiceNumber: scan.invoiceNumber } : {}),
        ...(scan.invoiceDate ? { supplierInvoiceDate: scan.invoiceDate } : {}),
        notes: "Recorded from a scanned invoice.",
        lines: lines.map((l) => ({
          variantId: l.variantId,
          quantity: l.quantity,
          ...(l.unitId ? { unitId: l.unitId } : {}),
          unitPrice: l.unitPrice,
        })),
      }),
      { untaxed },
    )) as { id: string };
    return { type: "receipt", id: receipt.id };
  }

  private async recordSale(scan: ScanRow, lines: LineRow[], untaxed: boolean): Promise<{ type: "sale"; id: string }> {
    const sale = (await this.sales.create(
      CreateSaleSchema.parse({
        branchId: scan.branchId,
        customerId: scan.customerId,
        source: "manual",
        // Retrying after a timeout returns the sale already made, never a second one.
        localId: scan.id,
        ...(scan.invoiceDate ? { occurredAt: middayOf(scan.invoiceDate) } : {}),
        notes: scan.invoiceNumber ? `From handwritten invoice #${scan.invoiceNumber}` : "From a handwritten invoice",
        lines: lines.map((l) => ({
          variantId: l.variantId,
          quantity: l.quantity,
          ...(l.unitId ? { unitId: l.unitId } : {}),
          unitPrice: l.unitPrice,
        })),
        // "Paid in full" without computing the total here: SalesService
        // allocates a cash tender against its own total (VAT included) and
        // records only what was applied, so the payment equals the bill
        // exactly. The ceiling just has to exceed any total these lines
        // could produce.
        payments: scan.paid ? [{ method: "cash", amount: cashCeiling(lines) }] : [],
      }),
      { untaxed },
    )) as { id: string };
    return { type: "sale", id: sale.id };
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  /**
   * How the document this scan becomes will treat VAT. A sale follows the
   * tenant's price setting and each product's own rate; a receipt always
   * takes prices without VAT and adds the default rate to every line.
   */
  private async taxContext(tx: Transaction, kind: ScanKind, variantIds: string[]): Promise<TaxContext> {
    const tenant = await tx.query.tenants.findFirst({ columns: { settings: true } });
    const settings = resolveTenantSettings(tenant?.settings);
    const defaultRate = String(settings.tax.defaultRate);
    const decimals = settings.currency.decimals;
    if (kind === "purchase") return { mode: "exclusive", decimals, rateOf: () => defaultRate };

    const rows = variantIds.length
      ? await tx
          .select({
            id: schema.productVariants.id,
            taxRate: schema.products.taxRate,
            taxCategory: schema.products.taxCategory,
            taxExemptionCode: schema.products.taxExemptionCode,
          })
          .from(schema.productVariants)
          .innerJoin(schema.products, eq(schema.productVariants.productId, schema.products.id))
          .where(inArray(schema.productVariants.id, variantIds))
      : [];
    const rates = new Map(rows.map((r) => [r.id, lineTaxFor(r, defaultRate).taxPercent]));
    return { mode: settings.tax.mode, decimals, rateOf: (id) => (id ? rates.get(id) : undefined) ?? defaultRate };
  }

  /** A scan that can still be edited: in review, or failed and waiting for lines to be typed in. */
  private async editable(tx: Transaction, kind: ScanKind, id: string, allowFailed = false): Promise<ScanRow> {
    const scan = await this.load(tx, kind, id, true);
    if (scan.status === "committed") throw new AppError(ERROR_CODES.SCAN_ALREADY_COMMITTED, "This invoice is already recorded.");
    if (scan.status === "review" || (allowFailed && scan.status === "failed")) return scan;
    throw new AppError(ERROR_CODES.SCAN_NOT_READY, scan.status === "reading" ? "The invoice is still being read." : "This scan can't be edited.");
  }

  private async line(tx: Transaction, scanId: string, lineId: string): Promise<LineRow> {
    const [line] = await tx
      .select()
      .from(schema.documentScanLines)
      .where(and(eq(schema.documentScanLines.id, lineId), eq(schema.documentScanLines.scanId, scanId)));
    if (!line) throw new AppError(ERROR_CODES.NOT_FOUND, "Line not found");
    return line;
  }

  private async mustExist(tx: Transaction, table: "suppliers" | "customers", id: string): Promise<void> {
    const row =
      table === "suppliers"
        ? await tx.query.suppliers.findFirst({ where: (t, { and: a, eq: e, isNull: n }) => a(e(t.id, id), n(t.deletedAt)), columns: { id: true } })
        : await tx.query.customers.findFirst({ where: (t, { and: a, eq: e, isNull: n }) => a(e(t.id, id), n(t.deletedAt)), columns: { id: true } });
    if (!row) throw new AppError(ERROR_CODES.NOT_FOUND, table === "suppliers" ? "Supplier not found" : "Customer not found");
  }

  private takeRateSlot(userId: string): void {
    const hourAgo = Date.now() - 60 * 60 * 1000;
    const recent = (this.recent.get(userId) ?? []).filter((t) => t > hourAgo);
    if (recent.length >= SCAN_LIMITS.perHourPerUser) {
      throw new AppError(ERROR_CODES.TOO_MANY_REQUESTS, `That's ${SCAN_LIMITS.perHourPerUser} scans in an hour. Try again a little later.`);
    }
    recent.push(Date.now());
    this.recent.set(userId, recent);
  }
}

/** The supplier recording this scan would add, or null when one is chosen or the name is unknown. */
function newSupplierOf(scan: ScanRow): ScanView["newSupplier"] {
  if (scan.kind !== "purchase" || scan.supplierId || !scan.partyName || scan.partyName.length < 2) return null;
  const { trn = null, phone = null, email = null, address = null } = scan.partyDetails ?? {};
  return { name: scan.partyName, trn, phone, email, address };
}

function toMatch(line: ReadLine): LineToMatch {
  return { text: line.text, code: line.code, unit: line.unit };
}

function contentTypeOf(key: string): string {
  const ext = key.slice(key.lastIndexOf(".") + 1);
  return Object.entries(PAGE_TYPES).find(([, e]) => e === ext)?.[0] ?? "application/octet-stream";
}

/** Whether quantity × unit price is off from the line total by more than a cent. Never corrected, only flagged. */
export function totalMismatch(quantity: string | null, unitPrice: string | null, lineTotal: string | null): boolean {
  if (!quantity || !unitPrice || !lineTotal) return false;
  const product = Money.multiplyByQuantity(Money.toMinor(unitPrice), quantity);
  return Money.abs(Money.subtract(product, Money.toMinor(lineTotal))) > Money.toMinor("0.01");
}

/**
 * Flags after an edit. The person typing over a value has checked it, so
 * "unclear" goes; a unit they picked by hand is no longer unknown.
 */
export function recheckFlags(
  after: Pick<LineRow, "quantity" | "unitPrice" | "lineTotal" | "flags">,
  before: Pick<LineRow, "flags">,
  dto: UpdateLineDto,
): ScanLineFlag[] {
  const flags = new Set<ScanLineFlag>(before.flags);
  if (dto.rawText !== undefined || dto.quantity !== undefined || dto.unitPrice !== undefined || dto.lineTotal !== undefined) flags.delete("unclear");
  if (dto.unitId !== undefined || dto.variantId !== undefined) flags.delete("unit_unknown");
  if (totalMismatch(after.quantity, after.unitPrice, after.lineTotal)) flags.add("total_mismatch");
  else flags.delete("total_mismatch");
  return [...flags];
}

/**
 * The invoice date as an instant on that same calendar day for any shop
 * between UTC−7 and UTC+15 (08:00 UTC is noon in Dubai, 2 pm in Dhaka), so
 * day-based reports put the sale on the day written on the paper.
 */
export function middayOf(date: string): string {
  return `${date}T08:00:00.000Z`;
}

/** Comfortably above any total these lines can produce, VAT and all. See recordSale. */
export function cashCeiling(lines: Pick<LineRow, "quantity" | "unitPrice">[]): string {
  const sum = Money.add(0n, ...lines.map((l) => Money.multiplyByQuantity(Money.toMinor(l.unitPrice!), l.quantity!)));
  return Money.toDecimalString(Money.add(Money.multiplyByQuantity(sum, "2"), Money.toMinor("1")), 2);
}

function tomorrow(): string {
  return new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}
