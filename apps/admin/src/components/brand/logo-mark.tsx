import { cn } from "@/lib/utils";

const TILE = "M17 5H47A12 12 0 0 1 59 17V47A12 12 0 0 1 47 59H17A12 12 0 0 1 5 47V17A12 12 0 0 1 17 5Z";

// The receipt is a hole, not a white shape, so the mark takes whatever surface
// it sits on. Below ~24px the three printed lines and three torn teeth blur
// into a smudge, so the small cut keeps two of each, drawn heavier.
const RECEIPT = {
  full: "M20 15H31C41 15 48 22.6 48 32C48 41.4 41.4 49 32 49L30 46L28 49L26 46L24 49L22 46L20 49ZM25 23H36V26H25ZM25 30.5H39V33.5H25ZM25 38H33V41H25Z",
  small: "M19 14H31C41.5 14 49 22 49 32C49 42 41.5 50 32 50L29 45.5L26 50L23 45.5L19 50ZM24.5 23.5H38V28H24.5ZM24.5 33H35V37.5H24.5Z",
} as const;

/**
 * The DevsFleet mark: a till receipt shaped as a D, cut out of a tile. Takes
 * its colour from `currentColor`; the source files are in docs/brand/.
 */
export function LogoMark({ className, size = "full" }: { className?: string; size?: keyof typeof RECEIPT }) {
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true" focusable="false" className={cn("shrink-0", className)}>
      <path fill="currentColor" fillRule="evenodd" d={TILE + RECEIPT[size]} />
    </svg>
  );
}
