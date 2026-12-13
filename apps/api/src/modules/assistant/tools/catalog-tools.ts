import { AppError, ERROR_CODES } from "@devsfleet/shared-utils";
import { z } from "zod";
import type { InventoryService } from "../../inventory/inventory.service.js";
import type { ProductsService } from "../../products/products.service.js";
import type { ReorderService } from "../../reorder/reorder.service.js";
import {
  BranchInput,
  PANEL_PAGE_SIZE,
  SUMMARY_ROWS,
  clean,
  defineTool,
  money,
  plural,
  qty,
  resolveBranch,
  where,
  type AssistantTool,
  type ToolContext,
  link,
} from "./tool.js";

interface ProductRow {
  id: string;
  sku: string;
  name: string;
  categoryName: string | null;
  brandName: string | null;
  unitAbbr: string | null;
  variantCount: number;
  minPrice: string | null;
  maxPrice: string | null;
  isActive: boolean;
}

interface StockRow {
  variantId: string;
  sku: string;
  variantName: string | null;
  productName: string;
  branchId: string;
  branchName: string;
  unitAbbr: string | null;
  quantity: string;
  available: string;
  minStock: string | null;
}

interface LowStockRow {
  variantId: string;
  sku: string;
  variantName: string | null;
  productName: string;
  branchName: string;
  available: string;
  minStock: string | null;
  reorderQuantity: string | null;
  shortfall: string;
}

/** "Default" is what a product with no variants calls its only one; it says nothing. */
const name = (product: string, variant: string | null | undefined) =>
  variant && variant !== "Default" ? `${clean(product, 60)} (${clean(variant, 30)})` : clean(product, 80);

function priceRange(row: ProductRow, currency: string): string {
  if (!row.minPrice) return "no price";
  return row.minPrice === row.maxPrice || !row.maxPrice
    ? money(row.minPrice, currency)
    : `${money(row.minPrice, currency)}–${money(row.maxPrice)}`;
}

export function catalogTools(deps: {
  products: ProductsService;
  inventory: InventoryService;
  reorder: ReorderService;
}): AssistantTool[] {
  const SearchProducts = z.object({
    query: z.string().trim().min(1).max(100).describe("Words from the name, a SKU or a barcode."),
  });

  const searchProducts = defineTool({
    name: "search_products",
    description:
      "Find products in the catalogue by name, SKU or barcode. Returns matches with price and category. Use get_product for one product's variants and prices, check_stock for quantities.",
    input: SearchProducts,
    permissions: ["product:read"],
    step: "Searched products",
    topic: "the product catalogue",
    async run(input, ctx) {
      const page = (await deps.products.list({
        q: input.query,
        page: 1,
        limit: PANEL_PAGE_SIZE,
        includeInactive: false,
        sortBy: "name",
        sortOrder: "asc",
      })) as { items: ProductRow[]; meta: { total: number } };
      const total = page.meta.total;
      const lines = page.items
        .slice(0, SUMMARY_ROWS)
        .map((p, i) => `${i + 1}. ${clean(p.name)} [SKU ${clean(p.sku, 30)}] id:${p.id} · ${priceRange(p, ctx.currency)}${p.categoryName ? ` · ${clean(p.categoryName, 30)}` : ""}`);
      return {
        summary:
          total === 0
            ? `No products match "${clean(input.query, 40)}".`
            : `${plural(total, "product")} match "${clean(input.query, 40)}"${total > SUMMARY_ROWS ? ` (first ${SUMMARY_ROWS} shown; all are in the panel)` : ""}:\n${lines.join("\n")}`,
        detail: plural(total, "match", "matches"),
        result: total
          ? { kind: "products", label: `Products matching "${clean(input.query, 40)}"`, query: input, itemIds: page.items.map((p) => p.id), total }
          : undefined,
      };
    },
    panel: {
      kind: "products",
      async page(input, pageNo, ctx) {
        const page = (await deps.products.list({
          q: input.query,
          page: pageNo,
          limit: PANEL_PAGE_SIZE,
          includeInactive: false,
          sortBy: "name",
          sortOrder: "asc",
        })) as { items: ProductRow[]; meta: { total: number } };
        return {
          columns: [
            { key: "name", label: "Product" },
            { key: "sku", label: "SKU" },
            { key: "category", label: "Category" },
            { key: "price", label: "Price", align: "end" },
          ],
          rows: page.items.map((p) => ({
            id: p.id,
            name: clean(p.name, 120),
            sku: p.sku,
            category: p.categoryName,
            price: priceRange(p, ctx.currency),
          })),
          total: page.meta.total,
          href: link("/products", { q: input.query }),
        };
      },
    },
  });

  const GetProduct = z.object({ productId: z.string().uuid().describe("The product's id, from search_products.") });

  const getProduct = defineTool({
    name: "get_product",
    description: "One product's details: its variants, SKUs, barcodes, selling prices and minimum stock. Cost is included only when the user may see cost.",
    input: GetProduct,
    permissions: ["product:read"],
    step: "Opened a product",
    topic: "product details",
    async run(input, ctx) {
      const product = (await deps.products.findById(input.productId)) as {
        id: string;
        name: string;
        sku: string;
        isActive: boolean;
        variants: Array<{
          id: string;
          variantName: string | null;
          sku: string;
          barcode: string | null;
          minStock: string | null;
          sellingPrice: string | null;
          minSellingPrice: string | null;
          purchasePrice?: string | null;
        }>;
      };
      const lines = product.variants.slice(0, 10).map((v) => {
        const parts = [
          `${v.variantName && v.variantName !== "Default" ? clean(v.variantName, 40) : "Standard"} [SKU ${clean(v.sku, 30)}] variantId:${v.id}`,
          `price ${money(v.sellingPrice, ctx.currency)}`,
          v.minSellingPrice ? `floor ${money(v.minSellingPrice)}` : null,
          v.purchasePrice !== undefined ? `cost ${money(v.purchasePrice)}` : null,
          v.minStock ? `min stock ${qty(v.minStock)}` : null,
          v.barcode ? `barcode ${clean(v.barcode, 30)}` : null,
        ];
        return `- ${parts.filter(Boolean).join(" · ")}`;
      });
      return {
        summary: `${clean(product.name)} [SKU ${clean(product.sku, 30)}]${product.isActive ? "" : " (inactive)"}, ${plural(product.variants.length, "variant")}:\n${lines.join("\n")}\nFor quantities on hand, use check_stock.`,
        detail: clean(product.name, 40),
      };
    },
  });

  const CheckStock = z.object({
    query: z.string().trim().max(100).optional().describe("Words from the product name, or a SKU. Leave out for all stock."),
    branch: BranchInput,
  });

  const stockPage = async (input: z.infer<typeof CheckStock>, pageNo: number, ctx: ToolContext) => {
    const branch = resolveBranch(input.branch, ctx);
    const page = (await deps.inventory.listStock({
      q: input.query || undefined,
      branchId: branch?.id,
      page: pageNo,
      limit: PANEL_PAGE_SIZE,
      lowStockOnly: false,
      sortBy: "productName",
      sortOrder: "asc",
    })) as { items: StockRow[]; meta: { total: number } };
    return { branch, page };
  };

  const checkStock = defineTool({
    name: "check_stock",
    description: "Quantities on hand and available (on hand less reserved) per branch, for products matching a name or SKU.",
    input: CheckStock,
    permissions: ["inventory:read"],
    step: "Checked stock",
    topic: "stock levels",
    async run(input, ctx) {
      const { branch, page } = await stockPage(input, 1, ctx);
      const total = page.meta.total;
      const lines = page.items
        .slice(0, SUMMARY_ROWS * 2)
        .map((r) => `- ${name(r.productName, r.variantName)} [SKU ${clean(r.sku, 30)}] · ${clean(r.branchName, 30)}: on hand ${qty(r.quantity)}${r.unitAbbr ? ` ${clean(r.unitAbbr, 8)}` : ""}, available ${qty(r.available)}${r.minStock ? `, min ${qty(r.minStock)}` : ""}`);
      const subject = input.query ? `"${clean(input.query, 40)}"` : "all products";
      return {
        summary:
          total === 0
            ? `No stock records for ${subject} ${where(branch, ctx)}.`
            : `Stock for ${subject} ${where(branch, ctx)}: ${plural(total, "row")}${total > lines.length ? ` (first ${lines.length} shown)` : ""}.\n${lines.join("\n")}`,
        detail: plural(total, "stock row"),
        result: total
          ? {
              kind: "stock",
              label: `Stock · ${input.query ? clean(input.query, 40) : "all"}${branch ? ` · ${clean(branch.name, 30)}` : ""}`,
              query: input,
              itemIds: page.items.map((r) => r.variantId),
              total,
            }
          : undefined,
      };
    },
    panel: {
      kind: "stock",
      async page(input, pageNo, ctx) {
        const { page } = await stockPage(input, pageNo, ctx);
        return {
          columns: [
            { key: "name", label: "Product" },
            { key: "sku", label: "SKU" },
            { key: "branch", label: "Branch" },
            { key: "onHand", label: "On hand", align: "end" },
            { key: "available", label: "Available", align: "end" },
          ],
          rows: page.items.map((r) => ({
            id: `${r.variantId}:${r.branchId}`,
            name: name(r.productName, r.variantName),
            sku: r.sku,
            branch: r.branchName,
            onHand: qty(r.quantity),
            available: qty(r.available),
          })),
          total: page.meta.total,
          href: link("/inventory", { q: input.query, branch: resolveBranch(input.branch, ctx)?.id }),
        };
      },
    },
  });

  const LowStock = z.object({ branch: BranchInput });

  const lowStock = defineTool({
    name: "low_stock",
    description: "Items at or below their minimum stock, most short first. The list a buyer works down.",
    input: LowStock,
    permissions: ["inventory:read"],
    step: "Checked low stock",
    topic: "low stock",
    async run(input, ctx) {
      const branch = resolveBranch(input.branch, ctx);
      const rows = (await deps.inventory.lowStock(branch?.id)) as LowStockRow[];
      const lines = rows
        .slice(0, SUMMARY_ROWS)
        .map((r, i) => `${i + 1}. ${name(r.productName, r.variantName)} [SKU ${clean(r.sku, 30)}] · ${clean(r.branchName, 30)} · available ${qty(r.available)} of min ${qty(r.minStock)} · short ${qty(r.shortfall)}`);
      return {
        summary:
          rows.length === 0
            ? `Nothing is below its minimum stock ${where(branch, ctx)}.`
            : `${plural(rows.length, "item")} at or below minimum ${where(branch, ctx)}${rows.length >= 200 ? " (the list stops at 200)" : ""}. Most short:\n${lines.join("\n")}`,
        detail: plural(rows.length, "item"),
        result: rows.length
          ? {
              kind: "low_stock",
              label: `Low stock ${where(branch, ctx)}`,
              query: input,
              itemIds: rows.map((r) => r.variantId),
              total: rows.length,
            }
          : undefined,
      };
    },
    panel: {
      kind: "low_stock",
      async page(input, pageNo, ctx) {
        const branch = resolveBranch(input.branch, ctx);
        const rows = (await deps.inventory.lowStock(branch?.id)) as LowStockRow[];
        const slice = rows.slice((pageNo - 1) * PANEL_PAGE_SIZE, pageNo * PANEL_PAGE_SIZE);
        return {
          columns: [
            { key: "name", label: "Product" },
            { key: "branch", label: "Branch" },
            { key: "available", label: "Available", align: "end" },
            { key: "min", label: "Minimum", align: "end" },
            { key: "short", label: "Short", align: "end" },
          ],
          rows: slice.map((r) => ({
            id: r.variantId,
            name: name(r.productName, r.variantName),
            branch: r.branchName,
            available: qty(r.available),
            min: qty(r.minStock),
            short: qty(r.shortfall),
          })),
          total: rows.length,
          href: link("/inventory", { low: "1", branch: branch?.id }),
        };
      },
    },
  });

  const Reorder = z.object({
    branch: BranchInput.describe("The branch to restock. Required when the user can see more than one."),
  });

  const reorderBranch = (input: z.infer<typeof Reorder>, ctx: ToolContext) => {
    const named = resolveBranch(input.branch, ctx);
    if (named) return named;
    if (ctx.branches.length === 1) return ctx.branches[0]!;
    const own = ctx.branches.find((b) => b.id === ctx.user.branchId);
    if (own) return own;
    throw new AppError(
      ERROR_CODES.VALIDATION_FAILED,
      `Reorder suggestions are per branch. Ask which one: ${ctx.branches.map((b) => b.name).join(", ")}.`,
    );
  };

  const reorderSuggestions = defineTool({
    name: "reorder_suggestions",
    description:
      "What to buy for one branch, grouped by supplier: items below their reorder point, the suggested quantity, and stock already on order. The starting point for purchase orders.",
    input: Reorder,
    permissions: ["purchase:read", "inventory:read"],
    step: "Worked out what to reorder",
    topic: "reorder suggestions",
    async run(input, ctx) {
      const branch = reorderBranch(input, ctx);
      const out = await deps.reorder.suggestions(branch.id);
      const lines = out.groups.flatMap((g) => g.lines.filter((l) => !l.coveredByIncoming).map((l) => ({ g, l })));
      const bySupplier = out.groups
        .map((g) => {
          const open = g.lines.filter((l) => !l.coveredByIncoming);
          if (!open.length) return null;
          const first = open
            .slice(0, 3)
            .map((l) => `${name(l.productName, l.variantName)} ×${qty(l.suggestedQuantity)}`)
            .join("; ");
          return `- ${g.supplierName ? clean(g.supplierName, 50) : "No supplier linked"}: ${plural(open.length, "line")} — ${first}${open.length > 3 ? "; …" : ""}`;
        })
        .filter(Boolean);
      return {
        summary:
          lines.length === 0
            ? `Nothing to reorder at ${clean(branch.name, 40)}${out.coveredByIncoming ? ` (${plural(out.coveredByIncoming, "item")} already covered by orders on the way)` : ""}.`
            : `${plural(lines.length, "item")} to reorder at ${clean(branch.name, 40)}, by supplier:\n${bySupplier.join("\n")}${out.coveredByIncoming ? `\n${plural(out.coveredByIncoming, "more item")} already covered by stock on order.` : ""}`,
        detail: plural(lines.length, "item"),
        result: lines.length
          ? {
              kind: "reorder",
              label: `Reorder · ${clean(branch.name, 40)}`,
              query: { branch: branch.id },
              itemIds: lines.map(({ l }) => l.variantId),
              total: lines.length,
            }
          : undefined,
      };
    },
    panel: {
      kind: "reorder",
      async page(input, pageNo, ctx) {
        const branch = reorderBranch(input, ctx);
        const out = await deps.reorder.suggestions(branch.id);
        const all = out.groups.flatMap((g) => g.lines.filter((l) => !l.coveredByIncoming).map((l) => ({ g, l })));
        const slice = all.slice((pageNo - 1) * PANEL_PAGE_SIZE, pageNo * PANEL_PAGE_SIZE);
        return {
          columns: [
            { key: "name", label: "Product" },
            { key: "supplier", label: "Supplier" },
            { key: "available", label: "Available", align: "end" },
            { key: "suggested", label: "Suggested", align: "end" },
          ],
          rows: slice.map(({ g, l }) => ({
            id: l.variantId,
            name: name(l.productName, l.variantName),
            supplier: g.supplierName ?? "—",
            available: qty(l.available),
            suggested: qty(l.suggestedQuantity),
          })),
          total: all.length,
          href: link("/purchases/reorder", { branch: branch.id }),
        };
      },
    },
  });

  return [searchProducts, getProduct, checkStock, lowStock, reorderSuggestions];
}
