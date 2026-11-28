import { resolveThemeOptions } from "@devsfleet/shared-types";
import type { ProductCard } from "@devsfleet/storefront-client";
import { getStore } from "@/lib/data";
import { cn } from "@/lib/cn";
import { themeKit } from "@/themes";

const BASE_GRID = "grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-4";

/**
 * A grid of products in the shop's theme: the theme's own card and column
 * count. `className` adjusts the base grid only; a theme that sets its own
 * columns keeps them, since two column counts in one class list would fight.
 */
export async function ProductGrid({ products, priorityCount = 0, className }: { products: ProductCard[]; priorityCount?: number; className?: string }) {
  const { theme } = await getStore();
  const kit = themeKit(theme.id);
  const options = resolveThemeOptions(theme.id, theme.options);
  const Card = kit.ProductCard;
  return (
    <ul className={kit.gridClass ? kit.gridClass(options) : cn(BASE_GRID, className)}>
      {products.map((p, i) => (
        <li key={p.id} className="flex">
          <div className="w-full">
            <Card product={p} priority={i < priorityCount} options={options} />
          </div>
        </li>
      ))}
    </ul>
  );
}
