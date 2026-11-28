"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

/**
 * Forms and the leads they collect are one job under one tab; this switches
 * between the two views of it.
 */
export function FormsLeadsSwitch() {
  const pathname = usePathname();
  const items = [
    { href: "/online-store/forms", label: "Forms" },
    { href: "/online-store/leads", label: "Leads" },
  ];
  return (
    <nav aria-label="Forms and leads" className="inline-flex rounded-lg border border-border bg-card p-0.5">
      {items.map((item) => {
        const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex min-h-9 items-center rounded-md px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
