import { and, eq, isNull, schema } from "@devsfleet/db";
import { hasPermission, type PermissionGrant } from "@devsfleet/shared-types";
import { Injectable, Logger } from "@nestjs/common";
import { RequestContext } from "../../../common/context/request-context.js";
import { TenantDatabase } from "../../../database/tenant-database.service.js";
import { NotificationsGateway } from "../../notifications/notifications.gateway.js";
import { NotificationsService } from "../../notifications/notifications.service.js";

/** No fan-out grows unbounded from one review. */
const MAX_RECIPIENTS = 50;

/**
 * Tells the staff who can approve reviews that one is waiting.
 *
 * Keyed on the product, so ten reviews of one shoe before anyone looks are
 * one unread notification that keeps refreshing, not ten. Best effort and
 * after the review is saved: a notification that fails to send must never
 * lose the shopper's words.
 */
@Injectable()
export class ReviewNotifier {
  private readonly logger = new Logger(ReviewNotifier.name);

  constructor(
    private readonly db: TenantDatabase,
    private readonly notifications: NotificationsService,
    private readonly gateway: NotificationsGateway,
  ) {}

  async reviewWaiting(productId: string, productName: string, rating: number): Promise<void> {
    const tenantId = RequestContext.requireTenantId();
    try {
      const staff = await this.db.runAs(tenantId, (tx) =>
        tx
          .select({ id: schema.users.id, permissions: schema.roles.permissions })
          .from(schema.users)
          .innerJoin(schema.roles, eq(schema.users.roleId, schema.roles.id))
          .where(and(eq(schema.users.isActive, true), isNull(schema.users.deletedAt))),
      );
      const moderators = staff.filter((u) => hasPermission(u.permissions as PermissionGrant[], "storefront:write")).slice(0, MAX_RECIPIENTS);
      for (const user of moderators) {
        const notification = await this.notifications.notify({
          tenantId,
          userId: user.id,
          type: "system",
          title: "Review waiting for approval",
          message: `A ${rating}-star review of ${productName} is waiting in Online Store → Reviews.`,
          referenceType: "product_reviews",
          referenceId: productId,
        });
        this.gateway.pushToUser(tenantId, user.id, notification);
      }
    } catch (error) {
      this.logger.error({ err: error, productId }, "Failed to tell staff about a new review");
    }
  }
}
