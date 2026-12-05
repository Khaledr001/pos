import { Star } from "lucide-react";
import { cn } from "@/lib/cn";

/**
 * A star rating, read-only. Partial stars are drawn by clipping a filled row
 * over an empty one, so 4.3 looks like 4.3. Announced as one phrase, never as
 * five separate images.
 */
export function Stars({ value, size = 16, className }: { value: number; size?: number; className?: string }) {
  const pct = Math.max(0, Math.min(5, value)) * 20;
  const row = (filled: boolean) =>
    Array.from({ length: 5 }, (_, i) => (
      <Star key={i} aria-hidden width={size} height={size} strokeWidth={1.5} className={cn("shrink-0", filled ? "fill-current" : "opacity-35")} />
    ));
  return (
    <span role="img" aria-label={`${formatRating(value)} out of 5 stars`} className={cn("relative inline-flex text-[var(--color-stars,#e0a100)]", className)}>
      <span className="inline-flex">{row(false)}</span>
      <span className="absolute inset-y-0 left-0 inline-flex overflow-hidden" style={{ width: `${pct}%` }}>
        {row(true)}
      </span>
    </span>
  );
}

/** "4.25" → "4.3"; whole numbers stay whole: "5". */
export function formatRating(value: number | string): string {
  const n = typeof value === "string" ? Number(value) : value;
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

/** The small rating line on a product card. Nothing at all when a product has no approved reviews. */
export function CardRating({ rating, className }: { rating?: { average: string; count: number }; className?: string }) {
  if (!rating || rating.count === 0) return null;
  return (
    <p className={cn("flex items-center gap-1.5 text-xs text-steel", className)}>
      <Stars value={Number(rating.average)} size={12} />
      <span className="tabular-nums">
        {formatRating(rating.average)} <span aria-hidden>({rating.count})</span>
        <span className="sr-only">from {rating.count} review{rating.count === 1 ? "" : "s"}</span>
      </span>
    </p>
  );
}
