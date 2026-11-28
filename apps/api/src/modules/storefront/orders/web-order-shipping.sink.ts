import { eq, schema, type Transaction } from "@devsfleet/db";
import type { WebOrderStatus } from "@devsfleet/shared-types";
import { Injectable, type OnModuleInit } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { RequestContext } from "../../../common/context/request-context.js";
import { CourierShipmentsService } from "../../couriers/courier-shipments.service.js";
import type { CourierStatusSink, ShipmentChange } from "../../couriers/status-sink.js";
import { StorefrontResolver } from "../context/storefront-resolver.service.js";
import { WebOrdersService } from "./web-orders.service.js";

/** Before dispatch: the steps a courier booking can move an order on from. */
const NOT_YET_PACKED: WebOrderStatus[] = ["placed", "confirmed"];
const NOT_YET_SHIPPED: WebOrderStatus[] = ["placed", "confirmed", "packed"];

/**
 * What a courier's news means for a web order.
 *
 *  booked        the order is packed (staff booked it, so it is ready to go)
 *  dispatched    the order is shipped, and the shopper is told (order_shipped)
 *  delivered     nothing yet: the shipment waits for staff to confirm, because
 *                confirming makes the sale and tax invoice under a staff member
 *                (see OrderDeskService.handOver); the order desk shows a banner
 *
 * Orders only move forward here and never past "shipped": cancelling a
 * returned order and handing over a delivered one are staff actions.
 */
@Injectable()
export class WebOrderShippingSink implements CourierStatusSink, OnModuleInit {
  constructor(
    private readonly couriers: CourierShipmentsService,
    private readonly webOrders: WebOrdersService,
    private readonly resolver: StorefrontResolver,
  ) {}

  onModuleInit(): void {
    this.couriers.registerSink(this);
  }

  /**
   * Notifications and order views need the storefront's scope. A staff request
   * may not have attached it yet; a webhook or the sweep has no request at all.
   */
  async inTenantContext<T>(tenantId: string, fn: () => Promise<T>): Promise<T> {
    const current = RequestContext.get();
    if (current?.storefront?.tenantId === tenantId) return fn();
    const storefront = await this.resolver.forTenant(tenantId, { evenIfDark: true });
    if (current && current.tenantId === tenantId) {
      if (storefront) RequestContext.setStorefront(storefront);
      return fn();
    }
    return RequestContext.run({ requestId: `courier-${randomUUID()}`, startedAt: Date.now() }, async () => {
      if (storefront) RequestContext.setStorefront(storefront);
      return fn();
    });
  }

  async shipmentChanged(tx: Transaction, change: ShipmentChange): Promise<void> {
    const web = await tx.query.webOrders.findFirst({ where: (t, { eq: e }) => e(t.orderId, change.orderId), columns: { status: true, deliveryMethod: true } });
    if (!web || web.deliveryMethod !== "courier") return;

    if (change.dispatched && NOT_YET_SHIPPED.includes(web.status)) {
      await this.move(tx, change.orderId, "shipped", change.to === "booked" ? `Booked with ${change.courierName}.` : `Collected by ${change.courierName}.`, change.actorId);
      return;
    }
    if (change.to === "booked" && NOT_YET_PACKED.includes(web.status)) {
      // Packing tells the shopper nothing new; their message comes when the parcel leaves.
      await this.move(tx, change.orderId, "packed", `Booked with ${change.courierName}.`, change.actorId, false);
    }
  }

  private async move(tx: Transaction, orderId: string, to: WebOrderStatus, note: string, actorId: string | null, notify = true) {
    await tx.update(schema.webOrders).set({ status: to }).where(eq(schema.webOrders.orderId, orderId));
    await this.webOrders.recordEvent(tx, orderId, to, note, actorId, { notify });
  }
}
