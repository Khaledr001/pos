import { sql, type SQL, type Transaction } from "@devsfleet/db";
import { resolveTenantSettings } from "@devsfleet/shared-types";
import { AppError, ERROR_CODES, Money } from "@devsfleet/shared-utils";
import { Injectable } from "@nestjs/common";
import { assertBranchInScope, branchScope } from "../../common/context/branch-scope.js";
import { TenantDatabase } from "../../database/tenant-database.service.js";
import { assertActive } from "./menu.service.js";
import { KITCHEN_WASTE } from "./recipes.js";
import { MAX_REPORT_DAYS, type RestaurantReportDto, type VoidsReportDto } from "./reports-dto.js";

/**
 * Restaurant reports: how the dining room traded, who served it, what was
 * given away or thrown out, and how hard the tables worked.
 *
 * Read from the documents themselves, like every report here: sales, the
 * bills they settled, and the stock ledger. Nothing is cached, so every
 * figure traces back to a row someone can open.
 *
 * Only restaurant sales count, those with an order type. A shop that also
 * sells retail over the same counter keeps that in the ordinary sales report.
 * Returns are left out of checks and covers and shown as refunds instead: a
 * refunded dinner was still a table someone served.
 *
 * Sales use `subtotal`: after discounts, before VAT, and without the service
 * charge, which is reported beside it. Tips are not sales at all.
 */
@Injectable()
export class RestaurantReportsService {
  constructor(private readonly db: TenantDatabase) {}

  /** Sales by order type, by hour of the day, and by the person who served. */
  async sales(query: RestaurantReportDto) {
    return this.read(query, async (tx, w) => {
      const base = sql`
        WITH base AS (
          SELECT
            s.order_type,
            s.subtotal,
            coalesce(s.service_charge_amount, 0) AS service_charge,
            coalesce(s.tip_amount, 0) AS tip,
            extract(hour FROM s.occurred_at AT TIME ZONE ${w.timeZone})::int AS hour,
            -- The bill's waiter, not whoever happened to take the payment.
            coalesce(t.waiter_id, s.created_by) AS waiter_id,
            -- A bill split three ways is still one table of four: its covers
            -- count once, on the first sale that settled part of it.
            CASE WHEN s.tab_id IS NULL
                   OR row_number() OVER (PARTITION BY s.tab_id ORDER BY s.occurred_at, s.id) = 1
                 THEN coalesce(s.covers, t.covers, 0) ELSE 0 END AS covers
          FROM sales s
          LEFT JOIN dining_tabs t ON t.id = s.tab_id
          WHERE s.order_type IS NOT NULL
            AND s.return_of_sale_id IS NULL
            AND s.status <> 'voided'
            AND ${w.within("s.occurred_at")}
            AND ${w.branch("s.branch_id")}
        )`;

      const byOrderType = await tx.execute<GroupRow & { order_type: string; service_charge: string; tips: string }>(sql`
        ${base}
        SELECT order_type, count(*)::int AS checks, coalesce(sum(covers), 0)::int AS covers,
               coalesce(sum(subtotal), 0)::text AS net_sales,
               coalesce(sum(service_charge), 0)::text AS service_charge,
               coalesce(sum(tip), 0)::text AS tips
        FROM base GROUP BY order_type ORDER BY sum(subtotal) DESC`);

      const byHour = await tx.execute<GroupRow & { hour: number }>(sql`
        ${base}
        SELECT hour, count(*)::int AS checks, coalesce(sum(covers), 0)::int AS covers,
               coalesce(sum(subtotal), 0)::text AS net_sales
        FROM base GROUP BY hour ORDER BY hour`);

      const byWaiter = await tx.execute<GroupRow & { waiter_id: string | null; name: string | null; service_charge: string; tips: string }>(sql`
        ${base}
        SELECT base.waiter_id, u.name, count(*)::int AS checks, coalesce(sum(covers), 0)::int AS covers,
               coalesce(sum(subtotal), 0)::text AS net_sales,
               coalesce(sum(service_charge), 0)::text AS service_charge,
               coalesce(sum(tip), 0)::text AS tips
        FROM base LEFT JOIN users u ON u.id = base.waiter_id
        GROUP BY base.waiter_id, u.name ORDER BY sum(subtotal) DESC`);

      const [refunds] = await tx.execute<{ count: number; net: string }>(sql`
        SELECT count(*)::int AS count, coalesce(sum(r.subtotal), 0)::text AS net
        FROM sales r JOIN sales o ON o.id = r.return_of_sale_id
        WHERE o.order_type IS NOT NULL
          AND r.status <> 'voided'
          AND ${w.within("r.occurred_at")}
          AND ${w.branch("r.branch_id")}`);

      const totals = sumGroups([...byOrderType]);
      return {
        range: w.range,
        summary: {
          ...totals,
          serviceCharge: money(sumOf([...byOrderType].map((r) => r.service_charge))),
          tips: money(sumOf([...byOrderType].map((r) => r.tips))),
          refundCount: refunds?.count ?? 0,
          // Credit notes are negative documents; reported as what went back.
          refunds: money(Money.abs(Money.toMinor(refunds?.net ?? "0"))),
        },
        byOrderType: [...byOrderType].map((r) => ({
          orderType: r.order_type,
          ...group(r),
          serviceCharge: money(Money.toMinor(r.service_charge)),
          tips: money(Money.toMinor(r.tips)),
        })),
        byHour: [...byHour].map((r) => ({ hour: r.hour, ...group(r) })),
        byWaiter: [...byWaiter].map((r) => ({
          userId: r.waiter_id,
          name: r.name,
          ...group(r),
          serviceCharge: money(Money.toMinor(r.service_charge)),
          tips: money(Money.toMinor(r.tips)),
        })),
      };
    });
  }

  /**
   * Everything taken off a bill or a till: voided items, comps, and whole
   * sales voided, with who did it, who approved it, and why.
   *
   * An item removed before it reached the kitchen is listed but counted
   * apart. Nothing was cooked and nothing was lost; it is a waiter
   * correcting an order, not money walking out of the door.
   */
  async voids(query: VoidsReportDto) {
    return this.read(query, async (tx, w) => {
      const entries = sql`
        WITH entries AS (
          SELECT 'void'::text AS kind, i.id, i.voided_at AS at, i.product_name AS item, i.variant_name,
                 i.quantity, round(i.unit_price * i.quantity, 4) AS value, i.void_reason AS reason,
                 i.sent_at IS NOT NULL AS sent, coalesce(i.void_was_made, 0) = 1 AS was_made,
                 i.voided_by AS by_id, i.void_approved_by AS approved_by_id,
                 coalesce(t.table_label, t.label) AS place, NULL::text AS document
          FROM dining_tab_items i JOIN dining_tabs t ON t.id = i.tab_id
          WHERE i.voided_at IS NOT NULL AND ${w.within("i.voided_at")} AND ${w.branch("t.branch_id")}
          UNION ALL
          SELECT 'comp', i.id, i.comped_at, i.product_name, i.variant_name,
                 i.quantity, round(i.unit_price * i.quantity, 4), i.comp_reason,
                 true, false, i.comped_by, i.comp_approved_by,
                 coalesce(t.table_label, t.label), NULL
          FROM dining_tab_items i JOIN dining_tabs t ON t.id = i.tab_id
          WHERE i.comped_at IS NOT NULL AND ${w.within("i.comped_at")} AND ${w.branch("t.branch_id")}
          UNION ALL
          SELECT 'sale_void', s.id, s.voided_at, NULL, NULL,
                 NULL, s.total, s.void_reason,
                 true, false, s.voided_by, NULL,
                 s.order_number, s.sale_number
          FROM sales s
          WHERE s.order_type IS NOT NULL AND s.voided_at IS NOT NULL
            AND ${w.within("s.voided_at")} AND ${w.branch("s.branch_id")}
        )`;

      const rows = await tx.execute<{
        kind: "void" | "comp" | "sale_void";
        id: string;
        at: string;
        item: string | null;
        variant_name: string | null;
        quantity: string | null;
        value: string;
        reason: string | null;
        sent: boolean;
        was_made: boolean;
        place: string | null;
        document: string | null;
        by_name: string | null;
        approved_by_name: string | null;
      }>(sql`
        ${entries}
        SELECT e.kind, e.id,
               -- A raw query returns timestamptz as text in the session's zone; ISO UTC, like every other API date.
               to_char(e.at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS at,
               e.item, e.variant_name, e.quantity::text, e.value::text, e.reason,
               e.sent, e.was_made, e.place, e.document, b.name AS by_name, a.name AS approved_by_name
        FROM entries e
        LEFT JOIN users b ON b.id = e.by_id
        LEFT JOIN users a ON a.id = e.approved_by_id
        ORDER BY e.at DESC
        LIMIT ${query.limit}`);

      const totals = await tx.execute<{ kind: string; sent: boolean; count: number; value: string }>(sql`
        ${entries}
        SELECT kind, sent, count(*)::int AS count, coalesce(sum(value), 0)::text AS value
        FROM entries GROUP BY kind, sent`);

      const byPerson = await tx.execute<{ name: string | null; voids: number; void_value: string; comps: number; comp_value: string }>(sql`
        ${entries}
        SELECT u.name,
               count(*) FILTER (WHERE kind = 'void' AND sent)::int AS voids,
               coalesce(sum(value) FILTER (WHERE kind = 'void' AND sent), 0)::text AS void_value,
               count(*) FILTER (WHERE kind = 'comp')::int AS comps,
               coalesce(sum(value) FILTER (WHERE kind = 'comp'), 0)::text AS comp_value
        FROM entries e LEFT JOIN users u ON u.id = e.by_id
        WHERE kind IN ('void', 'comp')
        GROUP BY e.by_id, u.name
        HAVING count(*) FILTER (WHERE kind = 'comp' OR (kind = 'void' AND sent)) > 0
        ORDER BY coalesce(sum(value) FILTER (WHERE kind = 'comp' OR (kind = 'void' AND sent)), 0) DESC`);

      const tally = (match: (r: { kind: string; sent: boolean }) => boolean) => {
        const hits = [...totals].filter(match);
        return { count: hits.reduce((n, r) => n + r.count, 0), value: money(sumOf(hits.map((r) => r.value))) };
      };

      return {
        range: w.range,
        summary: {
          voidedAfterSending: tally((r) => r.kind === "void" && r.sent),
          removedBeforeSending: tally((r) => r.kind === "void" && !r.sent),
          comps: tally((r) => r.kind === "comp"),
          voidedSales: tally((r) => r.kind === "sale_void"),
        },
        byPerson: [...byPerson].map((r) => ({
          name: r.name,
          voids: r.voids,
          voidValue: money(Money.toMinor(r.void_value)),
          comps: r.comps,
          compValue: money(Money.toMinor(r.comp_value)),
        })),
        entries: [...rows].map((r) => ({
          kind: r.kind,
          id: r.id,
          at: r.at,
          item: r.item === null ? null : r.variant_name && r.variant_name !== "Default" ? `${r.item} - ${r.variant_name}` : r.item,
          quantity: r.quantity,
          value: money(Money.toMinor(r.value)),
          reason: r.reason,
          sent: r.sent,
          wasMade: r.was_made,
          place: r.place,
          document: r.document,
          by: r.by_name,
          approvedBy: r.approved_by_name,
        })),
      };
    });
  }

  /**
   * How hard each table worked: how many times it was sat, for how long, by
   * how many people, and what each seating spent.
   *
   * A seating is a bill on a table that was closed in the window. A bill
   * merged into another is part of that one, not a seating of its own, and a
   * bill voided without a sale never fed anyone.
   */
  async tables(query: RestaurantReportDto) {
    return this.read(query, async (tx, w) => {
      const rows = await tx.execute<{
        table_id: string;
        label: string | null;
        seatings: number;
        covers: number;
        minutes: string | null;
        net_sales: string;
      }>(sql`
        WITH seatings AS (
          SELECT t.id, t.table_id, coalesce(dt.label, t.table_label) AS label, coalesce(t.covers, 0) AS covers,
                 extract(epoch FROM (t.closed_at - t.opened_at)) / 60 AS minutes
          FROM dining_tabs t
          LEFT JOIN dining_tables dt ON dt.id = t.table_id
          WHERE t.table_id IS NOT NULL
            AND t.status = 'closed'
            AND t.merged_into_tab_id IS NULL
            AND ${w.within("t.closed_at")}
            AND ${w.branch("t.branch_id")}
        ),
        settled AS (
          SELECT s.tab_id, sum(s.subtotal) AS net
          FROM sales s
          WHERE s.tab_id IN (SELECT id FROM seatings)
            AND s.status <> 'voided'
            AND s.return_of_sale_id IS NULL
          GROUP BY s.tab_id
        )
        SELECT seatings.table_id, max(seatings.label) AS label, count(*)::int AS seatings,
               sum(seatings.covers)::int AS covers,
               round(avg(seatings.minutes))::text AS minutes,
               coalesce(sum(settled.net), 0)::text AS net_sales
        FROM seatings LEFT JOIN settled ON settled.tab_id = seatings.id
        GROUP BY seatings.table_id
        ORDER BY count(*) DESC, max(seatings.label)`);

      const [tableCount] = await tx.execute<{ count: number }>(sql`
        SELECT count(*)::int AS count FROM dining_tables
        WHERE deleted_at IS NULL AND is_active AND ${w.branch("branch_id")}`);

      const all = [...rows];
      const seatings = all.reduce((n, r) => n + r.seatings, 0);
      const covers = all.reduce((n, r) => n + r.covers, 0);
      const netSales = sumOf(all.map((r) => r.net_sales));
      const tables = tableCount?.count ?? 0;
      // Weighted by seatings, so a table sat once doesn't count as much as one sat twenty times.
      const totalMinutes = all.reduce((n, r) => n + Number(r.minutes ?? 0) * r.seatings, 0);

      return {
        range: w.range,
        summary: {
          tables,
          seatings,
          covers,
          netSales: money(netSales),
          averageMinutes: seatings > 0 ? Math.round(totalMinutes / seatings) : null,
          turnsPerTablePerDay: turnsPerTablePerDay(seatings, tables, w.range.days),
          perSeating: perEach(netSales, seatings),
          perCover: perEach(netSales, covers),
        },
        tables: all.map((r) => {
          const net = Money.toMinor(r.net_sales);
          return {
            tableId: r.table_id,
            label: r.label,
            seatings: r.seatings,
            covers: r.covers,
            averageMinutes: r.minutes === null ? null : Number(r.minutes),
            netSales: money(net),
            perSeating: perEach(net, r.seatings),
            perCover: perEach(net, r.covers),
          };
        }),
      };
    });
  }

  /**
   * Theoretical food cost: what the recipes say the dishes sold should have
   * cost, against what they sold for. Waste is beside it, valued at what the
   * ingredients cost when they were thrown away.
   *
   * The cost is the one each sale snapshotted, so a supplier raising the
   * price of beef today doesn't rewrite last month's food cost. A line whose
   * ingredients had no known cost is left out of the percentage, and counted,
   * rather than dragging it down as if the food were free.
   */
  async foodCost(query: RestaurantReportDto) {
    return this.read(query, async (tx, w) => {
      const dishes = await tx.execute<{
        variant_id: string;
        name: string;
        variant_name: string | null;
        quantity: string;
        revenue: string;
        cost: string;
        costed_revenue: string;
        unpriced_lines: number;
      }>(sql`
        SELECT si.variant_id, max(si.product_name) AS name, max(si.variant_name) AS variant_name,
               round(sum(si.quantity * si.unit_conversion_factor), 4)::text AS quantity,
               coalesce(sum(si.line_subtotal), 0)::text AS revenue,
               -- A dish sent back and scrapped was still cooked: the refund comes off
               -- revenue, but its ingredients stay spent. Only a restocked return
               -- gives its cost back.
               round(coalesce(sum(si.quantity * si.unit_conversion_factor * si.cost_price)
                     FILTER (WHERE si.cost_price IS NOT NULL AND si.return_disposition IS DISTINCT FROM 'scrap'), 0), 4)::text AS cost,
               coalesce(sum(si.line_subtotal) FILTER (WHERE si.cost_price IS NOT NULL), 0)::text AS costed_revenue,
               count(*) FILTER (WHERE si.cost_price IS NULL)::int AS unpriced_lines
        FROM sale_items si
        JOIN sales s ON s.id = si.sale_id
        WHERE s.status <> 'voided'
          AND ${w.within("s.occurred_at")}
          AND ${w.branch("s.branch_id")}
          -- A dish sold from a recipe, or the return of one: a credit note's
          -- line doesn't carry the recipe, so it is matched to the sale it reverses.
          AND (si.components IS NOT NULL
               OR (s.return_of_sale_id IS NOT NULL AND EXISTS (
                     SELECT 1 FROM sale_items o
                     WHERE o.sale_id = s.return_of_sale_id
                       AND o.variant_id = si.variant_id
                       AND o.components IS NOT NULL)))
        GROUP BY si.variant_id
        ORDER BY sum(si.line_subtotal) DESC`);

      const waste = await tx.execute<{ variant_id: string; name: string; unit: string; quantity: string; value: string; unpriced: number }>(sql`
        SELECT it.variant_id,
               max(CASE WHEN pv.variant_name = 'Default' THEN p.name ELSE p.name || ' - ' || pv.variant_name END) AS name,
               max(u.abbreviation) AS unit,
               round(sum(-it.quantity), 4)::text AS quantity,
               -- Older rows were written before waste recorded its cost; the
               -- branch's average stands in for them.
               round(coalesce(sum(-it.quantity * coalesce(it.unit_cost, inv.average_cost)), 0), 4)::text AS value,
               count(*) FILTER (WHERE coalesce(it.unit_cost, inv.average_cost) IS NULL)::int AS unpriced
        FROM inventory_transactions it
        JOIN product_variants pv ON pv.id = it.variant_id
        JOIN products p ON p.id = pv.product_id
        JOIN units u ON u.id = p.unit_id
        LEFT JOIN inventory inv ON inv.variant_id = it.variant_id AND inv.branch_id = it.branch_id
        WHERE it.reference_type = ${KITCHEN_WASTE}
          AND ${w.within("it.created_at")}
          AND ${w.branch("it.branch_id")}
        GROUP BY it.variant_id
        ORDER BY sum(-it.quantity * coalesce(it.unit_cost, inv.average_cost)) DESC NULLS LAST`);

      const dishRows = [...dishes];
      const wasteRows = [...waste];
      const revenue = sumOf(dishRows.map((r) => r.revenue));
      const costedRevenue = sumOf(dishRows.map((r) => r.costed_revenue));
      const cost = sumOf(dishRows.map((r) => r.cost));
      const wasteValue = sumOf(wasteRows.map((r) => r.value));

      return {
        range: w.range,
        summary: {
          revenue: money(revenue),
          costedRevenue: money(costedRevenue),
          cost: money(cost),
          foodCostPercent: shareOf(cost, costedRevenue),
          waste: money(wasteValue),
          wastePercent: shareOf(wasteValue, costedRevenue),
          unpricedLines: dishRows.reduce((n, r) => n + r.unpriced_lines, 0),
          unpricedWaste: wasteRows.reduce((n, r) => n + r.unpriced, 0),
        },
        dishes: dishRows.map((r) => {
          const dishCost = Money.toMinor(r.cost);
          return {
            variantId: r.variant_id,
            name: r.variant_name && r.variant_name !== "Default" ? `${r.name} - ${r.variant_name}` : r.name,
            quantity: r.quantity,
            revenue: money(Money.toMinor(r.revenue)),
            cost: money(dishCost),
            foodCostPercent: shareOf(dishCost, Money.toMinor(r.costed_revenue)),
            unpricedLines: r.unpriced_lines,
          };
        }),
        waste: wasteRows.map((r) => ({
          variantId: r.variant_id,
          name: r.name,
          unit: r.unit,
          quantity: r.quantity,
          value: money(Money.toMinor(r.value)),
          unpriced: r.unpriced > 0,
        })),
      };
    });
  }

  // ---------------------------------------------------------------------------

  private async read<T>(query: RestaurantReportDto, body: (tx: Transaction, w: ReportScope) => Promise<T>): Promise<T> {
    if (query.branchId) assertBranchInScope(query.branchId);
    return this.db.run(async (tx) => {
      await assertActive(tx);
      const tenant = await tx.query.tenants.findFirst({ columns: { settings: true } });
      const timeZone = resolveTenantSettings(tenant?.settings).locale.timezone;
      return body(tx, reportScope(query, timeZone));
    });
  }
}

type GroupRow = {
  checks: number;
  covers: number;
  net_sales: string;
};

interface ReportScope {
  timeZone: string;
  range: { from: string; to: string; days: number };
  /** `column` fell on one of the window's days, at the business. */
  within: (column: string) => SQL;
  /** `column` is the branch asked for, or one this person can see. */
  branch: (column: string) => SQL;
}

function reportScope(query: { branchId?: string | undefined; from?: string | undefined; to?: string | undefined }, timeZone: string): ReportScope {
  const range = reportWindow(query, timeZone);
  return {
    timeZone,
    range,
    within: (column) =>
      sql`${sql.raw(column)} >= (${range.from}::date::timestamp AT TIME ZONE ${timeZone})
          AND ${sql.raw(column)} < ((${range.to}::date + 1)::timestamp AT TIME ZONE ${timeZone})`,
    branch: (column) => {
      if (query.branchId) return sql`${sql.raw(column)} = ${query.branchId}::uuid`;
      const scope = branchScope();
      return scope ? sql`${sql.raw(column)} IN (${sql.join(scope.map((id) => sql`${id}::uuid`), sql`, `)})` : sql`true`;
    },
  };
}

/**
 * The days a report covers: the ones asked for, or the last 30 ending today
 * at the business. Today in Dubai, not on the server, which runs in UTC and
 * would still be on yesterday for the first four hours of trading.
 */
export function reportWindow(
  query: { from?: string | undefined; to?: string | undefined },
  timeZone: string,
  now: Date = new Date(),
): { from: string; to: string; days: number } {
  const to = query.to ?? localDate(now, timeZone);
  const from = query.from ?? shiftDays(to, -29);
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
  if (days < 1) throw new AppError(ERROR_CODES.VALIDATION_FAILED, "The start date is after the end date.");
  if (days > MAX_REPORT_DAYS) throw new AppError(ERROR_CODES.VALIDATION_FAILED, `A report covers at most ${MAX_REPORT_DAYS} days.`);
  return { from, to, days };
}

function localDate(at: Date, timeZone: string): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

function shiftDays(date: string, days: number): string {
  const shifted = new Date(`${date}T00:00:00Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}

/** How many times the average table was sat each day. Null with no tables to divide by. */
export function turnsPerTablePerDay(seatings: number, tables: number, days: number): string | null {
  if (tables <= 0 || days <= 0) return null;
  const hundredths = Math.round((seatings * 100) / (tables * days));
  return (hundredths / 100).toFixed(2);
}

/** `part` as a percentage of `whole`, to two places. Null when there is no whole to be a share of. */
export function shareOf(part: Money.Minor4, whole: Money.Minor4): string | null {
  if (whole === 0n) return null;
  // Minor4 over Minor4 cancels the scale: 10^4 restores it and 100 makes it a percentage.
  return Money.toDecimalString(Money.divideRoundHalfUp(part * 1_000_000n, whole), 2);
}

/** An average per check, per cover or per seating. Null when there were none. */
export function perEach(total: Money.Minor4, count: number): string | null {
  return count > 0 ? money(Money.divideBy(total, count)) : null;
}

function sumOf(values: string[]): Money.Minor4 {
  return values.reduce((acc, v) => Money.add(acc, Money.toMinor(v)), 0n as Money.Minor4);
}

function money(amount: Money.Minor4): string {
  return Money.toDecimalString(amount, 2);
}

function group(r: GroupRow) {
  const net = Money.toMinor(r.net_sales);
  return { checks: r.checks, covers: r.covers, netSales: money(net), averageCheck: perEach(net, r.checks), perCover: perEach(net, r.covers) };
}

function sumGroups(rows: GroupRow[]) {
  return group({
    checks: rows.reduce((n, r) => n + r.checks, 0),
    covers: rows.reduce((n, r) => n + r.covers, 0),
    net_sales: Money.toDecimalString(sumOf(rows.map((r) => r.net_sales)), 4),
  });
}
