import { and, desc, eq, gte, inArray, isNotNull, isNull, lte, schema, sql } from "@devsfleet/db";
import { AppError, ERROR_CODES, Money } from "@devsfleet/shared-utils";
import { Injectable } from "@nestjs/common";
import { TenantDatabase } from "../../database/tenant-database.service.js";
import type { MarkRemittedDto, RemittanceQueryDto } from "./dto.js";

/**
 * Cash on delivery, from the courier's side: what each courier collected on
 * the shop's behalf, what it charged, and whether it has paid the shop yet.
 *
 * Couriers pay out in batches (weekly, or on request) against their own
 * statement. Staff tick the parcels a payout covers and record its reference;
 * a parcel whose collected cash differs from what was due is flagged.
 */
@Injectable()
export class RemittanceService {
  constructor(private readonly db: TenantDatabase) {}

  async list(query: RemittanceQueryDto) {
    return this.db.run(async (tx) => {
      const s = schema.webShipments;
      const rows = await tx
        .select({
          shipmentId: s.id,
          orderId: s.orderId,
          orderNumber: schema.orders.orderNumber,
          courier: s.courier,
          accountId: s.accountId,
          trackingNumber: s.trackingNumber,
          deliveredAt: s.deliveredAt,
          codAmount: s.codAmount,
          codCollected: s.codCollected,
          courierFee: s.courierFee,
          currency: s.currency,
          remittedAt: s.remittedAt,
          remittanceRef: s.remittanceRef,
        })
        .from(s)
        .innerJoin(schema.orders, eq(schema.orders.id, s.orderId))
        .where(
          and(
            sql`${s.provider} <> 'manual'`,
            inArray(s.status, ["delivered", "partially_delivered"]),
            query.accountId ? eq(s.accountId, query.accountId) : undefined,
            query.state === "unremitted" ? isNull(s.remittedAt) : query.state === "remitted" ? isNotNull(s.remittedAt) : undefined,
            query.from ? gte(s.deliveredAt, query.from) : undefined,
            query.to ? lte(s.deliveredAt, query.to) : undefined,
          ),
        )
        .orderBy(desc(s.deliveredAt))
        .limit(1000);

      let due = 0n;
      let collected = 0n;
      let fees = 0n;
      const items = rows.map((r) => {
        const expected = Money.toMinor(r.codAmount);
        const got = r.codCollected !== null ? Money.toMinor(r.codCollected) : expected;
        const fee = r.courierFee !== null ? Money.toMinor(r.courierFee) : 0n;
        due = Money.add(due, expected);
        collected = Money.add(collected, got);
        fees = Money.add(fees, fee);
        return {
          ...r,
          net: Money.toDecimalString(Money.subtract(got, fee)),
          mismatch: r.codCollected !== null && got !== expected,
        };
      });
      return {
        items,
        totals: {
          due: Money.toDecimalString(due),
          collected: Money.toDecimalString(collected),
          fees: Money.toDecimalString(fees),
          net: Money.toDecimalString(Money.subtract(collected, fees)),
        },
      };
    });
  }

  /** Record a courier payout against the parcels it covers. Parcels already marked keep their first reference. */
  async markRemitted(dto: MarkRemittedDto): Promise<{ marked: number }> {
    return this.db.run(async (tx) => {
      const s = schema.webShipments;
      const updated = await tx
        .update(s)
        .set({ remittedAt: dto.remittedAt ?? new Date(), remittanceRef: dto.reference })
        .where(and(inArray(s.id, dto.shipmentIds), inArray(s.status, ["delivered", "partially_delivered"]), isNull(s.remittedAt)))
        .returning({ id: s.id });
      if (updated.length === 0) throw new AppError(ERROR_CODES.CONFLICT, "None of those parcels is a delivered courier parcel waiting for a payout.");
      return { marked: updated.length };
    });
  }
}
