import type { printer as ThermalPrinterInstance } from "node-thermal-printer";
import type { ReceiptBusiness } from "./receipt-template.js";

/**
 * The bill brought to the table before anyone pays: what's been ordered and
 * what it comes to. Not a tax invoice, and it says so, because that is issued
 * by the sale that settles it. The figures are worked out by the renderer with
 * the same `calculateDocument` the sale uses, so the bill and the receipt
 * that follows it agree.
 */
export interface PreBill {
  /** "Table 4", or the bill's name. */
  title: string;
  covers: number | null;
  waiterName: string | null;
  openedAt: string;
  lines: Array<{ name: string; quantity: string; total: string; modifiers: string[]; comped: boolean; seat: number | null }>;
  subtotal: string;
  discountAmount: string;
  serviceCharge: { label: string; amount: string } | null;
  taxAmount: string;
  total: string;
  /** Set when the bill is one part of a split. */
  partLabel?: string | null;
}

function money(value: string): string {
  const n = Number(value || "0");
  return n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function buildPreBill(printer: ThermalPrinterInstance, bill: PreBill, business: ReceiptBusiness): void {
  printer.alignCenter();
  printer.setTextDoubleHeight();
  printer.bold(true);
  printer.println(business.legalName || "Bill");
  printer.bold(false);
  printer.setTextNormal();
  for (const line of business.addressLines) printer.println(line);
  printer.newLine();

  printer.setTextQuadArea();
  printer.bold(true);
  printer.println(bill.title.toUpperCase());
  printer.bold(false);
  printer.setTextNormal();
  if (bill.partLabel) printer.println(bill.partLabel);

  printer.invert(true);
  printer.println(" BILL - NOT A TAX INVOICE ");
  printer.invert(false);
  printer.newLine();

  printer.alignLeft();
  const opened = new Date(bill.openedAt);
  printer.println(`Opened: ${Number.isNaN(opened.getTime()) ? bill.openedAt : opened.toLocaleString()}`);
  if (bill.covers) printer.println(`Guests: ${bill.covers}`);
  if (bill.waiterName) printer.println(`Served by: ${bill.waiterName}`);
  printer.drawLine();

  for (const line of bill.lines) {
    printer.leftRight(`${line.quantity} x ${line.name}`, line.comped ? "COMP" : `${business.currency} ${money(line.total)}`);
    for (const modifier of line.modifiers) printer.println(`  + ${modifier}`);
    if (line.seat) printer.println(`  Seat ${line.seat}`);
  }

  printer.drawLine();
  printer.leftRight("Subtotal", `${business.currency} ${money(bill.subtotal)}`);
  if (Number(bill.discountAmount) > 0) printer.leftRight("Discount", `-${business.currency} ${money(bill.discountAmount)}`);
  if (bill.serviceCharge) printer.leftRight(bill.serviceCharge.label, `${business.currency} ${money(bill.serviceCharge.amount)}`);
  printer.leftRight(business.taxLabel, `${business.currency} ${money(bill.taxAmount)}`);
  printer.setTextDoubleHeight();
  printer.bold(true);
  printer.leftRight("TOTAL", `${business.currency} ${money(bill.total)}`);
  printer.bold(false);
  printer.setTextNormal();
  printer.newLine();
  printer.alignCenter();
  printer.println("Thank you");
  printer.newLine();
  printer.cut();
}
