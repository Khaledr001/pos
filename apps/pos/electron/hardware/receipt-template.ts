import { Money } from "@devsfleet/shared-utils";
import type { printer as ThermalPrinterInstance } from "node-thermal-printer";

/**
 * Renders a completed sale onto an already-configured ThermalPrinter's
 * buffer. Does not call `execute()` — the caller decides whether this is a
 * real print, a test page, or something being inspected before it goes out.
 *
 * Money and quantities arrive as the decimal strings they already are
 * everywhere else in this codebase — formatted for display here. The only
 * arithmetic on this page is what was settled (total + tip + cash rounding)
 * and the change, in minor units, exactly as PaymentDialog computes them.
 *
 * The restaurant fields are all optional and print only when present, so a
 * retail receipt is byte-for-byte what it was.
 */

export interface ReceiptLine {
  productName: string;
  /** "Default" for a product sold with no variant of its own. */
  variantName: string;
  productSku: string;
  quantity: string;
  unitPrice: string;
  discountPercent: string;
  taxPercent: string;
  /** Line value before tax, after any line discount. */
  lineSubtotal: string;
  taxAmount: string;
  total: string;
  /** Restaurant: options on the dish; their price is already in unitPrice. */
  modifiers?: Array<{ name: string; priceDelta: string }>;
  kitchenNote?: string | null;
}

export interface ReceiptPayment {
  method: string;
  amount: string;
  reference?: string | null;
}

export interface ReceiptSale {
  saleNumber: string | null;
  localId: string;
  occurredAt: string;
  lines: ReceiptLine[];
  subtotal: string;
  taxAmount: string;
  discountAmount: string;
  total: string;
  payments: ReceiptPayment[];
  orderType?: string | null;
  orderNumber?: string | null;
  covers?: number | null;
  serviceChargePercent?: string | null;
  /** Net of the service charge; already inside `total`. */
  serviceChargeAmount?: string | null;
  serviceChargeTax?: string | null;
  serviceChargeTaxPercent?: string | null;
  /** Paid on top of `total`; not part of it. */
  tipAmount?: string | null;
  /** What cash rounding added to the bill, signed; outside `total`, like the tip. */
  cashRounding?: string | null;
}

const ORDER_TYPE_LABEL: Record<string, string> = {
  dine_in: "Dine in",
  takeaway: "Takeaway",
  delivery: "Delivery",
};

export interface ReceiptBusiness {
  legalName: string;
  trn: string | null;
  phone: string | null;
  email: string | null;
  addressLines: string[];
  currency: string;
  taxLabel: string;
  /** THIS terminal's own branch — set on activation, pulled fresh on every sync. */
  branchName: string | null;
  /** The business's own timezone, so a printed receipt reads the shop's clock. */
  timezone: string;
}

const METHOD_LABEL: Record<string, string> = {
  cash: "Cash",
  card: "Card",
  bank_transfer: "Bank Transfer",
  credit: "On Account",
  loyalty_points: "Loyalty Points",
};

function money(value: string): string {
  const n = Number(value || "0");
  return n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

export function buildReceipt(
  printer: ThermalPrinterInstance,
  sale: ReceiptSale,
  business: ReceiptBusiness,
  options: { duplicate?: boolean; customerName?: string | null } = {},
): void {
  printer.alignCenter();
  printer.setTextDoubleHeight();
  printer.bold(true);
  printer.println(business.legalName || "Receipt");
  printer.bold(false);
  printer.setTextNormal();

  for (const line of business.addressLines) printer.println(line);
  if (business.phone) printer.println(`Tel: ${business.phone}`);
  if (business.trn) printer.println(`TRN: ${business.trn}`);

  printer.newLine();
  if (options.duplicate) {
    printer.invert(true);
    printer.println(" DUPLICATE ");
    printer.invert(false);
  }
  printer.bold(true);
  printer.println("TAX INVOICE");
  printer.bold(false);
  printer.newLine();

  if (sale.orderNumber) {
    // Called out across the counter, so it is the biggest thing on the slip.
    printer.setTextQuadArea();
    printer.bold(true);
    printer.println(`ORDER ${sale.orderNumber}`);
    printer.bold(false);
    printer.setTextNormal();
  }
  if (sale.orderType) {
    const guests = sale.covers ? `, ${sale.covers} guest${sale.covers === 1 ? "" : "s"}` : "";
    printer.println(`${ORDER_TYPE_LABEL[sale.orderType] ?? sale.orderType}${guests}`);
  }
  if (sale.orderNumber || sale.orderType) printer.newLine();

  printer.alignLeft();
  printer.println(`Invoice: ${sale.saleNumber ?? `PENDING-${sale.localId.slice(0, 8)}`}`);
  printer.println(`Date: ${formatDate(sale.occurredAt)}`);
  if (options.customerName) printer.println(`Customer: ${options.customerName}`);

  printer.drawLine();

  for (const line of sale.lines) {
    printer.println(line.productName);
    for (const modifier of line.modifiers ?? []) {
      const priced = Number(modifier.priceDelta || "0") !== 0;
      printer.println(`  + ${modifier.name}${priced ? ` (${money(modifier.priceDelta)})` : ""}`);
    }
    if (line.kitchenNote) printer.println(`  * ${line.kitchenNote}`);
    printer.leftRight(
      `  ${line.quantity} x ${money(line.unitPrice)}`,
      `${business.currency} ${money(line.total)}`,
    );
  }

  printer.drawLine();
  printer.leftRight("Subtotal", `${business.currency} ${money(sale.subtotal)}`);
  if (Number(sale.discountAmount) > 0) {
    printer.leftRight("Discount", `-${business.currency} ${money(sale.discountAmount)}`);
  }
  if (Number(sale.serviceChargeAmount || "0") !== 0) {
    const label = sale.serviceChargePercent ? `Service charge ${Number(sale.serviceChargePercent)}%` : "Service charge";
    printer.leftRight(label, `${business.currency} ${money(sale.serviceChargeAmount ?? "0")}`);
  }
  printer.leftRight(`${business.taxLabel}`, `${business.currency} ${money(sale.taxAmount)}`);

  printer.setTextDoubleHeight();
  printer.bold(true);
  printer.leftRight("TOTAL", `${business.currency} ${money(sale.total)}`);
  printer.bold(false);
  printer.setTextNormal();

  // What the customer actually settled: the bill, plus any tip, plus the
  // coin rounding. Minor units here: -0.08 on top of 41.58 is not a float sum.
  const tip = Money.toMinor(sale.tipAmount || "0");
  const rounding = Money.toMinor(sale.cashRounding || "0");
  const settled = Money.add(Money.toMinor(sale.total || "0"), tip, rounding);
  if (Money.isPositive(tip)) {
    printer.leftRight("Tip", `${business.currency} ${money(sale.tipAmount ?? "0")}`);
  }
  if (rounding !== 0n) {
    printer.leftRight("Rounding", `${business.currency} ${money(Money.toDecimalString(rounding, 2))}`);
  }
  if (Money.isPositive(tip) || rounding !== 0n) {
    printer.leftRight("Total paid", `${business.currency} ${money(Money.toDecimalString(settled, 2))}`);
  }

  printer.drawLine();

  const tendered = sale.payments.reduce((sum, p) => Money.add(sum, Money.toMinor(p.amount || "0")), 0n);
  const change = Money.toNumber(Money.max(Money.subtract(tendered, settled), 0n), 2);

  for (const payment of sale.payments) {
    printer.leftRight(
      METHOD_LABEL[payment.method] ?? payment.method,
      `${business.currency} ${money(payment.amount)}`,
    );
  }
  if (change > 0) {
    printer.leftRight("Change", `${business.currency} ${money(String(change))}`);
  }

  printer.newLine();
  printer.alignCenter();
  printer.println("Thank you for your business");
  printer.newLine();
  printer.cut();
}
