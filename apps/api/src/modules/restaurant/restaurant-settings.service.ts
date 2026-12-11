import { eq, schema, sql, type Transaction } from "@devsfleet/db";
import {
  RESTAURANT_ROLE_GRANTS,
  WAITER_ROLE_NAME,
  WAITER_ROLE_PERMISSIONS,
  resolvePlan,
  resolveTenantSettings,
  type PermissionGrant,
  type RestaurantSettings,
} from "@devsfleet/shared-types";
import { AppError, ERROR_CODES } from "@devsfleet/shared-utils";
import { Injectable } from "@nestjs/common";
import { RequestContext } from "../../common/context/request-context.js";
import { TenantDatabase } from "../../database/tenant-database.service.js";
import type { UpdateRestaurantSettingsDto } from "./dto.js";

export interface RestaurantSettingsView {
  settings: RestaurantSettings;
  /** Whether the tenant's plan includes the module at all; the admin explains an upgrade when not. */
  planIncludes: boolean;
  /** On and usable: switched on, and the plan includes it. */
  active: boolean;
}

@Injectable()
export class RestaurantSettingsService {
  constructor(private readonly db: TenantDatabase) {}

  async get(): Promise<RestaurantSettingsView> {
    return this.db.run(async (tx) => view(await currentSettings(tx)));
  }

  /**
   * Change the restaurant settings, written as a jsonb merge of the
   * `restaurant` key only, like the tenant settings endpoint: nothing else in
   * the settings blob is read back and rewritten.
   *
   * Switching the module ON needs the plan's `restaurant` feature. The first
   * time it is switched on, the existing manager and cashier roles get the
   * restaurant permissions they need (added, never taken away) and a Waiter
   * role is created; a retail tenant never sees either.
   */
  async update(patch: UpdateRestaurantSettingsDto): Promise<RestaurantSettingsView> {
    const tenantId = RequestContext.requireTenantId();
    const plan = resolvePlan(RequestContext.requireUser().planId);

    return this.db.run(async (tx) => {
      const current = await currentSettings(tx);
      const next: RestaurantSettings = {
        ...current,
        ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
        ...(patch.orderTypes ? { orderTypes: [...new Set(patch.orderTypes)] } : {}),
        ...(patch.defaultOrderType ? { defaultOrderType: patch.defaultOrderType } : {}),
        ...(patch.tipsEnabled !== undefined ? { tipsEnabled: patch.tipsEnabled } : {}),
        ...(patch.retailTools !== undefined ? { retailTools: patch.retailTools } : {}),
        serviceCharge: {
          ...current.serviceCharge,
          ...(patch.serviceCharge?.percent !== undefined ? { percent: patch.serviceCharge.percent } : {}),
          ...(patch.serviceCharge?.orderTypes ? { orderTypes: [...new Set(patch.serviceCharge.orderTypes)] } : {}),
          ...(patch.serviceCharge?.taxable !== undefined ? { taxable: patch.serviceCharge.taxable } : {}),
          ...(patch.serviceCharge?.minCovers !== undefined ? { minCovers: patch.serviceCharge.minCovers } : {}),
        },
      };

      if (next.enabled && !current.enabled && !plan.features.restaurant) {
        throw new AppError(
          ERROR_CODES.PLAN_LIMIT_EXCEEDED,
          `Your ${plan.name} plan doesn't include the restaurant module. Upgrade to switch it on.`,
          { feature: "restaurant", plan: plan.id },
        );
      }
      // A default the till doesn't offer would open every order on a type it can't take.
      if (!next.orderTypes.includes(next.defaultOrderType)) {
        next.defaultOrderType = next.orderTypes[0]!;
      }

      await tx
        .update(schema.tenants)
        .set({ settings: sql`coalesce(${schema.tenants.settings}, '{}'::jsonb) || ${JSON.stringify({ restaurant: next })}::jsonb` })
        .where(eq(schema.tenants.id, tenantId));

      if (next.enabled && !current.enabled) await grantRestaurantRoles(tx, tenantId);

      return view(next, plan.features.restaurant);
    });
  }
}

async function currentSettings(tx: Transaction): Promise<RestaurantSettings> {
  const tenant = await tx.query.tenants.findFirst({ columns: { settings: true } });
  return resolveTenantSettings(tenant?.settings).restaurant;
}

function view(settings: RestaurantSettings, planIncludes = resolvePlan(RequestContext.requireUser().planId).features.restaurant): RestaurantSettingsView {
  // The same rule as restaurantActive(), from the restaurant block alone.
  return { settings, planIncludes, active: settings.enabled && planIncludes };
}

/**
 * Give the system roles the restaurant permissions they need, and create the
 * Waiter role if this tenant has none. Idempotent: switching the module off
 * and on again adds nothing twice, and a permission an owner removed from a
 * role afterwards is only restored by switching it off and on.
 */
async function grantRestaurantRoles(tx: Transaction, tenantId: string): Promise<void> {
  const roles = await tx.select({ id: schema.roles.id, name: schema.roles.name, permissions: schema.roles.permissions }).from(schema.roles);

  for (const role of roles) {
    const grants = RESTAURANT_ROLE_GRANTS[role.name];
    if (!grants) continue;
    const held = new Set<PermissionGrant>(role.permissions);
    if (held.has("*")) continue;
    const missing = grants.filter((p) => !held.has(p));
    if (missing.length === 0) continue;
    await tx
      .update(schema.roles)
      .set({ permissions: [...role.permissions, ...missing] })
      .where(eq(schema.roles.id, role.id));
  }

  if (!roles.some((r) => r.name === WAITER_ROLE_NAME)) {
    await tx.insert(schema.roles).values({
      tenantId,
      name: WAITER_ROLE_NAME,
      description: "Takes orders at the till. Can't void, discount, or handle the cash drawer.",
      permissions: [...WAITER_ROLE_PERMISSIONS],
      isSystem: false,
    });
  }
}
