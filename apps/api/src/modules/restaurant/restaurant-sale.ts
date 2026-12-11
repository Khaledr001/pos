import { and, asc, eq, inArray, isNull, schema, type Transaction } from "@devsfleet/db";
import {
  hasPermission,
  type ModifierSnapshot,
  type OrderType,
  type PermissionGrant,
  type TaxCategory,
  type TenantSettings,
} from "@devsfleet/shared-types";
import { AppError, ERROR_CODES, Money, type ChargeInput } from "@devsfleet/shared-utils";
import {
  expectedServiceChargePercent,
  resolveModifiers,
  serviceChargeInput,
  serviceChargeTax,
  settleServiceChargePercent,
  type OfferedGroup,
} from "./pricing.js";

/** The restaurant parts of a sale as the till sends them. All optional; none on a retail sale. */
export interface RestaurantSaleInput {
  orderType?: OrderType | undefined;
  orderNumber?: string | undefined;
  covers?: number | undefined;
  serviceChargePercent?: number | undefined;
  tipAmount?: string | undefined;
  lines: {
    variantId: string;
    modifiers?: { modifierId: string; priceDelta?: string | undefined }[] | undefined;
    kitchenNote?: string | undefined;
  }[];
}

export interface RestaurantSalePlan {
  /** Index-aligned with the sale's lines. */
  lines: { delta: Money.Minor4; modifiers: ModifierSnapshot[] | null; kitchenNote: string | null }[];
  charges: ChargeInput[];
  tip: Money.Minor4;
  sale: {
    orderType: OrderType | null;
    orderNumber: string | null;
    covers: number | null;
    serviceChargePercent: number | null;
    serviceChargeTaxPercent: string | null;
    serviceChargeTaxCategory: TaxCategory | null;
  };
}

/** True when the sale carries anything only a restaurant sends. */
export function usesRestaurant(input: RestaurantSaleInput): boolean {
  return (
    input.orderType !== undefined ||
    input.orderNumber !== undefined ||
    input.covers !== undefined ||
    input.serviceChargePercent !== undefined ||
    input.tipAmount !== undefined ||
    input.lines.some((l) => (l.modifiers?.length ?? 0) > 0 || !!l.kitchenNote)
  );
}

/**
 * The restaurant module's part of creating a sale. Returns null for a retail
 * sale, and the sale service then runs exactly as it always has.
 *
 * Gated on the tenant's setting alone, not the plan: a till that took this
 * order while the module was on has already printed the bill, and a plan
 * change between the meal and the push must not refuse it. The plan governs
 * switching the module on, the admin screens and what terminals are told.
 */
export async function prepareRestaurantSale(
  tx: Transaction,
  input: RestaurantSaleInput & {
    settings: TenantSettings;
    permissions: readonly PermissionGrant[];
    productIdOf: (variantId: string) => string | undefined;
    productNameOf: (variantId: string) => string;
  },
): Promise<RestaurantSalePlan | null> {
  if (!usesRestaurant(input)) return null;

  const { settings } = input;
  if (!settings.restaurant.enabled) {
    throw new AppError(ERROR_CODES.RESTAURANT_NOT_ENABLED, "This business hasn't switched on the restaurant module.");
  }
  if (input.tipAmount !== undefined && Money.isPositive(Money.toMinor(input.tipAmount)) && !settings.restaurant.tipsEnabled) {
    throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Tips are switched off for this business.");
  }

  const productIds = [
    ...new Set(input.lines.filter((l) => (l.modifiers?.length ?? 0) > 0).map((l) => input.productIdOf(l.variantId)).filter((id): id is string => !!id)),
  ];
  const offeredBy = await loadOfferedGroups(tx, productIds);
  const mayUndercut = hasPermission(input.permissions, "price:override");

  const lines = input.lines.map((line) => {
    const chosen = line.modifiers ?? [];
    const kitchenNote = line.kitchenNote?.trim() || null;
    if (chosen.length === 0) return { delta: 0n, modifiers: null, kitchenNote };
    const productId = input.productIdOf(line.variantId);
    const resolved = resolveModifiers({
      productName: input.productNameOf(line.variantId),
      offered: (productId && offeredBy.get(productId)) || [],
      chosen,
      mayUndercut,
    });
    return { delta: resolved.delta, modifiers: resolved.snapshot, kitchenNote };
  });

  const orderType = input.orderType ?? null;
  if (orderType && !settings.restaurant.orderTypes.includes(orderType)) {
    throw new AppError(ERROR_CODES.VALIDATION_FAILED, `This business doesn't take ${orderType.replace("_", "-")} orders.`);
  }

  const percent = settleServiceChargePercent({
    applied: input.serviceChargePercent,
    expected: expectedServiceChargePercent(settings, orderType, input.covers),
    mayWaive: hasPermission(input.permissions, "restaurant:waive_service_charge"),
  });
  const tax = serviceChargeTax(settings);

  return {
    lines,
    charges: percent > 0 ? [serviceChargeInput(percent, settings)] : [],
    tip: input.tipAmount !== undefined ? Money.toMinor(input.tipAmount) : 0n,
    sale: {
      orderType,
      orderNumber: input.orderNumber?.trim() || null,
      covers: input.covers ?? null,
      serviceChargePercent: percent > 0 ? percent : null,
      serviceChargeTaxPercent: percent > 0 ? tax.taxPercent : null,
      serviceChargeTaxCategory: percent > 0 ? tax.taxCategory : null,
    },
  };
}

/** What each dish offers now: its active groups, each with its active modifiers, in order. */
export async function loadOfferedGroups(tx: Transaction, productIds: string[]): Promise<Map<string, OfferedGroup[]>> {
  const result = new Map<string, OfferedGroup[]>();
  if (productIds.length === 0) return result;

  const rows = await tx
    .select({
      productId: schema.productModifierGroups.productId,
      groupId: schema.modifierGroups.id,
      groupName: schema.modifierGroups.name,
      minSelect: schema.modifierGroups.minSelect,
      maxSelect: schema.modifierGroups.maxSelect,
      modifierId: schema.modifiers.id,
      modifierName: schema.modifiers.name,
      priceDelta: schema.modifiers.priceDelta,
    })
    .from(schema.productModifierGroups)
    .innerJoin(schema.modifierGroups, eq(schema.modifierGroups.id, schema.productModifierGroups.groupId))
    .innerJoin(schema.modifiers, eq(schema.modifiers.groupId, schema.modifierGroups.id))
    .where(
      and(
        inArray(schema.productModifierGroups.productId, productIds),
        isNull(schema.productModifierGroups.deletedAt),
        eq(schema.modifierGroups.isActive, true),
        isNull(schema.modifierGroups.deletedAt),
        eq(schema.modifiers.isActive, true),
        isNull(schema.modifiers.deletedAt),
      ),
    )
    .orderBy(asc(schema.productModifierGroups.sortOrder), asc(schema.modifiers.sortOrder));

  for (const row of rows) {
    const groups = result.get(row.productId) ?? [];
    let group = groups.find((g) => g.groupId === row.groupId);
    if (!group) {
      group = { groupId: row.groupId, groupName: row.groupName, minSelect: row.minSelect, maxSelect: row.maxSelect, modifiers: [] };
      groups.push(group);
      result.set(row.productId, groups);
    }
    group.modifiers.push({ id: row.modifierId, name: row.modifierName, priceDelta: row.priceDelta });
  }
  return result;
}
