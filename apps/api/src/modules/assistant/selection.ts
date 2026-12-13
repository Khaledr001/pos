import { and, eq, inArray, schema, type Transaction } from "@devsfleet/db";
import type { AssistantResultKind } from "@devsfleet/shared-types";
import { branchFilter } from "../../common/context/branch-scope.js";
import { clean } from "./tools/tool.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The rows a person ticked, as the model should read them: a name, and the
 * ids its tools take. A bare id is not enough — a low-stock row is a product
 * *variant*, and `get_product` wants the product — so without this the model
 * guesses, and a guess here names the wrong item.
 *
 * Read from the database, not from what the browser sent: the names are the
 * records', and an id the person can't see simply drops out.
 */
export async function describeSelection(tx: Transaction, kind: AssistantResultKind, rawIds: string[]): Promise<string[]> {
  // A stock row's id is "<variantId>:<branchId>"; the variant is what matters.
  const ids = [...new Set(rawIds.map((id) => id.split(":")[0]!).filter((id) => UUID.test(id)))];
  if (!ids.length) return [];

  switch (kind) {
    case "products": {
      const rows = await tx
        .select({ id: schema.products.id, name: schema.products.name, sku: schema.products.sku })
        .from(schema.products)
        .where(inArray(schema.products.id, ids));
      return rows.map((r) => `- ${clean(r.name)} [SKU ${clean(r.sku, 30)}] productId:${r.id}`);
    }
    case "stock":
    case "low_stock":
    case "reorder":
    case "top_products": {
      const rows = await tx
        .select({
          variantId: schema.productVariants.id,
          variantName: schema.productVariants.variantName,
          sku: schema.productVariants.sku,
          productId: schema.products.id,
          productName: schema.products.name,
        })
        .from(schema.productVariants)
        .innerJoin(schema.products, eq(schema.productVariants.productId, schema.products.id))
        .where(inArray(schema.productVariants.id, ids));
      return rows.map(
        (r) =>
          `- ${clean(r.productName)}${r.variantName && r.variantName !== "Default" ? ` (${clean(r.variantName, 30)})` : ""} [SKU ${clean(r.sku, 30)}] productId:${r.productId} variantId:${r.variantId}`,
      );
    }
    case "sales": {
      const rows = await tx
        .select({ id: schema.sales.id, saleNumber: schema.sales.saleNumber })
        .from(schema.sales)
        .where(and(inArray(schema.sales.id, ids), branchFilter(schema.sales.branchId)));
      return rows.map((r) => `- sale ${clean(r.saleNumber, 30)} saleId:${r.id}`);
    }
    case "customers": {
      const rows = await tx
        .select({ id: schema.customers.id, name: schema.customers.name })
        .from(schema.customers)
        .where(inArray(schema.customers.id, ids));
      return rows.map((r) => `- ${clean(r.name, 60)} customerId:${r.id}`);
    }
    default:
      return [];
  }
}
