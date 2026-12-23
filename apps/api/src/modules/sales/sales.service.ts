import { and, asc, count, desc, eq, ilike, inArray, isNotNull, isNull, or, schema, sql } from "@devsfleet/db";
import {
  CREDIT_NOTE_REASON_LABELS,
  SERVICE_CHARGE_CODE,
  hasPermission,
  resolveTenantSettings,
  type PaymentMethod,
} from "@devsfleet/shared-types";
import {
  AppError,
  ERROR_CODES,
  Money,
  calculateDocument,
  formatDocumentNumber,
  lineTaxFor,
  sequenceKey,
} from "@devsfleet/shared-utils";
import { Injectable, Logger } from "@nestjs/common";
import { assertBranchInScope, branchScope } from "../../common/context/branch-scope.js";
import { containsPattern, localDateRange } from "../../common/db/list-query.js";
import { assertExportSize, type ExportSheet } from "../../common/http/send-export.js";
import { RequestContext } from "../../common/context/request-context.js";
import { loadUnitCodes } from "../../common/tax/unit-codes.js";
import { TenantDatabase } from "../../database/tenant-database.service.js";
import { StockService } from "../inventory/stock.service.js";
import {
  PriceResolverService,
  listedUnitPrice as listedPriceFor,
} from "../pricing/price-resolver.service.js";
import { OverrideGrantsService } from "../auth/override-grants.service.js";
import { EinvoiceEnqueueService } from "../einvoice/einvoice-enqueue.service.js";
import { SerialsService } from "../serials/serials.service.js";
import { allocateTenders } from "../restaurant/pricing.js";
import { cashRoundingFor } from "./cash-rounding.js";
import { prepareRestaurantSale } from "../restaurant/restaurant-sale.js";
import { lineCostWithRecipe, moveComponents, planKitchenStock } from "../restaurant/recipes.js";
import { finishTabSettlement, prepareTabSettlement, releaseTabSettlement } from "../restaurant/tab-settlement.js";
import { resolveCreditNote } from "./credit-note.js";
import { renderInvoicePdf } from "./invoice-pdf.js";
import type { CreateReturnDto, CreateSaleDto, ExportSalesDto, ListSalesDto, VoidSaleDto } from "./dto.js";

type Transaction = Parameters<Parameters<TenantDatabase["run"]>[0]>[0];

/**
 * Creating a sale — the most consequential write in the system.
 *
 * One transaction covers the sale, its lines, its payments, the stock ledger
 * and the customer's balance. Any of those succeeding without the others
 * produces a business that cannot be reconciled: stock gone with no invoice,
 * or an invoice for stock that never left.
 *
 * The order of the checks below is deliberate. Everything that can refuse the
 * sale runs BEFORE anything is written, so a rejection leaves no trace and no
 * half-applied movement.
 */
@Injectable()
export class SalesService {
  private readonly logger = new Logger(SalesService.name);

  constructor(
    private readonly db: TenantDatabase,
    private readonly stock: StockService,
    private readonly prices: PriceResolverService,
    private readonly serials: SerialsService,
    private readonly grants: OverrideGrantsService,
    private readonly einvoice: EinvoiceEnqueueService,
  ) {}

  /**
   * `untaxed`: a paper invoice that charged no VAT. Only server code can say
   * so; it is deliberately not a field a terminal or browser could send.
   */
  async create(dto: CreateSaleDto, options: { untaxed?: boolean } = {}): Promise<unknown> {
    const tenantId = RequestContext.requireTenantId();
    const user = RequestContext.requireUser();

    /**
     * The branch comes from the body, so it has to be checked against the
     * caller's scope. Without this a cashier at one shop could book a sale —
     * and the stock deduction that goes with it — against another shop's
     * inventory, which reads afterwards as shrinkage at a branch they never
     * visited.
     */
    assertBranchInScope(dto.branchId);

    /**
     * Approvals given at the counter, verified before anything is decided.
     *
     * Done outside the transaction: it is signature checking, not a query, and
     * a forged or expired grant simply contributes nothing rather than failing
     * the sale — the refusal the cashier then gets is the same one they would
     * have got without an approval, which is the honest message.
     */
    const approvals = await this.grants.verify(dto.overrideGrants);
    const effectivePermissions = OverrideGrantsService.permissionsWith(
      user.permissions,
      approvals,
    );

    return this.db.run(async (tx) => {
      /**
       * IDEMPOTENCY, first.
       *
       * The POS mints `localId` when the sale is rung up and resends it on
       * every push attempt. A terminal that times out and retries must not
       * create a second invoice — so a known id returns the original sale
       * rather than making another.
       */
      if (dto.localId) {
        const existing = await tx.query.sales.findFirst({
          where: (t, { eq: e }) => e(t.localId, dto.localId!),
        });
        if (existing) {
          this.logger.log({ localId: dto.localId }, "Duplicate push — returning the original");
          return this.findById(existing.id, tx);
        }
      }

      const tenant = await tx.query.tenants.findFirst();
      const settings = resolveTenantSettings(tenant?.settings);

      // --- resolve prices -------------------------------------------------
      const resolved = await this.prices.resolveMany(tx, {
        variantIds: dto.lines.map((l) => l.variantId),
        customerId: dto.customerId ?? null,
        includeCost: true, // snapshotted onto the line, never returned to a cashier
        // Quantity as entered on the line — a quantity break is not scaled
        // by packaging here, the same way discountPercent and unitPrice
        // already apply per line regardless of which unit was chosen.
        quantities: Object.fromEntries(dto.lines.map((l) => [l.variantId, String(l.quantity)])),
      });
      const priceBy = new Map(resolved.map((p) => [p.variantId, p]));

      const variants = await tx
        .select({
          id: schema.productVariants.id,
          productId: schema.productVariants.productId,
          sku: schema.productVariants.sku,
          variantName: schema.productVariants.variantName,
          productName: schema.products.name,
          taxRate: schema.products.taxRate,
          taxCategory: schema.products.taxCategory,
          taxExemptionCode: schema.products.taxExemptionCode,
          baseUnitId: schema.products.unitId,
          isStockTracked: schema.products.isStockTracked,
          trackSerial: schema.products.trackSerial,
        })
        .from(schema.productVariants)
        .innerJoin(schema.products, eq(schema.productVariants.productId, schema.products.id))
        .where(
          sql`${schema.productVariants.id} = ANY(${sql.raw(
            `ARRAY['${dto.lines.map((l) => l.variantId).join("','")}']::uuid[]`,
          )})`,
        );
      const variantBy = new Map(variants.map((v) => [v.id, v]));

      /**
       * Packagings named on this sale — a carton, a box — never the base unit,
       * which needs no row here at all. Fetched for the variants actually
       * involved, keyed by (variantId, unitId) since the same packaging id
       * (e.g. "carton") means a different conversion factor per product.
       */
      const packagingVariantIds = [
        ...new Set(dto.lines.filter((l) => l.unitId).map((l) => l.variantId)),
      ];
      const packagings =
        packagingVariantIds.length > 0
          ? await tx
              .select()
              .from(schema.variantUnits)
              .where(inArray(schema.variantUnits.variantId, packagingVariantIds))
          : [];
      const packagingBy = new Map(packagings.map((p) => [`${p.variantId}:${p.unitId}`, p]));
      // The e-invoice names every line's unit by its UN/ECE code, frozen onto
      // the line like the product name is.
      const unitCodeFor = await loadUnitCodes(tx, [
        ...variants.map((v) => v.baseUnitId),
        ...dto.lines.map((l) => l.unitId),
      ]);

      // --- validate every line before writing anything --------------------
      const canOverrideFloor = hasPermission(effectivePermissions, "price:override_floor");
      const canOverridePrice = hasPermission(effectivePermissions, "price:override");

      /**
       * Who gets credited on a line that actually needed the floor lifted.
       *
       * Separate from `canOverrideFloor`: that flag is true whenever EITHER
       * the cashier's own role carries `price:override_floor` OR a grant
       * supplied it, and a cashier who already holds the permission outright
       * is not being "authorised" by anyone — there is no approval to
       * attribute. Only a grant-sourced override has an approver worth
       * naming in `sale_items.floorPriceOverriddenBy`.
       */
      const cashierHasFloorOverride = hasPermission(user.permissions, "price:override_floor");
      const floorOverrideApproval = approvals.find((a) => a.permission === "price:override_floor");

      // A manager approving a discount lends their own ceiling to this sale.
      // Granting `sale:discount` while leaving the cashier's 0% cap in place
      // would authorise precisely nothing.
      const discountCeiling = OverrideGrantsService.discountCeiling(
        user.abac.maxDiscountPercent,
        approvals,
        "sale:discount",
      );
      const maxDiscount = Money.toMinor(discountCeiling);

      /**
       * The restaurant module's part: modifiers, service charge, order type and
       * tip. Null on a retail sale, which then runs exactly as it always has.
       */
      const restaurant = await prepareRestaurantSale(tx, {
        orderType: dto.orderType,
        orderNumber: dto.orderNumber,
        covers: dto.covers,
        serviceChargePercent: dto.serviceChargePercent,
        tipAmount: dto.tipAmount,
        lines: dto.lines,
        settings,
        permissions: effectivePermissions,
        productIdOf: (variantId) => variantBy.get(variantId)?.productId,
        productNameOf: (variantId) => variantBy.get(variantId)?.productName ?? "This item",
      });

      // An open bill this sale pays: which item each line is for, and which were given away.
      const tab = await prepareTabSettlement(tx, { branchId: dto.branchId, tabLocalId: dto.tabLocalId, lines: dto.lines });

      const lines = dto.lines.map((line, index) => {
        const variant = variantBy.get(line.variantId);
        if (!variant) {
          throw new AppError(
            ERROR_CODES.PRODUCT_NOT_FOUND,
            `Variant ${line.variantId} does not exist`,
          );
        }

        const price = priceBy.get(line.variantId);

        /**
         * The packaging this line was sold in — a carton, a box — resolved
         * to what it is worth in base-unit terms, so the rest of this
         * function (the undercut check, the floor, `calculateDocument`) can
         * stay written in terms of ONE unit price per line, exactly as it
         * was before packagings existed.
         *
         * `priceOverride` wins outright when the merchant set a flat pack
         * price; otherwise it is the base price scaled by the conversion
         * factor, and the floor scales the same way — a product is not
         * allowed to be sold below cost by the box any more than by the
         * piece.
         */
        const packaging = line.unitId
          ? packagingBy.get(`${line.variantId}:${line.unitId}`)
          : null;
        if (line.unitId && (!packaging || !packaging.isSellable)) {
          throw new AppError(
            ERROR_CODES.VALIDATION_FAILED,
            `${variant.productName} is not sold in that unit.`,
            { line: variant.sku, unitId: line.unitId },
          );
        }
        const conversionFactor = packaging?.conversionFactor ?? "1";

        const listedUnitPrice = listedPriceFor(price, packaging);
        const listedFloor = price?.minSellingPrice
          ? Money.toDecimalString(
              Money.multiplyByQuantity(Money.toMinor(price.minSellingPrice), conversionFactor),
              4,
            )
          : null;

        // An explicit unit price is an override; otherwise the ladder decides.
        const unitPrice = line.unitPrice ?? listedUnitPrice;
        if (!unitPrice) {
          throw new AppError(
            ERROR_CODES.NO_PRICE_FOR_PRODUCT,
            `${variant.productName} has no price. Set one before selling it.`,
          );
        }

        /**
         * `price:override` was declared and never enforced.
         *
         * Every POS line carries a `unitPrice` and the server simply took it.
         * The floor check was all that stood behind it, so on the many products
         * with no `minSellingPrice` set — the default — a cashier could type any
         * figure and the sale was accepted at it. It does not even read as a
         * discount afterwards: the line looks like list price, because it
         * became list price.
         *
         * Only a price BELOW the resolved one is refused, and that asymmetry is
         * deliberate. A terminal that has been offline since before a price
         * change pushes the figure it last synced, and the server cannot tell
         * that apart from a cashier typing it. Refusing the cheaper direction
         * catches what costs the business money; refusing the dearer direction
         * would reject honest sales rung up on a stale price list, hours after
         * the receipt was printed and the goods handed over.
         *
         * A product the ladder cannot price at all is a different case: naming
         * a price for it IS the override, whichever direction it goes.
         */
        if (line.unitPrice !== undefined && !canOverridePrice) {
          const listed = listedUnitPrice;
          const undercut =
            !listed || Money.toMinor(line.unitPrice) < Money.toMinor(listed);

          if (undercut) {
            throw new AppError(
              ERROR_CODES.INSUFFICIENT_PERMISSIONS,
              listed
                ? `${variant.productName} is priced at ${listed}. Selling it for less needs a manager's approval.`
                : `${variant.productName} has no set price. Pricing it needs a manager's approval.`,
              { line: variant.sku, requested: line.unitPrice, listed: listed ?? null },
            );
          }
        }

        const discountPercent = String(line.discountPercent ?? 0);

        /**
         * ABAC: the discount ceiling.
         *
         * Re-checked here even though the POS greys out the control, because
         * the POS is a client and a client can be modified. A hidden button is
         * a courtesy; this is the control.
         */
        // A comped item was approved under `restaurant:comp` when it was given
        // away; settling it at 100% off is that approval, not a discount.
        const comped = tab?.compedLines.has(index) ?? false;
        if (!comped && Money.toMinor(discountPercent) > maxDiscount) {
          throw new AppError(
            ERROR_CODES.DISCOUNT_EXCEEDS_LIMIT,
            `You may discount up to ${discountCeiling}%. This line is ${discountPercent}%.`,
            { line: variant.sku, requested: discountPercent, allowed: discountCeiling },
          );
        }

        // The floor is checked on the price AFTER discount — a 20% discount
        // off list lands in the same place as typing the discounted figure.
        const floor = this.prices.checkFloor({
          unitPrice,
          discountPercent,
          minSellingPrice: listedFloor,
          canOverrideFloor,
        });
        if (!floor.allowed && !comped) {
          throw new AppError(
            ERROR_CODES.BELOW_FLOOR_PRICE,
            `${variant.productName} cannot be sold below ${floor.floor}. A manager must approve this.`,
            { line: variant.sku, effective: floor.effectivePrice, floor: floor.floor },
          );
        }

        // Genuinely below floor (not just permitted to be, e.g. a product
        // with no floor set at all) AND it took a grant, not the cashier's
        // own permission, to let it through.
        const belowFloor =
          floor.floor !== null && Money.toMinor(floor.effectivePrice) < Money.toMinor(floor.floor);
        const floorPriceOverriddenBy =
          belowFloor && !cashierHasFloorOverride ? (floorOverrideApproval?.sub ?? null) : null;

        /**
         * A serialised product is sold one identified unit at a time — there
         * is no such thing as half an imei, and no such thing as an anonymous
         * one either. Checked here, before any stock moves, so a missing
         * serial refuses the whole sale rather than half-selling it.
         */
        if (variant.trackSerial) {
          const serials = line.serials ?? [];
          if (!Number.isInteger(line.quantity) || serials.length !== line.quantity) {
            throw new AppError(
              ERROR_CODES.VALIDATION_FAILED,
              `${variant.productName} tracks serial numbers — list exactly ${line.quantity} of them.`,
              { line: variant.sku, quantity: line.quantity, serialsGiven: serials.length },
            );
          }
        }

        // The VAT treatment in force NOW, frozen on the line (rule 5).
        const productTax = lineTaxFor(variant, settings.tax.defaultRate);
        const lineTax =
          options.untaxed && productTax.taxCategory === "S"
            ? { taxPercent: "0", taxCategory: "O" as const, taxExemptionCode: null }
            : productTax;

        // A dish's modifiers are part of what it sold for: the price, the
        // floor and the discount above were all checked on the dish itself.
        const modifierDelta = restaurant?.lines[index]?.delta ?? 0n;
        const chargedUnitPrice =
          modifierDelta === 0n ? unitPrice : Money.toDecimalString(Money.add(Money.toMinor(unitPrice), modifierDelta), 4);

        return {
          ...line,
          variant,
          unitPrice: chargedUnitPrice,
          discountPercent,
          ...lineTax,
          unitCode: unitCodeFor(line.unitId ?? variant.baseUnitId),
          costPrice: price?.purchasePrice ?? null,
          floorPriceOverriddenBy,
          conversionFactor,
        };
      });

      /**
       * The kitchen's part: the ingredients each dish and option used, and
       * what they cost. Only a restaurant has recipes, so a shop never runs
       * this; a dish nobody has written a recipe for passes through as before.
       */
      const kitchen = settings.restaurant.enabled
        ? await planKitchenStock(tx, {
            branchId: dto.branchId,
            lines: lines.map((l) => ({ variantId: l.variantId, modifierIds: (l.modifiers ?? []).map((m) => m.modifierId), countedItself: l.variant.isStockTracked })),
            fallbackCost: async (variantIds) => {
              const listed = await this.prices.resolveMany(tx, { variantIds, includeCost: true });
              return new Map(listed.map((p) => [p.variantId, p.purchasePrice]));
            },
          })
        : null;
      kitchen?.forEach((plan, index) => {
        const line = lines[index];
        if (plan && line) line.costPrice = lineCostWithRecipe(line.costPrice, plan);
      });

      // --- totals, from the shared engine ---------------------------------
      const totals = calculateDocument({
        taxMode: settings.tax.mode,
        decimals: settings.currency.decimals,
        ...(dto.documentDiscountPercent
          ? { documentDiscountPercent: String(dto.documentDiscountPercent) }
          : {}),
        ...(restaurant && restaurant.charges.length > 0 ? { charges: restaurant.charges } : {}),
        lines: lines.map((l) => ({
          quantity: String(l.quantity),
          unitPrice: l.unitPrice,
          discountPercent: l.discountPercent,
          taxPercent: l.taxPercent,
          taxCategory: l.taxCategory,
        })),
      });

      /** ABAC: the per-sale ceiling. */
      if (user.abac.maxSaleAmount) {
        const ceiling = Money.toMinor(user.abac.maxSaleAmount);
        if (totals.total > ceiling) {
          throw new AppError(
            ERROR_CODES.AMOUNT_EXCEEDS_LIMIT,
            `This sale is ${Money.toDecimalString(totals.total, 2)}, above your ${user.abac.maxSaleAmount} limit.`,
          );
        }
      }

      // --- payment and credit ---------------------------------------------
      /**
       * Tendered is not the same as taken.
       *
       * A customer hands over 100 for a 5.78 basket; 94.22 goes straight back
       * as change. Recording the tender would book that change as revenue —
       * the drawer reads 94.22 over at close-out, the day's cash total is
       * wrong, and every VAT figure derived from it is wrong too.
       *
       * So each tender is ALLOCATED against what is still owed, and only the
       * allocated part becomes a payment row.
       */
      // Fetched once, up front: credit, loyalty redemption AND loyalty earning
      // below all need the same row, and a second query would just be a second
      // chance for it to have changed underneath this transaction.
      const customer = dto.customerId
        ? await tx.query.customers.findFirst({ where: (t, { eq: e }) => e(t.id, dto.customerId!) })
        : null;
      if (dto.customerId && !customer) {
        throw new AppError(ERROR_CODES.CUSTOMER_NOT_FOUND, "Customer not found");
      }

      /**
       * Loyalty redemption funds the sale exactly like a payment does — it is
       * applied before any tender, and reduces what is left to pay in cash or
       * by card.
       *
       * Capped at the sale total rather than partially honoured: redeeming 300
       * points against a 2.00 basket would burn value the customer never
       * received, and there is no clean way to hand fractional points back.
       * The fix is asking for fewer points, not silently keeping the rest.
       */
      let redemptionValue = 0n;
      if (dto.redeemPoints) {
        if (!customer) {
          throw new AppError(
            ERROR_CODES.VALIDATION_FAILED,
            "Redeeming loyalty points needs a customer attached to the sale.",
          );
        }
        if (!settings.loyalty.enabled) {
          throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Loyalty points are not enabled.");
        }
        if (customer.loyaltyPoints < settings.loyalty.minimumRedeemable) {
          throw new AppError(
            ERROR_CODES.VALIDATION_FAILED,
            `${customer.name} needs at least ${settings.loyalty.minimumRedeemable} points before any can be redeemed. They have ${customer.loyaltyPoints}.`,
          );
        }
        if (dto.redeemPoints > customer.loyaltyPoints) {
          throw new AppError(
            ERROR_CODES.VALIDATION_FAILED,
            `${customer.name} only has ${customer.loyaltyPoints} points.`,
          );
        }

        redemptionValue = Money.multiplyByQuantity(
          Money.toMinor(String(settings.loyalty.redemptionValue)),
          dto.redeemPoints,
        );

        if (redemptionValue > totals.total) {
          throw new AppError(
            ERROR_CODES.VALIDATION_FAILED,
            `${dto.redeemPoints} points are worth ${Money.toDecimalString(redemptionValue, 2)}, more than the ${Money.toDecimalString(totals.total, 2)} owed. Redeem fewer points.`,
          );
        }
      }

      /**
       * `loyalty_points` is not a tender a terminal can claim — it is a
       * server-computed value from `redeemPoints`, backed by a ledger row and
       * a real deduction. Accepting it here would let any caller fabricate a
       * payment with no points ever spent.
       */
      if ((dto.payments ?? []).some((p) => p.method === "loyalty_points")) {
        throw new AppError(
          ERROR_CODES.VALIDATION_FAILED,
          "loyalty_points is not a tender. Use redeemPoints to spend loyalty points.",
        );
      }

      /**
       * Each tender is allocated against what is still owed, in order, and
       * only the allocated part is a payment. After the bill, a tender covers
       * the tip (restaurant only), and only cash can go further: the excess is
       * change from the drawer. A card charged past that is an overcharge, not
       * change, and is refused.
       */
      const tip = restaurant?.tip ?? 0n;

      // See cash-rounding.ts. Whether the bill is then paid in full is checked below.
      const cashRounding = cashRoundingFor(dto.cashRounding, dto.payments ?? []);
      const payable = Money.add(totals.total, cashRounding);

      const { allocations, change } = allocateTenders({
        owed: Money.max(Money.subtract(payable, redemptionValue), 0n),
        tip,
        tenders: (dto.payments ?? []).map((p) => ({ method: p.method, amount: Money.toMinor(String(p.amount)) })),
      });
      const paid = Money.add(redemptionValue, ...allocations.map((a) => a.applied));
      const due = Money.max(Money.subtract(payable, paid), 0n);

      if (cashRounding !== 0n && Money.isPositive(due)) {
        throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Cash rounding only applies to a bill paid in full.");
      }

      if (Money.isPositive(due)) {
        // Unpaid means it goes on an account, and a walk-in has none.
        if (!customer) {
          throw new AppError(
            ERROR_CODES.VALIDATION_FAILED,
            "A partly paid sale must be attached to a customer.",
          );
        }

        if (customer.creditOnHold) {
          throw new AppError(
            ERROR_CODES.CREDIT_LIMIT_EXCEEDED,
            `${customer.name} is on credit hold.`,
          );
        }

        /**
         * A supervisor may take a good customer past their limit, and the POS
         * already asked for that approval at the counter. Without honouring
         * the grant here the sale would be refused on push anyway, hours after
         * the manager said yes and the goods went out of the door.
         *
         * Grants only, not the caller's own permissions: holding
         * `customer:credit` is authority to APPROVE going over a limit, not a
         * standing exemption from every limit on every sale you ring up.
         */
        const creditApproved = hasPermission(
          OverrideGrantsService.permissionsWith([], approvals),
          "customer:credit",
        );

        if (settings.sales.enforceCreditLimit && !creditApproved) {
          const after = Money.add(Money.toMinor(customer.creditBalance), due);
          if (after > Money.toMinor(customer.creditLimit)) {
            throw new AppError(
              ERROR_CODES.CREDIT_LIMIT_EXCEEDED,
              `This would take ${customer.name} to ${Money.toDecimalString(after, 2)}, past their ${customer.creditLimit} limit.`,
              { limit: customer.creditLimit, balance: customer.creditBalance, due: Money.toDecimalString(due, 2) },
            );
          }
        }
      }

      // --- everything below WRITES ----------------------------------------

      const branch = await tx.query.branches.findFirst({
        where: (t, { eq: e }) => e(t.id, dto.branchId),
        columns: { code: true },
      });
      const year = new Date().getFullYear();
      const [seq] = await tx.execute<{ next_document_number: number }>(
        sql`SELECT next_document_number(${tenantId}::uuid, ${sequenceKey("sale", year, branch?.code ?? null)})`,
      );
      const saleNumber = formatDocumentNumber({
        kind: "sale",
        year,
        sequence: Number((seq as { next_document_number?: number })?.next_document_number ?? 1),
        ...(branch?.code ? { branchCode: branch.code } : {}),
      });

      const [sale] = await tx
        .insert(schema.sales)
        .values({
          tenantId,
          branchId: dto.branchId,
          saleNumber,
          customerId: dto.customerId ?? null,
          cashSessionId: dto.cashSessionId ?? null,
          source: dto.source ?? "pos",
          status: "completed",
          currency: settings.currency.base,
          taxMode: settings.tax.mode,
          subtotal: Money.toDecimalString(totals.subtotal, 4),
          discountAmount: Money.toDecimalString(totals.discountAmount, 4),
          taxAmount: Money.toDecimalString(totals.taxAmount, 4),
          total: Money.toDecimalString(totals.total, 4),
          paidAmount: Money.toDecimalString(paid, 4),
          dueAmount: Money.toDecimalString(due, 4),
          cashRounding: Money.toDecimalString(cashRounding, 4),
          createdBy: user.id,
          ...(dto.localId ? { localId: dto.localId } : {}),
          ...(user.deviceId ? { deviceId: user.deviceId } : {}),
          // The terminal's clock is what belongs on the receipt; createdAt is
          // when the server first saw it. On an offline sale they differ.
          ...(dto.occurredAt ? { occurredAt: new Date(dto.occurredAt) } : {}),
          ...(dto.notes ? { notes: dto.notes } : {}),
          ...(restaurant ? restaurantColumns(restaurant, totals, tip) : {}),
          ...(tab ? { tabId: tab.tabId } : {}),
        })
        .returning();

      if (!sale) throw new AppError(ERROR_CODES.INTERNAL_ERROR, "Could not create the sale");

      for (const [index, line] of lines.entries()) {
        const computed = totals.lines[index]!;

        const [item] = await tx
          .insert(schema.saleItems)
          .values({
            tenantId,
            saleId: sale.id,
            variantId: line.variantId,
            // Snapshotted: renaming a product must not rewrite last year's invoice.
            productName: line.variant.productName,
            variantName: line.variant.variantName,
            productSku: line.variant.sku,
            quantity: String(line.quantity),
            unitPrice: line.unitPrice,
            // Snapshotted for the receipt to say "1 carton" rather than the
            // 20 pieces that actually left the shelf — see the stock
            // deduction below, which is the one place that math happens.
            ...(line.unitId ? { unitId: line.unitId } : {}),
            unitConversionFactor: line.conversionFactor,
            discountPercent: line.discountPercent,
            discountAmount: Money.toDecimalString(computed.discount, 4),
            taxPercent: line.taxPercent,
            taxCategory: line.taxCategory,
            taxExemptionCode: line.taxExemptionCode,
            unitCode: line.unitCode,
            taxAmount: Money.toDecimalString(computed.tax, 4),
            lineSubtotal: Money.toDecimalString(computed.net, 4),
            total: Money.toDecimalString(computed.total, 4),
            // Margin must not shift when the next purchase order changes the
            // average cost, so it is captured here.
            ...(line.costPrice ? { costPrice: line.costPrice } : {}),
            // Set only when a manager's grant, not the cashier's own
            // permission, was what let this line sell below its floor.
            ...(line.floorPriceOverriddenBy
              ? { floorPriceOverriddenBy: line.floorPriceOverriddenBy }
              : {}),
            ...(restaurant?.lines[index]?.modifiers ? { modifiers: restaurant.lines[index]!.modifiers } : {}),
            ...(restaurant?.lines[index]?.kitchenNote ? { kitchenNote: restaurant.lines[index]!.kitchenNote } : {}),
            ...(tab?.itemIds[index] ? { tabItemId: tab.itemIds[index] } : {}),
            ...(kitchen?.[index] ? { components: kitchen[index]!.components } : {}),
            sortOrder: index,
          })
          .returning({ id: schema.saleItems.id });

        // Services and labour have no stock to move.
        if (line.variant.isStockTracked) {
          // Stock always moves in base units — sell 1 carton of 20 and 20
          // pieces leave the shelf, whatever the receipt says was sold.
          await this.stock.deductStock({
            tx,
            variantId: line.variantId,
            branchId: dto.branchId,
            quantity: Money.toDecimalString(
              Money.multiplyByQuantity(Money.toMinor(String(line.quantity)), line.conversionFactor),
              4,
            ),
            referenceType: "sale",
            referenceId: sale.id,
            ...(line.costPrice ? { unitCost: line.costPrice } : {}),
            ...(user.deviceId ? { deviceId: user.deviceId } : {}),
          });
        }

        // A dish is not on a shelf: what leaves stock is what went into it.
        const plan = kitchen?.[index];
        if (plan) {
          await moveComponents(this.stock, {
            tx,
            direction: "out",
            branchId: dto.branchId,
            components: plan.components,
            soldQuantity: Money.toDecimalString(Money.multiplyByQuantity(Money.toMinor(String(line.quantity)), line.conversionFactor), 4),
            referenceType: "sale",
            referenceId: sale.id,
            ...(user.deviceId ? { deviceId: user.deviceId } : {}),
          });
        }

        if (line.variant.trackSerial && item) {
          await this.serials.assignAtSale(tx, {
            branchId: dto.branchId,
            variantId: line.variantId,
            serials: line.serials ?? [],
            saleItemId: item.id,
          });
        }
      }

      /**
       * The redemption becomes its own payment row, method `loyalty_points`,
       * so a receipt and the tender-split report both show it as a distinct
       * funding source rather than folding it silently into cash.
       */
      if (Money.isPositive(redemptionValue)) {
        await tx.insert(schema.payments).values({
          tenantId,
          branchId: dto.branchId,
          saleId: sale.id,
          customerId: dto.customerId ?? null,
          cashSessionId: dto.cashSessionId ?? null,
          method: "loyalty_points",
          amount: Money.toDecimalString(redemptionValue, 4),
          currency: settings.currency.base,
          reference: `${dto.redeemPoints} points`,
          createdBy: user.id,
          ...(dto.occurredAt ? { occurredAt: new Date(dto.occurredAt) } : {}),
        });

        await tx.insert(schema.loyaltyTransactions).values({
          tenantId,
          customerId: dto.customerId!,
          points: -dto.redeemPoints!,
          type: "redeemed",
          referenceType: "sale",
          referenceId: sale.id,
          createdBy: user.id,
        });

        await tx
          .update(schema.customers)
          .set({ loyaltyPoints: sql`${schema.customers.loyaltyPoints} - ${dto.redeemPoints}` })
          .where(eq(schema.customers.id, dto.customerId!));
      }

      for (const [i, payment] of (dto.payments ?? []).entries()) {
        const { applied, tip: tipPart } = allocations[i]!;

        // A tender that lands entirely on already-settled value is not a
        // payment at all — recording a zero row would clutter every statement.
        // One that only carries a tip still is: it took money.
        if (!Money.isPositive(applied) && !Money.isPositive(tipPart)) continue;

        await tx.insert(schema.payments).values({
          tenantId,
          branchId: dto.branchId,
          saleId: sale.id,
          customerId: dto.customerId ?? null,
          cashSessionId: dto.cashSessionId ?? null,
          method: payment.method as PaymentMethod,
          amount: Money.toDecimalString(applied, 4),
          ...(Money.isPositive(tipPart) ? { tipAmount: Money.toDecimalString(tipPart, 4) } : {}),
          currency: settings.currency.base,
          ...(payment.reference ? { reference: payment.reference } : {}),
          createdBy: user.id,
          ...(dto.occurredAt ? { occurredAt: new Date(dto.occurredAt) } : {}),
        });
      }

      // The cached balance moves in the same transaction as the sale that
      // caused it, so the two can never disagree.
      if (Money.isPositive(due) && dto.customerId) {
        await tx
          .update(schema.customers)
          .set({
            creditBalance: sql`${schema.customers.creditBalance} + ${Money.toDecimalString(due, 4)}::numeric`,
          })
          .where(eq(schema.customers.id, dto.customerId));
      }

      /**
       * Earn points on what the sale actually took, spent points included —
       * a customer who redeemed part of the total is still a customer whose
       * business was worth having.
       *
       * Computed in BigInt throughout rather than converting to a float: the
       * rate and the total are both scaled by 10^4, so the product carries
       * 10^8 and has to come back down by the SAME factor before it is a
       * plain point count — the identical trap `divideByQuantity` exists for.
       */
      if (settings.loyalty.enabled && dto.customerId && !Money.isNegative(totals.total)) {
        const rateMinor = Money.toMinor(String(settings.loyalty.pointsPerCurrencyUnit));
        const pointsEarned = Number((totals.total * rateMinor) / (10_000n * 10_000n));

        if (pointsEarned > 0) {
          await tx.insert(schema.loyaltyTransactions).values({
            tenantId,
            customerId: dto.customerId,
            points: pointsEarned,
            type: "earned",
            referenceType: "sale",
            referenceId: sale.id,
            createdBy: user.id,
          });

          await tx
            .update(schema.customers)
            .set({ loyaltyPoints: sql`${schema.customers.loyaltyPoints} + ${pointsEarned}` })
            .where(eq(schema.customers.id, dto.customerId));
        }
      }

      // Queue the e-invoice in THIS transaction: an invoice that exists is an
      // invoice that gets reported, and one that rolls back never is. A
      // replayed push returned the original above and never reaches here.
      await this.einvoice.enqueueForSale(tx, sale.id);

      const settlementWarning = tab ? await finishTabSettlement(tx, tab, sale.id) : null;

      const created = await this.findById(sale.id, tx);
      return {
        ...(created as object),
        change: Money.toDecimalString(change, 2),
        ...(settlementWarning ? { settlementWarning } : {}),
      };
    });
  }

  /**
   * Undo a sale entirely — the document should not have existed at all.
   *
   * No linked row, unlike a return: `voidedAt`/`voidedBy`/`voidReason` sit
   * directly on the sale being voided (D15). Every line is restocked in full
   * and every payment is reversed automatically, mirrored from what was
   * actually taken — a void does not ask how to give the money back, because
   * nothing about the transaction is meant to be renegotiated, only erased.
   *
   * Refused once ANY line has a return against it: a sale that is already
   * partially returned is not "never should have happened", it is a real
   * transaction with a real adjustment on it, and `createReturn` is the tool
   * for the remainder.
   */
  async void(id: string, dto: VoidSaleDto): Promise<unknown> {
    const user = RequestContext.requireUser();

    return this.db.run(async (tx) => {
      const sale = await tx.query.sales.findFirst({
        where: (t, { eq: e }) => e(t.id, id),
      });
      if (!sale) throw new AppError(ERROR_CODES.NOT_FOUND, `Sale ${id} not found`);
      assertBranchInScope(sale.branchId);

      if (sale.status === "voided") {
        throw new AppError(ERROR_CODES.SALE_ALREADY_VOIDED, "This sale has already been voided.");
      }
      if (sale.returnOfSaleId) {
        throw new AppError(
          ERROR_CODES.VALIDATION_FAILED,
          "A return document cannot be voided. Void the original sale instead.",
        );
      }
      if (sale.status === "returned" || sale.status === "partially_returned") {
        throw new AppError(
          ERROR_CODES.SALE_ALREADY_RETURNED,
          "This sale already has returned lines. Void is only for a sale with nothing returned yet — use a return for what remains.",
        );
      }
      // Once an invoice has gone to the e-invoicing network it is a tax
      // document the authority holds: erasing it here would leave the two
      // disagreeing. It is corrected with a credit note instead.
      if (await this.einvoice.hasBeenSent(tx, id)) {
        throw new AppError(
          ERROR_CODES.EINVOICE_ALREADY_SENT,
          "This invoice has been sent to the e-invoicing network. Issue a credit note instead.",
        );
      }

      const items = await tx
        .select({
          id: schema.saleItems.id,
          variantId: schema.saleItems.variantId,
          quantity: schema.saleItems.quantity,
          unitConversionFactor: schema.saleItems.unitConversionFactor,
          isStockTracked: schema.products.isStockTracked,
          components: schema.saleItems.components,
        })
        .from(schema.saleItems)
        .innerJoin(schema.productVariants, eq(schema.saleItems.variantId, schema.productVariants.id))
        .innerJoin(schema.products, eq(schema.productVariants.productId, schema.products.id))
        .where(eq(schema.saleItems.saleId, id));

      for (const item of items) {
        // The ingredients the line used, as the sale recorded them: the recipe
        // may have changed since, and what went out is what comes back.
        if (item.components?.length) {
          await moveComponents(this.stock, {
            tx,
            direction: "in",
            branchId: sale.branchId,
            components: item.components,
            soldQuantity: Money.toDecimalString(Money.multiplyByQuantity(Money.toMinor(item.quantity), item.unitConversionFactor), 4),
            referenceType: "sale",
            referenceId: sale.id,
            ...(user.deviceId ? { deviceId: user.deviceId } : {}),
          });
        }
        if (!item.isStockTracked) continue;
        // The line may have been sold by the carton — stock moves in base
        // units regardless, the same conversion create() applied going out.
        await this.stock.addStock({
          tx,
          variantId: item.variantId,
          branchId: sale.branchId,
          quantity: Money.toDecimalString(
            Money.multiplyByQuantity(Money.toMinor(item.quantity), item.unitConversionFactor),
            4,
          ),
          referenceType: "sale",
          referenceId: sale.id,
          ...(user.deviceId ? { deviceId: user.deviceId } : {}),
        });
      }

      // Reverse exactly what was taken — not a fresh choice of tender, unlike
      // a return, because nothing here is being renegotiated.
      const payments = await tx
        .select()
        .from(schema.payments)
        .where(eq(schema.payments.saleId, id));

      for (const payment of payments) {
        await tx.insert(schema.payments).values({
          tenantId: sale.tenantId,
          branchId: sale.branchId,
          saleId: sale.id,
          customerId: sale.customerId,
          cashSessionId: payment.cashSessionId,
          method: payment.method,
          amount: Money.toDecimalString(Money.negate(Money.toMinor(payment.amount)), 4),
          // A tip taken with the payment goes back with it.
          ...(payment.tipAmount ? { tipAmount: Money.toDecimalString(Money.negate(Money.toMinor(payment.tipAmount)), 4) } : {}),
          currency: payment.currency,
          reference: payment.reference ? `Void: ${payment.reference}` : "Void",
          createdBy: user.id,
        });
      }

      // The credit this sale extended is withdrawn along with everything else.
      if (Money.isPositive(Money.toMinor(sale.dueAmount)) && sale.customerId) {
        await tx
          .update(schema.customers)
          .set({
            creditBalance: sql`${schema.customers.creditBalance} - ${sale.dueAmount}::numeric`,
          })
          .where(eq(schema.customers.id, sale.customerId));
      }

      await tx
        .update(schema.sales)
        .set({
          status: "voided",
          voidedAt: new Date(),
          voidedBy: user.id,
          voidReason: dto.reason,
          paidAmount: "0",
          dueAmount: "0",
        })
        .where(eq(schema.sales.id, id));

      // Nothing was sent (checked above): withdraw the queued e-invoice too.
      await this.einvoice.cancelForSale(tx, id, dto.reason);

      // Restaurant: what it paid for on an open bill is owed again.
      if (sale.tabId) await releaseTabSettlement(tx, id);

      this.logger.log({ saleId: id, voidedBy: user.id }, "Sale voided");
      return this.findById(id, tx);
    });
  }

  /**
   * A return: a NEW sale row, negative, pointing back at the original (D15).
   *
   * Refunded at the price and tax rate the line was ORIGINALLY sold at, never
   * today's — the same snapshot principle every document in this system
   * follows. `calculateDocument` computes it as a normal, POSITIVE document
   * (the shared engine has never been exercised with negative quantities, and
   * there is no need to start now); every stored figure is negated once, at
   * the point of writing, so the arithmetic itself stays identical to an
   * ordinary sale and only the sign convention differs.
   */
  async createReturn(dto: CreateReturnDto): Promise<unknown> {
    const tenantId = RequestContext.requireTenantId();
    const user = RequestContext.requireUser();

    return this.db.run(async (tx) => {
      if (dto.localId) {
        const existing = await tx.query.sales.findFirst({
          where: (t, { eq: e }) => e(t.localId, dto.localId!),
        });
        if (existing) return this.findById(existing.id, tx);
      }

      const original = await tx.query.sales.findFirst({
        where: (t, { eq: e }) => e(t.id, dto.originalSaleId),
      });
      if (!original) {
        throw new AppError(ERROR_CODES.NOT_FOUND, `Sale ${dto.originalSaleId} not found`);
      }
      assertBranchInScope(original.branchId);

      if (original.returnOfSaleId) {
        throw new AppError(
          ERROR_CODES.CANNOT_RETURN_A_RETURN,
          "A return document cannot itself be returned.",
        );
      }
      if (original.status === "voided") {
        throw new AppError(ERROR_CODES.SALE_ALREADY_VOIDED, "This sale was voided — there is nothing to return.");
      }

      const originalItems = await tx
        .select({
          id: schema.saleItems.id,
          variantId: schema.saleItems.variantId,
          productName: schema.saleItems.productName,
          variantName: schema.saleItems.variantName,
          productSku: schema.saleItems.productSku,
          quantity: schema.saleItems.quantity,
          unitPrice: schema.saleItems.unitPrice,
          discountPercent: schema.saleItems.discountPercent,
          taxPercent: schema.saleItems.taxPercent,
          taxCategory: schema.saleItems.taxCategory,
          taxExemptionCode: schema.saleItems.taxExemptionCode,
          unitCode: schema.saleItems.unitCode,
          returnedQuantity: schema.saleItems.returnedQuantity,
          components: schema.saleItems.components,
          costPrice: schema.saleItems.costPrice,
          unitId: schema.saleItems.unitId,
          unitConversionFactor: schema.saleItems.unitConversionFactor,
          isStockTracked: schema.products.isStockTracked,
        })
        .from(schema.saleItems)
        .innerJoin(schema.productVariants, eq(schema.saleItems.variantId, schema.productVariants.id))
        .innerJoin(schema.products, eq(schema.productVariants.productId, schema.products.id))
        .where(
          and(
            eq(schema.saleItems.saleId, dto.originalSaleId),
            inArray(schema.saleItems.id, dto.lines.map((l) => l.saleItemId)),
          ),
        );

      const byId = new Map(originalItems.map((item) => [item.id, item]));

      // --- validate every line before writing anything --------------------
      const lines = dto.lines.map((line) => {
        const original = byId.get(line.saleItemId);
        if (!original) {
          throw new AppError(
            ERROR_CODES.NOT_FOUND,
            `Sale item ${line.saleItemId} does not belong to this sale`,
          );
        }

        const remaining = Money.toMinor(original.quantity) - Money.toMinor(original.returnedQuantity);
        const requested = Money.toMinor(String(line.quantity));
        if (requested > remaining) {
          throw new AppError(
            ERROR_CODES.RETURN_QUANTITY_EXCEEDS_REMAINING,
            `${original.productName} — only ${Money.toDecimalString(remaining, 2)} left to return on this line.`,
            { line: original.productSku, requested: line.quantity, remaining: Money.toDecimalString(remaining, 2) },
          );
        }

        return { ...line, original };
      });

      const settings = await tx.query.tenants
        .findFirst({ columns: { settings: true } })
        .then((t) => resolveTenantSettings(t?.settings));

      // A POSITIVE document — "what is being taken back" — computed exactly
      // like a sale, at the ORIGINAL line's own snapshot price and tax. A
      // restaurant bill's service charge comes back in proportion: the same
      // percentage, on what is returned, taxed as it was charged.
      const serviceCharge = original.serviceChargePercent
        ? {
            code: SERVICE_CHARGE_CODE,
            percent: original.serviceChargePercent,
            taxPercent: original.serviceChargeTaxPercent ?? "0",
            taxCategory: original.serviceChargeTaxCategory ?? "O",
          }
        : null;
      const totals = calculateDocument({
        taxMode: settings.tax.mode,
        decimals: settings.currency.decimals,
        ...(serviceCharge ? { charges: [serviceCharge] } : {}),
        lines: lines.map((l) => ({
          quantity: String(l.quantity),
          unitPrice: l.original.unitPrice,
          discountPercent: l.original.discountPercent,
          taxPercent: l.original.taxPercent,
          taxCategory: l.original.taxCategory,
        })),
      });

      const credit = resolveCreditNote({ reason: dto.reason, reasonNote: dto.reasonNote });

      const branch = await tx.query.branches.findFirst({
        where: (t, { eq: e }) => e(t.id, original!.branchId),
        columns: { code: true },
      });
      const year = new Date().getFullYear();
      // A return is a TAX CREDIT NOTE: its own CRN series, never an INV number
      // with a minus sign. (Returns issued before this existed keep the INV
      // numbers they were given — numbers are never rewritten.)
      const [seq] = await tx.execute<{ next_document_number: number }>(
        sql`SELECT next_document_number(${tenantId}::uuid, ${sequenceKey("credit_note", year, branch?.code ?? null)})`,
      );
      const returnNumber = formatDocumentNumber({
        kind: "credit_note",
        year,
        sequence: Number((seq as { next_document_number?: number })?.next_document_number ?? 1),
        ...(branch?.code ? { branchCode: branch.code } : {}),
      });

      const [returnSale] = await tx
        .insert(schema.sales)
        .values({
          tenantId,
          branchId: original!.branchId,
          saleNumber: returnNumber,
          customerId: original!.customerId,
          cashSessionId: dto.cashSessionId ?? null,
          source: "pos",
          status: "completed",
          returnOfSaleId: original!.id,
          ...(serviceCharge && totals.charges[0]
            ? {
                orderType: original!.orderType,
                serviceChargePercent: serviceCharge.percent,
                serviceChargeAmount: Money.toDecimalString(Money.negate(totals.charges[0].net), 4),
                serviceChargeTax: Money.toDecimalString(Money.negate(totals.charges[0].tax), 4),
                serviceChargeTaxPercent: serviceCharge.taxPercent,
                serviceChargeTaxCategory: serviceCharge.taxCategory,
              }
            : {}),
          currency: original!.currency,
          taxMode: original!.taxMode,
          subtotal: Money.toDecimalString(Money.negate(totals.subtotal), 4),
          discountAmount: Money.toDecimalString(Money.negate(totals.discountAmount), 4),
          taxAmount: Money.toDecimalString(Money.negate(totals.taxAmount), 4),
          total: Money.toDecimalString(Money.negate(totals.total), 4),
          paidAmount: "0",
          dueAmount: "0",
          createdBy: user.id,
          ...(dto.localId ? { localId: dto.localId } : {}),
          ...(user.deviceId ? { deviceId: user.deviceId } : {}),
          ...(dto.occurredAt ? { occurredAt: new Date(dto.occurredAt) } : {}),
          creditReason: credit.code,
          ...(credit.note ? { creditReasonNote: credit.note, notes: credit.note } : {}),
        })
        .returning();

      if (!returnSale) throw new AppError(ERROR_CODES.INTERNAL_ERROR, "Could not create the return");

      for (const [index, line] of lines.entries()) {
        const computed = totals.lines[index]!;

        await tx.insert(schema.saleItems).values({
          tenantId,
          saleId: returnSale.id,
          variantId: line.original.variantId,
          productName: line.original.productName,
          variantName: line.original.variantName,
          productSku: line.original.productSku,
          quantity: String(-line.quantity),
          unitPrice: line.original.unitPrice,
          // Same packaging the original line was sold in — a return of "1
          // carton" must read back as one, not silently become 1 piece.
          ...(line.original.unitId ? { unitId: line.original.unitId } : {}),
          unitConversionFactor: line.original.unitConversionFactor,
          discountPercent: line.original.discountPercent,
          discountAmount: Money.toDecimalString(Money.negate(computed.discount), 4),
          taxPercent: line.original.taxPercent,
          // The ORIGINAL line's VAT treatment and unit, not today's.
          taxCategory: line.original.taxCategory,
          taxExemptionCode: line.original.taxExemptionCode,
          unitCode: line.original.unitCode,
          taxAmount: Money.toDecimalString(Money.negate(computed.tax), 4),
          lineSubtotal: Money.toDecimalString(Money.negate(computed.net), 4),
          total: Money.toDecimalString(Money.negate(computed.total), 4),
          ...(line.original.costPrice ? { costPrice: line.original.costPrice } : {}),
          returnDisposition: line.disposition,
          sortOrder: index,
        });

        await tx
          .update(schema.saleItems)
          .set({
            returnedQuantity: sql`${schema.saleItems.returnedQuantity} + ${String(line.quantity)}::numeric`,
          })
          .where(eq(schema.saleItems.id, line.saleItemId));

        // A dish sent back untouched: its ingredients go back at what they cost.
        if (line.disposition === "restock" && line.original.components?.length) {
          await moveComponents(this.stock, {
            tx,
            direction: "in",
            branchId: original!.branchId,
            components: line.original.components,
            soldQuantity: Money.toDecimalString(
              Money.multiplyByQuantity(Money.toMinor(String(line.quantity)), line.original.unitConversionFactor),
              4,
            ),
            referenceType: "sale",
            referenceId: returnSale.id,
            withCost: true,
            ...(user.deviceId ? { deviceId: user.deviceId } : {}),
          });
        }

        if (line.disposition === "restock" && line.original.isStockTracked) {
          // Base units, same conversion the original sale deducted by.
          await this.stock.addStock({
            tx,
            variantId: line.original.variantId,
            branchId: original!.branchId,
            quantity: Money.toDecimalString(
              Money.multiplyByQuantity(
                Money.toMinor(String(line.quantity)),
                line.original.unitConversionFactor,
              ),
              4,
            ),
            referenceType: "sale",
            referenceId: returnSale.id,
            ...(line.original.costPrice ? { unitCost: line.original.costPrice } : {}),
            ...(user.deviceId ? { deviceId: user.deviceId } : {}),
          });
        }
      }

      // Every line now fully accounted for -> the ORIGINAL becomes "returned";
      // some but not all -> "partially_returned". Read back rather than
      // computed in memory, so a return that only touches SOME lines still
      // sees the true state of lines this call did not just update.
      const allItems = await tx
        .select({ quantity: schema.saleItems.quantity, returnedQuantity: schema.saleItems.returnedQuantity })
        .from(schema.saleItems)
        .where(eq(schema.saleItems.saleId, dto.originalSaleId));

      const fullyReturned = allItems.every(
        (i) => Money.toMinor(i.returnedQuantity) >= Money.toMinor(i.quantity),
      );
      const anyReturned = allItems.some((i) => Money.isPositive(Money.toMinor(i.returnedQuantity)));

      await tx
        .update(schema.sales)
        .set({ status: fullyReturned ? "returned" : anyReturned ? "partially_returned" : original!.status })
        .where(eq(schema.sales.id, dto.originalSaleId));

      // --- refund: a negative payment per tender, same as create() -------
      const refundTotal = dto.refunds.reduce(
        (sum, r) => Money.add(sum, Money.toMinor(String(r.amount))),
        0n,
      );
      if (refundTotal > totals.total) {
        throw new AppError(
          ERROR_CODES.VALIDATION_FAILED,
          `Refunding ${Money.toDecimalString(refundTotal, 2)} against a return worth ${Money.toDecimalString(totals.total, 2)}.`,
        );
      }

      for (const refund of dto.refunds) {
        const amount = Money.toMinor(String(refund.amount));
        if (!Money.isPositive(amount)) continue;

        await tx.insert(schema.payments).values({
          tenantId,
          branchId: original!.branchId,
          saleId: returnSale.id,
          customerId: original!.customerId,
          cashSessionId: dto.cashSessionId ?? null,
          method: refund.method as PaymentMethod,
          amount: Money.toDecimalString(Money.negate(amount), 4),
          currency: original!.currency,
          ...(refund.reference ? { reference: refund.reference } : {}),
          createdBy: user.id,
          ...(dto.occurredAt ? { occurredAt: new Date(dto.occurredAt) } : {}),
        });
      }

      // Whatever the refund did not cover reduces what the customer owes —
      // the same balance a sale's own unpaid remainder increases.
      const uncovered = Money.subtract(totals.total, refundTotal);
      if (Money.isPositive(uncovered)) {
        // A walk-in has no account for the shortfall to land in — same rule
        // create() enforces for an unpaid sale, mirrored here so an
        // uncovered refund cannot go untracked. An exchange is exactly the
        // case this exists for: the return is left uncovered on purpose,
        // to be absorbed by the new sale, and that bridge only exists
        // through a customer's credit balance.
        if (!original!.customerId) {
          throw new AppError(
            ERROR_CODES.VALIDATION_FAILED,
            "A return not fully refunded in cash must be attached to a customer.",
          );
        }
        await tx
          .update(schema.customers)
          .set({
            creditBalance: sql`${schema.customers.creditBalance} - ${Money.toDecimalString(uncovered, 4)}::numeric`,
          })
          .where(eq(schema.customers.id, original!.customerId));
      }

      // The credit note joins the e-invoicing queue in the same transaction.
      await this.einvoice.enqueueForSale(tx, returnSale.id);

      this.logger.log(
        { originalSaleId: dto.originalSaleId, returnSaleId: returnSale.id },
        "Return recorded",
      );
      return this.findById(returnSale.id, tx);
    });
  }

  async findById(
    id: string,
    existingTx?: Parameters<Parameters<TenantDatabase["run"]>[0]>[0],
  ): Promise<unknown> {
    const read = async (tx: Parameters<Parameters<TenantDatabase["run"]>[0]>[0]) => {
      const sale = await tx.query.sales.findFirst({
        where: (t, { eq: e }) => e(t.id, id),
      });
      if (!sale) throw new AppError(ERROR_CODES.NOT_FOUND, `Sale ${id} not found`);
      assertBranchInScope(sale.branchId);

      const [items, payments] = await Promise.all([
        tx
          .select()
          .from(schema.saleItems)
          .where(eq(schema.saleItems.saleId, id))
          .orderBy(schema.saleItems.sortOrder),
        tx.select().from(schema.payments).where(eq(schema.payments.saleId, id)),
      ]);

      const canViewCost = RequestContext.get()?.user?.abac.canViewCost ?? false;

      const [einvoice, original] = await Promise.all([
        tx
          .select({
            id: schema.einvoiceDocuments.id,
            status: schema.einvoiceDocuments.status,
            uuid: schema.einvoiceDocuments.uuid,
          })
          .from(schema.einvoiceDocuments)
          .where(eq(schema.einvoiceDocuments.saleId, id))
          .limit(1),
        sale.returnOfSaleId
          ? tx
              .select({ saleNumber: schema.sales.saleNumber, occurredAt: schema.sales.occurredAt })
              .from(schema.sales)
              .where(eq(schema.sales.id, sale.returnOfSaleId))
              .limit(1)
          : Promise.resolve([]),
      ]);

      return {
        ...sale,
        // An invoice, or the credit note a return is. Derived, not stored: a
        // return IS a credit note, and historic returns (numbered INV) are
        // credit notes in every way that matters to a reader.
        documentType: sale.returnOfSaleId ? ("credit_note" as const) : ("invoice" as const),
        originalSaleNumber: original[0]?.saleNumber ?? null,
        originalSaleDate: original[0]?.occurredAt ?? null,
        einvoice: einvoice[0] ?? null,
        items: items.map(({ costPrice, ...item }) =>
          canViewCost ? { ...item, costPrice } : item,
        ),
        payments,
      };
    };

    return existingTx ? read(existingTx) : this.db.run(read);
  }

  /**
   * The sale as a downloadable A4 tax invoice.
   *
   * Gathers more than `findById` does — the issuing business, the branch, the
   * customer's own TRN — because those are what make the document a tax
   * invoice rather than a receipt. Cost price is never gathered at all: this
   * file is handed to the customer, and `findById`'s `canViewCost` filter
   * would be the only thing standing between margin data and a PDF sitting
   * in somebody's downloads folder.
   *
   * Returns the bytes and a filename; the controller decides the transport.
   */
  async invoicePdf(id: string): Promise<{ filename: string; body: Buffer }> {
    const data = await this.db.run(async (tx) => {
      const sale = await tx.query.sales.findFirst({
        where: (t, { eq: e }) => e(t.id, id),
      });
      if (!sale) throw new AppError(ERROR_CODES.NOT_FOUND, `Sale ${id} not found`);
      // The same branch scoping every other read obeys — an invoice is a
      // document about one shop's takings.
      assertBranchInScope(sale.branchId);

      const [items, tenant, branch, customer, cashier] = await Promise.all([
        tx
          .select()
          .from(schema.saleItems)
          .where(eq(schema.saleItems.saleId, id))
          .orderBy(schema.saleItems.sortOrder),
        // Payments are deliberately not read: the invoice layout no longer
        // prints a tender breakdown, and `sale.dueAmount` already carries
        // the only figure the paper needs.
        tx.query.tenants.findFirst({ columns: { name: true, settings: true } }),
        tx.query.branches.findFirst({
          where: (t, { eq: e }) => e(t.id, sale.branchId),
          columns: { name: true },
        }),
        sale.customerId
          ? tx.query.customers.findFirst({
              where: (t, { eq: e }) => e(t.id, sale.customerId!),
              columns: { name: true, company: true, phone: true, trn: true, address: true },
            })
          : Promise.resolve(undefined),
        sale.createdBy
          ? tx.query.users.findFirst({
              where: (t, { eq: e }) => e(t.id, sale.createdBy!),
              columns: { name: true },
            })
          : Promise.resolve(undefined),
      ]);

      const settings = resolveTenantSettings(tenant?.settings);

      // A credit note names the invoice it corrects; a document that was
      // reported as an e-invoice carries its id on the paper copy.
      const [original, einvoice] = await Promise.all([
        sale.returnOfSaleId
          ? tx.query.sales.findFirst({
              where: (t, { eq: e }) => e(t.id, sale.returnOfSaleId!),
              columns: { saleNumber: true, occurredAt: true },
            })
          : Promise.resolve(undefined),
        tx.query.einvoiceDocuments.findFirst({
          where: (t, { eq: e }) => e(t.saleId, id),
          columns: { uuid: true, status: true },
        }),
      ]);

      return { sale, items, tenant, settings, branch, customer, cashier, original, einvoice };
    });

    const { sale, items, tenant, settings, branch, customer, cashier, original, einvoice } = data;

    const body = await renderInvoicePdf({
      business: {
        legalName: settings.legalName ?? tenant?.name ?? "",
        trn: settings.trn ?? null,
        phone: settings.phone ?? null,
        email: settings.email ?? null,
        addressLines: settings.addressLines ?? [],
      },
      branchName: branch?.name ?? null,
      saleNumber: sale.saleNumber,
      occurredAt: sale.occurredAt,
      // The document's own currency, not the books': a foreign-currency
      // invoice must say so (and state its VAT in the books' currency).
      currency: sale.currency,
      baseCurrency: settings.currency.base,
      exchangeRate: sale.exchangeRate,
      taxLabel: settings.tax.label,
      timezone: settings.locale.timezone,
      documentType: sale.returnOfSaleId ? "credit_note" : "invoice",
      ...(sale.returnOfSaleId && original
        ? {
            creditNote: {
              againstNumber: original.saleNumber,
              againstDate: original.occurredAt,
              reason: sale.creditReason,
              note: sale.creditReasonNote,
            },
          }
        : {}),
      ...(einvoice ? { einvoice: { uuid: einvoice.uuid, status: einvoice.status } } : {}),
      customer: customer
        ? {
            name: customer.name,
            company: customer.company,
            phone: customer.phone,
            trn: customer.trn,
            address: customer.address,
          }
        : null,
      cashierName: cashier?.name ?? null,
      lines: items.map((item) => ({
        productName: item.productName,
        variantName: item.variantName,
        productSku: item.productSku,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        discountPercent: item.discountPercent,
        taxPercent: item.taxPercent,
        // Both stored per line at sale time, so the invoice's own columns add
        // up to its totals without this recomputing tax and risking a penny
        // of disagreement with the sale it is describing.
        lineSubtotal: item.lineSubtotal,
        taxAmount: item.taxAmount,
        total: item.total,
        taxCategory: item.taxCategory,
        taxExemptionCode: item.taxExemptionCode,
      })),
      subtotal: sale.subtotal,
      discountAmount: sale.discountAmount,
      taxAmount: sale.taxAmount,
      total: sale.total,
      paidAmount: sale.paidAmount,
      dueAmount: sale.dueAmount,
      voided: sale.voidedAt !== null,
      notes: sale.notes,
      ...(sale.serviceChargeAmount
        ? {
            serviceCharge: {
              percent: sale.serviceChargePercent,
              net: sale.serviceChargeAmount,
              tax: sale.serviceChargeTax ?? "0",
              taxPercent: sale.serviceChargeTaxPercent ?? "0",
              taxCategory: sale.serviceChargeTaxCategory ?? "O",
            },
          }
        : {}),
    });

    // The invoice number, not the uuid — this lands in somebody's downloads
    // folder and has to be findable there a year later.
    return { filename: `${sale.saleNumber}.pdf`, body };
  }

  /**
   * The WHERE for a sales list, shared by the page and the export so the two
   * can never disagree about which sales a filter means.
   */
  private salesWhere(query: Omit<ListSalesDto, "page" | "limit">, timeZone: string) {
    const term = containsPattern(query.q);
    if (query.branchId) assertBranchInScope(query.branchId);

    // The UI's default call names no branch. Unfiltered, that returned every
    // sale in the business — takings, customers and cashier names included —
    // to anybody with `sale:read` at one shop.
    const scope = branchScope();

    return and(
      scope ? inArray(schema.sales.branchId, scope) : undefined,
      query.branchId ? eq(schema.sales.branchId, query.branchId) : undefined,
      query.customerId ? eq(schema.sales.customerId, query.customerId) : undefined,
      query.cashSessionId ? eq(schema.sales.cashSessionId, query.cashSessionId) : undefined,
      localDateRange(schema.sales.occurredAt, query, timeZone),
      query.status ? eq(schema.sales.status, query.status) : undefined,
      query.kind === "sale"
        ? isNull(schema.sales.returnOfSaleId)
        : query.kind === "return"
          ? isNotNull(schema.sales.returnOfSaleId)
          : undefined,
      term
        ? or(
            ilike(schema.sales.saleNumber, term),
            ilike(schema.customers.name, term),
            ilike(schema.branches.name, term),
            ilike(schema.branches.code, term),
          )
        : undefined,
    );
  }

  private async tenantSettings(tx: Transaction) {
    const tenant = await tx.query.tenants.findFirst({ columns: { settings: true } });
    return resolveTenantSettings(tenant?.settings);
  }

  async list(query: ListSalesDto): Promise<unknown> {
    const offset = (query.page - 1) * query.limit;

    return this.db.run(async (tx) => {
      const settings = await this.tenantSettings(tx);
      const where = this.salesWhere(query, settings.locale.timezone);

      const sortColumn = {
        occurredAt: schema.sales.occurredAt,
        saleNumber: schema.sales.saleNumber,
        total: schema.sales.total,
      }[query.sortBy];

      // Same joins as the page itself: the search reaches into customer and
      // branch names, so a count without them would count the wrong rows.
      const [counted] = await tx
        .select({ value: count() })
        .from(schema.sales)
        .innerJoin(schema.branches, eq(schema.sales.branchId, schema.branches.id))
        .leftJoin(schema.customers, eq(schema.sales.customerId, schema.customers.id))
        .where(where);
      const total = counted?.value ?? 0;

      const items = await tx
        .select({
          id: schema.sales.id,
          saleNumber: schema.sales.saleNumber,
          occurredAt: schema.sales.occurredAt,
          subtotal: schema.sales.subtotal,
          taxAmount: schema.sales.taxAmount,
          total: schema.sales.total,
          paidAmount: schema.sales.paidAmount,
          dueAmount: schema.sales.dueAmount,
          status: schema.sales.status,
          returnOfSaleId: schema.sales.returnOfSaleId,
          creditReason: schema.sales.creditReason,
          einvoiceId: schema.einvoiceDocuments.id,
          einvoiceStatus: schema.einvoiceDocuments.status,
          einvoiceUuid: schema.einvoiceDocuments.uuid,
          branchName: schema.branches.name,
          branchCode: schema.branches.code,
          customerName: schema.customers.name,
          cashierName: schema.users.name,
          // Distinct tender types, so the list can say "split" without
          // shipping every payment row for every sale on the page.
          paymentMethods: sql<string[]>`coalesce((
            select array_agg(distinct ${schema.payments.method})
            from ${schema.payments}
            where ${schema.payments.saleId} = ${schema.sales.id}
          ), '{}')`,
        })
        .from(schema.sales)
        .innerJoin(schema.branches, eq(schema.sales.branchId, schema.branches.id))
        .leftJoin(schema.customers, eq(schema.sales.customerId, schema.customers.id))
        .leftJoin(schema.users, eq(schema.sales.createdBy, schema.users.id))
        .leftJoin(schema.einvoiceDocuments, eq(schema.einvoiceDocuments.saleId, schema.sales.id))
        .where(where)
        .orderBy(
          query.sortOrder === "asc" ? asc(sortColumn) : desc(sortColumn),
          // A tiebreak, or two sales at the same instant swap places between
          // pages and one of them is never seen.
          desc(schema.sales.id),
        )
        .limit(query.limit)
        .offset(offset);

      const rows = items.map(({ einvoiceId, einvoiceStatus, einvoiceUuid, ...row }) => ({
        ...row,
        documentType: row.returnOfSaleId ? ("credit_note" as const) : ("invoice" as const),
        einvoice: einvoiceId ? { id: einvoiceId, status: einvoiceStatus!, uuid: einvoiceUuid! } : null,
      }));

      const totalPages = Math.max(1, Math.ceil(total / query.limit));
      return {
        items: rows,
        meta: {
          page: query.page,
          limit: query.limit,
          total,
          totalPages,
          hasNext: query.page < totalPages,
          hasPrev: query.page > 1,
        },
      };
    });
  }

  /**
   * Every sale the list's filter matches — not one page — for an accountant.
   * One row per document, with the customer's TRN for the VAT return; Excel
   * also gets the lines, which a CSV has no second sheet for.
   */
  async exportRows(query: ExportSalesDto): Promise<{ timeZone: string; taxLabel: string; currency: string; sheets: ExportSheet<any>[] }> {
    return this.db.run(async (tx) => {
      const settings = await this.tenantSettings(tx);
      const where = this.salesWhere(query, settings.locale.timezone);

      const [counted] = await tx
        .select({ value: count() })
        .from(schema.sales)
        .innerJoin(schema.branches, eq(schema.sales.branchId, schema.branches.id))
        .leftJoin(schema.customers, eq(schema.sales.customerId, schema.customers.id))
        .where(where);
      assertExportSize(counted?.value ?? 0);

      const sortColumn = {
        occurredAt: schema.sales.occurredAt,
        saleNumber: schema.sales.saleNumber,
        total: schema.sales.total,
      }[query.sortBy];

      const sales = await tx
        .select({
          occurredAt: schema.sales.occurredAt,
          saleNumber: schema.sales.saleNumber,
          returnOfSaleId: schema.sales.returnOfSaleId,
          branchCode: schema.branches.code,
          branchName: schema.branches.name,
          customerName: schema.customers.name,
          customerTrn: schema.customers.trn,
          paymentMethods: sql<string[]>`coalesce((
            select array_agg(distinct ${schema.payments.method} order by ${schema.payments.method})
            from ${schema.payments}
            where ${schema.payments.saleId} = ${schema.sales.id}
          ), '{}')`,
          subtotal: schema.sales.subtotal,
          discountAmount: schema.sales.discountAmount,
          taxAmount: schema.sales.taxAmount,
          total: schema.sales.total,
          paidAmount: schema.sales.paidAmount,
          dueAmount: schema.sales.dueAmount,
          status: schema.sales.status,
          creditReason: schema.sales.creditReason,
          einvoiceStatus: schema.einvoiceDocuments.status,
        })
        .from(schema.sales)
        .innerJoin(schema.branches, eq(schema.sales.branchId, schema.branches.id))
        .leftJoin(schema.customers, eq(schema.sales.customerId, schema.customers.id))
        .leftJoin(schema.einvoiceDocuments, eq(schema.einvoiceDocuments.saleId, schema.sales.id))
        .where(where)
        .orderBy(
          query.sortOrder === "asc" ? asc(sortColumn) : desc(sortColumn),
          desc(schema.sales.id),
        );

      const tax = settings.tax.label;
      const sheets: ExportSheet<any>[] = [
        {
          name: "Sales",
          rows: sales,
          columns: [
            { header: "Date", kind: "datetime", value: (r: (typeof sales)[number]) => r.occurredAt, width: 18 },
            { header: "Invoice No", value: (r: (typeof sales)[number]) => r.saleNumber, width: 22 },
            { header: "Type", value: (r: (typeof sales)[number]) => (r.returnOfSaleId ? "Credit note" : "Invoice") },
            {
              header: "Credit note reason",
              value: (r: (typeof sales)[number]) => (r.creditReason ? CREDIT_NOTE_REASON_LABELS[r.creditReason] : ""),
              width: 24,
            },
            { header: "E-invoice", value: (r: (typeof sales)[number]) => r.einvoiceStatus ?? "" },
            { header: "Branch", value: (r: (typeof sales)[number]) => r.branchCode },
            { header: "Customer", value: (r: (typeof sales)[number]) => r.customerName ?? "Walk-in", width: 28 },
            { header: "Customer TRN", value: (r: (typeof sales)[number]) => r.customerTrn, width: 18 },
            { header: "Payment", value: (r: (typeof sales)[number]) => (r.paymentMethods.length ? r.paymentMethods.join(" + ") : "on account") },
            { header: `Subtotal (${settings.currency.base})`, kind: "money", value: (r: (typeof sales)[number]) => r.subtotal },
            { header: `Discount (${settings.currency.base})`, kind: "money", value: (r: (typeof sales)[number]) => r.discountAmount },
            { header: `${tax} (${settings.currency.base})`, kind: "money", value: (r: (typeof sales)[number]) => r.taxAmount },
            { header: `Total (${settings.currency.base})`, kind: "money", value: (r: (typeof sales)[number]) => r.total },
            { header: `Paid (${settings.currency.base})`, kind: "money", value: (r: (typeof sales)[number]) => r.paidAmount },
            { header: `Due (${settings.currency.base})`, kind: "money", value: (r: (typeof sales)[number]) => r.dueAmount },
            { header: "Status", value: (r: (typeof sales)[number]) => r.status },
          ],
        },
      ];

      if (query.format === "xlsx") {
        const [lineCount] = await tx
          .select({ value: count() })
          .from(schema.saleItems)
          .innerJoin(schema.sales, eq(schema.saleItems.saleId, schema.sales.id))
          .innerJoin(schema.branches, eq(schema.sales.branchId, schema.branches.id))
          .leftJoin(schema.customers, eq(schema.sales.customerId, schema.customers.id))
          .where(where);
        assertExportSize(lineCount?.value ?? 0);

        const lines = await tx
          .select({
            occurredAt: schema.sales.occurredAt,
            saleNumber: schema.sales.saleNumber,
            branchCode: schema.branches.code,
            sku: schema.saleItems.productSku,
            product: schema.saleItems.productName,
            quantity: schema.saleItems.quantity,
            unitPrice: schema.saleItems.unitPrice,
            discountPercent: schema.saleItems.discountPercent,
            lineSubtotal: schema.saleItems.lineSubtotal,
            taxPercent: schema.saleItems.taxPercent,
            taxCategory: schema.saleItems.taxCategory,
            taxAmount: schema.saleItems.taxAmount,
            total: schema.saleItems.total,
          })
          .from(schema.saleItems)
          .innerJoin(schema.sales, eq(schema.saleItems.saleId, schema.sales.id))
          .innerJoin(schema.branches, eq(schema.sales.branchId, schema.branches.id))
          .leftJoin(schema.customers, eq(schema.sales.customerId, schema.customers.id))
          .where(where)
          .orderBy(
            query.sortOrder === "asc" ? asc(sortColumn) : desc(sortColumn),
            desc(schema.sales.id),
            asc(schema.saleItems.sortOrder),
          );

        type Line = (typeof lines)[number];
        sheets.push({
          name: "Lines",
          rows: lines,
          columns: [
            { header: "Date", kind: "datetime", value: (r: Line) => r.occurredAt, width: 18 },
            { header: "Invoice No", value: (r: Line) => r.saleNumber, width: 22 },
            { header: "Branch", value: (r: Line) => r.branchCode },
            { header: "SKU", value: (r: Line) => r.sku, width: 18 },
            { header: "Product", value: (r: Line) => r.product, width: 36 },
            { header: "Qty", kind: "quantity", value: (r: Line) => r.quantity },
            { header: "Unit Price", kind: "money", value: (r: Line) => r.unitPrice },
            { header: "Discount %", kind: "quantity", value: (r: Line) => r.discountPercent },
            { header: "Net", kind: "money", value: (r: Line) => r.lineSubtotal },
            { header: `${tax} %`, kind: "quantity", value: (r: Line) => r.taxPercent },
            { header: `${tax} category`, value: (r: Line) => r.taxCategory },
            { header: tax, kind: "money", value: (r: Line) => r.taxAmount },
            { header: "Total", kind: "money", value: (r: Line) => r.total },
          ],
        });
      }

      return { timeZone: settings.locale.timezone, taxLabel: tax, currency: settings.currency.base, sheets };
    });
  }
}

/** The restaurant columns of a sale row, from the module's plan and the computed totals. */
function restaurantColumns(
  restaurant: NonNullable<Awaited<ReturnType<typeof prepareRestaurantSale>>>,
  totals: ReturnType<typeof calculateDocument>,
  tip: bigint,
) {
  const charge = totals.charges.find((c) => c.code === SERVICE_CHARGE_CODE);
  return {
    orderType: restaurant.sale.orderType,
    orderNumber: restaurant.sale.orderNumber,
    covers: restaurant.sale.covers,
    serviceChargePercent: restaurant.sale.serviceChargePercent !== null ? String(restaurant.sale.serviceChargePercent) : null,
    serviceChargeAmount: charge ? Money.toDecimalString(charge.net, 4) : null,
    serviceChargeTax: charge ? Money.toDecimalString(charge.tax, 4) : null,
    serviceChargeTaxPercent: restaurant.sale.serviceChargeTaxPercent,
    serviceChargeTaxCategory: restaurant.sale.serviceChargeTaxCategory,
    tipAmount: Money.isPositive(tip) ? Money.toDecimalString(tip, 4) : null,
  };
}
