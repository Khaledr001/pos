import { COURIERS } from "@devsfleet/shared-types";
import { Money } from "@devsfleet/shared-utils";
import type { BookedShipment, CourierAdapter, CourierResult, ParcelRequest, StatusReport } from "./courier-adapter.js";

/**
 * The platform's pretend courier: the whole booking flow with nothing sent
 * anywhere, so a shop can try couriers before signing up with one, and the
 * platform's own tests have a courier that always answers the same way.
 *
 * It never moves a parcel on its own: staff advance its status by hand from
 * the order desk ("Simulate"), which reports through the same path a real
 * courier's webhook does. Polling it changes nothing.
 *
 * Failures can be rehearsed through the delivery note:
 *   "[reject]"   the courier refuses the booking (bad address)
 *   "[timeout]"  the booking's answer never arrives (left "checking", then found)
 */
export class SandboxAdapter implements CourierAdapter {
  readonly code = "sandbox" as const;
  readonly capabilities = COURIERS.sandbox.capabilities;

  async testConnection() {
    return { ok: true, message: "The test courier is always available." };
  }

  async createShipment(request: ParcelRequest): Promise<CourierResult<BookedShipment>> {
    const note = request.parcel.note ?? "";
    if (note.includes("[reject]")) {
      return { ok: false, kind: "rejected", errors: [{ field: "address", message: "The test courier was asked to refuse this booking ([reject] in the note)." }] };
    }
    if (note.includes("[timeout]")) return { ok: false, kind: "retry", message: "The test courier did not answer in time ([timeout] in the note)." };
    return { ok: true, value: this.booked(request.merchantRef, request.weightKg) };
  }

  async cancelShipment(): Promise<CourierResult<void>> {
    return { ok: true, value: undefined };
  }

  async track(): Promise<CourierResult<StatusReport[]>> {
    return { ok: true, value: [] };
  }

  /** A "timed out" booking did reach the test courier: finding it settles the shipment as booked. */
  async findByMerchantRef(merchantRef: string) {
    return { ok: true as const, value: this.booked(merchantRef, 1) };
  }

  async quote(request: ParcelRequest): Promise<CourierResult<{ fee: bigint }>> {
    return { ok: true, value: { fee: feeFor(request.weightKg) } };
  }

  async label(externalId: string): Promise<CourierResult<{ pdf: Buffer }>> {
    return { ok: true, value: { pdf: textPdf([`TEST COURIER`, `Consignment ${externalId}`, `Not a real shipment.`]) } };
  }

  private booked(merchantRef: string, weightKg: number): BookedShipment {
    const externalId = `SBX-${merchantRef}`;
    return { externalId, trackingNumber: externalId, courierFee: feeFor(weightKg), status: "booked", rawStatus: "booked" };
  }
}

/** 10.00 for the first kilo, 2.00 for each started kilo after. */
function feeFor(weightKg: number): bigint {
  const extra = Math.max(0, Math.ceil(weightKg) - 1);
  return Money.add(Money.toMinor("10"), Money.multiplyByQuantity(Money.toMinor("2"), extra));
}

/** A one-page PDF with a few lines of text: enough to prove the label path end to end. */
export function textPdf(lines: string[]): Buffer {
  const escape = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`);
  const stream = `BT /F1 18 Tf 40 760 Td 22 TL ${lines.map((l) => `(${escape(l)}) '`).join(" ")} ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 420 595] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
