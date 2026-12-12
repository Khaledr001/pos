import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex h-[22px] items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[11.5px] font-medium capitalize leading-none ring-1 ring-inset transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
  {
    variants: {
      variant: {
        /* States are tinted, never solid, so a column of them stays calm. */
        default: "bg-primary-tint text-primary-text ring-primary/20",
        secondary: "bg-muted text-muted-foreground ring-input/70",
        destructive: "bg-danger-tint text-danger ring-danger/20",
        outline: "bg-raised text-muted-foreground ring-input",
        success: "bg-success-tint text-success ring-success/20",
        warning: "bg-warning-tint text-warning ring-warning/25",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    // A span: badges sit inside sentences and paragraphs, where a div is invalid HTML.
    <span className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}

export { Badge, badgeVariants };
