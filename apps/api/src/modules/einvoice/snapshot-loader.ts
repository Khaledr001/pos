import { eq, schema, type Sale, type Transaction } from "@devsfleet/db";
import { Money } from "@devsfleet/shared-utils";
import type { EinvoiceDocType } from "@devsfleet/shared-types";
import { buildSnapshot, type SnapshotSource } from "./pint-ae/snapshot.js";
import type { EinvoiceSnapshot } from "./pint-ae/snapshot-types.js";

type DocumentRef = { saleId: string; uuid: string; docType: EinvoiceDocType };

/** Reads everything a document is built from, as the rows stand NOW. Frozen into the snapshot only once the document is sent. */
export async function loadSnapshotSource(tx: Transaction, doc: DocumentRef): Promise<SnapshotSource | null> {
  const sale = await tx.query.sales.findFirst({ where: (t, { eq: e }) => e(t.id, doc.saleId) });
  if (!sale) return null;

  const [items, payments, tenant, customer, original] = await Promise.all([
    tx.select().from(schema.saleItems).where(eq(schema.saleItems.saleId, sale.id)).orderBy(schema.saleItems.sortOrder),
    tx.select({ method: schema.payments.method, amount: schema.payments.amount }).from(schema.payments).where(eq(schema.payments.saleId, sale.id)),
    tx.query.tenants.findFirst({ columns: { name: true, settings: true } }),
    sale.customerId ? tx.query.customers.findFirst({ where: (t, { eq: e }) => e(t.id, sale.customerId!) }) : Promise.resolve(undefined),
    sale.returnOfSaleId
      ? tx.query.sales.findFirst({ where: (t, { eq: e }) => e(t.id, sale.returnOfSaleId!), columns: { saleNumber: true, occurredAt: true } })
      : Promise.resolve(undefined),
  ]);
  if (!tenant) return null;

  return {
    docType: doc.docType,
    uuid: doc.uuid,
    sale: saleHeader(sale),
    lines: [
      ...items.map((i) => ({
      sortOrder: i.sortOrder,
      productName: i.productName,
      variantName: i.variantName,
      productSku: i.productSku,
      quantity: i.quantity,
      unitPrice: i.unitPrice,
      taxPercent: i.taxPercent,
      taxAmount: i.taxAmount,
      lineSubtotal: i.lineSubtotal,
      taxCategory: i.taxCategory,
      taxExemptionCode: i.taxExemptionCode ?? null,
      unitCode: i.unitCode,
      })),
      ...serviceChargeLine(sale, items.length),
    ],
    payments,
    tenant: { name: tenant.name, settings: tenant.settings },
    customer: customer
      ? {
          name: customer.name,
          company: customer.company,
          trn: customer.trn,
          email: customer.email,
          phone: customer.phone,
          paymentTermDays: customer.paymentTermDays,
          addressLine1: customer.addressLine1,
          addressLine2: customer.addressLine2,
          addressCity: customer.addressCity,
          addressSubdivision: customer.addressSubdivision,
          addressPostalCode: customer.addressPostalCode,
          addressCountry: customer.addressCountry,
          einvoiceScheme: customer.einvoiceScheme,
          einvoiceEndpoint: customer.einvoiceEndpoint,
        }
      : null,
    original: original ? { saleNumber: original.saleNumber, occurredAt: original.occurredAt } : null,
  };
}

export async function loadSnapshot(tx: Transaction, doc: DocumentRef): Promise<EinvoiceSnapshot | null> {
  const source = await loadSnapshotSource(tx, doc);
  return source ? buildSnapshot(source) : null;
}

/**
 * The sale's header figures, as the e-invoice records them.
 *
 * `sales.subtotal` is the lines' net only; a service charge sits beside it in
 * its own column. On the e-invoice the charge is a line, so the recorded net
 * has to include it or the document would disagree with its own lines.
 */
export function saleHeader(sale: Sale): SnapshotSource["sale"] {
  const charge = Money.toMinor(sale.serviceChargeAmount ?? "0");
  return {
    saleNumber: sale.saleNumber,
    occurredAt: sale.occurredAt,
    currency: sale.currency,
    exchangeRate: sale.exchangeRate,
    taxMode: sale.taxMode === "inclusive" ? "inclusive" : "exclusive",
    subtotal: Money.toDecimalString(Money.toMinor(sale.subtotal) + charge, 4),
    taxAmount: sale.taxAmount,
    total: sale.total,
    dueAmount: sale.dueAmount,
    creditReason: sale.creditReason ?? null,
  };
}

/**
 * A restaurant's service charge, as an invoice line of its own.
 *
 * It is already inside the sale's total and VAT; on the e-invoice it has to be
 * something the totals can add up from, and a line is the plainest form PINT
 * AE accepts: quantity 1 (−1 on a credit note), net and VAT exactly as charged.
 */
export function serviceChargeLine(sale: Sale, after: number): SnapshotSource["lines"] {
  if (!sale.serviceChargeAmount || Money.isZero(Money.toMinor(sale.serviceChargeAmount))) return [];
  const net = Money.toMinor(sale.serviceChargeAmount);
  const tax = Money.toMinor(sale.serviceChargeTax ?? "0");
  const credit = Money.isNegative(net);
  // The price is per unit and positive; an inclusive document's price carries its VAT.
  const price = Money.abs(sale.taxMode === "inclusive" ? net + tax : net);
  return [
    {
      sortOrder: after,
      productName: sale.serviceChargePercent ? `Service charge ${Number(sale.serviceChargePercent)}%` : "Service charge",
      variantName: "Default",
      productSku: "SERVICE-CHARGE",
      quantity: credit ? "-1" : "1",
      unitPrice: Money.toDecimalString(price, 4),
      taxPercent: sale.serviceChargeTaxPercent ?? "0",
      taxAmount: Money.toDecimalString(tax, 4),
      lineSubtotal: Money.toDecimalString(net, 4),
      taxCategory: sale.serviceChargeTaxCategory ?? "O",
      taxExemptionCode: null,
      unitCode: "C62",
    },
  ];
}
