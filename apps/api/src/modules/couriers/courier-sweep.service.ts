import { eq, schema, sql } from "@devsfleet/db";
import { trialStatus } from "@devsfleet/shared-types";
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Env } from "../../config/env.js";
import { TenantDatabase } from "../../database/tenant-database.service.js";
import { CourierShipmentsService } from "./courier-shipments.service.js";
import { POLL_LEASE_MS } from "./shipment-policy.js";

const SWEEP_EVERY_MS = 60_000;
const TENANT_LIMIT = 50;
const BATCH_PER_TENANT = 20;

/**
 * Asks couriers about parcels that are due a check: couriers without webhooks
 * all the time, couriers with webhooks now and then (webhooks get lost), and
 * bookings whose answer never arrived.
 *
 * A plain interval like the e-invoicing and notification sweeps. Shipments are
 * claimed in one statement with `FOR UPDATE SKIP LOCKED` and leased (their next
 * poll pushed ten minutes out), so two API instances never poll the same one;
 * the courier is called with no transaction open.
 */
@Injectable()
export class CourierSweepService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CourierSweepService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly db: TenantDatabase,
    private readonly shipments: CourierShipmentsService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  onModuleInit(): void {
    if (this.config.get("NODE_ENV", { infer: true }) === "test") return;
    this.timer = setInterval(() => void this.sweep(), SWEEP_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Returns how many shipments were checked. Never throws. */
  async sweep(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const due = await this.db.runAsPlatformAdmin((tx) =>
        tx
          .selectDistinct({
            tenantId: schema.webShipments.tenantId,
            isActive: schema.tenants.isActive,
            deletedAt: schema.tenants.deletedAt,
            suspendedAt: schema.tenants.suspendedAt,
            planId: schema.tenants.planId,
            trialEndsAt: schema.tenants.trialEndsAt,
          })
          .from(schema.webShipments)
          .innerJoin(schema.tenants, eq(schema.tenants.id, schema.webShipments.tenantId))
          .where(sql`${schema.webShipments.nextPollAt} <= now() AND ${schema.webShipments.status} NOT IN ('delivered', 'partially_delivered', 'returned', 'cancelled', 'failed')`)
          .limit(TENANT_LIMIT),
      );

      let checked = 0;
      for (const t of due) {
        // A suspended business or a lapsed trial gets no work done for it, as everywhere else.
        if (!t.isActive || t.deletedAt || t.suspendedAt) continue;
        if (trialStatus(t.planId, t.trialEndsAt, new Date()).expired) continue;
        checked += await this.sweepTenant(t.tenantId);
      }
      if (checked > 0) this.logger.log(`Checked ${checked} courier shipment(s)`);
      return checked;
    } catch (error) {
      this.logger.error({ err: error }, "Courier sweep failed");
      return 0;
    } finally {
      this.running = false;
    }
  }

  /** Claim and check one tenant's due shipments. Public for tests. */
  async sweepTenant(tenantId: string): Promise<number> {
    const claimed = await this.db.runAs(tenantId, (tx) =>
      tx.execute<{ id: string }>(sql`
        UPDATE web_shipments
           SET next_poll_at = now() + make_interval(secs => ${POLL_LEASE_MS / 1000})
         WHERE id IN (
           SELECT id FROM web_shipments
            WHERE next_poll_at <= now()
              AND status NOT IN ('delivered', 'partially_delivered', 'returned', 'cancelled', 'failed')
            ORDER BY next_poll_at
            LIMIT ${BATCH_PER_TENANT}
              FOR UPDATE SKIP LOCKED)
        RETURNING id`),
    );
    for (const row of claimed) await this.shipments.poll(tenantId, row.id);
    return claimed.length;
  }
}
