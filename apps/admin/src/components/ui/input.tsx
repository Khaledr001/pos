import * as React from "react";
import { cn } from "@/lib/utils";

const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, type, ...props }, ref) => {
  return (
    // Autofill and password-manager extensions stamp their own attributes onto
    // inputs before React hydrates (e.g. data-ja-field). This ignores attribute
    // differences on the <input> itself only; anything else still warns.
    <input
      suppressHydrationWarning
      type={type}
      className={cn(
        "flex h-10 w-full rounded-[10px] border border-input bg-raised px-3 py-1 text-sm shadow-[0_1px_2px_rgb(20_22_28/0.04)] transition-[border-color,box-shadow] file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-faint hover:border-faint focus-visible:border-primary focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-primary/20 aria-invalid:border-destructive disabled:cursor-not-allowed disabled:bg-sunken disabled:opacity-60",
        className,
      )}
      ref={ref}
      {...props}
    />
  );
});
Input.displayName = "Input";

export { Input };
