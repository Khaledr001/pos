"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Search,
  Sun,
  Moon,
  Building2,
  Menu,
  Crown,
  Calculator,
  Sparkles,
} from "lucide-react";
import { hasPermission, type Permission } from "@devsfleet/shared-types";
import { useAuth } from "@/lib/auth-context";
import { useAssistantUsage } from "@/lib/assistant";
import { useTheme } from "@/lib/theme-context";
import { Button } from "@/components/ui/button";
import { CommandSearchDialog } from "./command-search";
import { NotificationPanel } from "./notification-panel";
import { cn } from "@/lib/utils";

export function Header({
  onOpenMobileMenu,
}: {
  onOpenMobileMenu?: () => void;
}) {
  const { user, isImpersonating } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const pathname = usePathname();
  const canSell = hasPermission(
    (user?.permissions ?? []) as Permission[],
    "sale:create",
  );
  const onTerminal = pathname === "/sell" || pathname.startsWith("/sell/");
  const assistant = useAssistantUsage(hasPermission((user?.permissions ?? []) as Permission[], "assistant:use"));
  const onAssistant = pathname === "/assistant";
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [isMac, setIsMac] = useState(false);

  useEffect(() => {
    setIsMac(typeof navigator !== "undefined" && navigator.userAgent.includes("Mac"));

    // Global Command/Ctrl + K shortcut
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && (e.key === "k" || e.key === "K")) {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  return (
    <>
      <header
        className={cn(
          "sticky z-30 flex h-[72px] w-full items-center justify-between bg-background/85 backdrop-blur-md px-3 sm:px-4 md:px-6 gap-2 sm:gap-3",
          isImpersonating ? "top-10.5" : "top-0",
        )}
      >
        {/* ── Left: Mobile Hamburger & Search Bar ── */}
        <div className="flex items-center gap-2 flex-1 max-w-[560px] min-w-0">
          {onOpenMobileMenu && (
            <Button
              variant="ghost"
              size="icon"
              onClick={onOpenMobileMenu}
              className="lg:hidden h-10 w-10 shrink-0 rounded-full bg-raised text-muted-foreground shadow-raised hover:bg-raised hover:text-foreground"
              aria-label="Open mobile menu"
            >
              <Menu className="h-5 w-5" />
            </Button>
          )}

          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            className="group relative flex items-center w-full h-11 rounded-full bg-raised pl-4 pr-1.5 text-sm text-muted-foreground transition-shadow cursor-pointer shadow-raised focus:outline-none focus-visible:ring-[3px] focus-visible:ring-primary/25 min-w-0"
            aria-label="Search or open command palette"
          >
            <Search className="h-[18px] w-[18px] mr-2.5 text-faint group-hover:text-foreground transition-colors shrink-0" />
            <span className="flex-1 text-left truncate text-faint">
              Search products, invoices, customers…
            </span>
            <kbd className="data hidden sm:inline-flex h-7 items-center gap-1 pointer-events-none select-none rounded-full bg-sunken px-2.5 text-[11px] text-faint ml-1 shrink-0">
              <span>{isMac ? "⌘" : "Ctrl"}</span>
              <span>K</span>
            </kbd>
          </button>
        </div>

        {/* ── Right Controls ── */}
        <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
          {assistant?.available && (
            <Link
              href="/assistant"
              aria-current={onAssistant ? "page" : undefined}
              aria-label="Assistant"
              title="Assistant"
              className={cn(
                // The assistant's own blue, so its door looks like what it opens.
                "assistant-accent inline-flex h-10 w-10 items-center justify-center rounded-full transition-colors shrink-0",
                onAssistant
                  ? "bg-primary text-primary-foreground shadow-accent hover:bg-primary-hover"
                  : "bg-raised text-primary-text shadow-raised hover:text-foreground",
              )}
            >
              <Sparkles className="h-4 w-4" aria-hidden />
            </Link>
          )}
          {canSell && (
            <Link
              href="/sell"
              aria-current={onTerminal ? "page" : undefined}
              aria-label="Sales Terminal"
              className={cn(
                "inline-flex h-10 items-center gap-2 rounded-full px-3 sm:px-4 text-[13px] font-medium transition-colors shrink-0",
                onTerminal
                  ? "bg-primary text-primary-foreground shadow-accent hover:bg-primary-hover"
                  : "bg-raised text-foreground shadow-raised hover:text-primary-text",
              )}
            >
              <Calculator className={cn("h-4 w-4 shrink-0", !onTerminal && "text-primary-text")} />
              <span className="hidden sm:inline">Sales Terminal</span>
            </Link>
          )}

          {/* Platform Super Admin Quick Switcher */}
          {user?.isPlatformAdmin && (
            <Link
              href="/platform"
              className="hidden sm:inline-flex h-10 items-center gap-1.5 rounded-full bg-raised px-3.5 text-[13px] font-medium text-foreground shadow-raised hover:text-primary-text transition-colors"
            >
              <Crown className="h-3.5 w-3.5 text-warning" />
              <span>Super Admin</span>
            </Link>
          )}

          {/* Active Business / Tenant Pill */}
          <div className="hidden sm:flex h-10 items-center gap-2 rounded-full bg-raised px-3.5 text-[13px] text-muted-foreground shadow-raised">
            <Building2 className="h-4 w-4 text-faint shrink-0" />
            <span className="font-medium text-foreground truncate max-w-32.5 md:max-w-45">
              {user?.tenantName || "DevsFleet Retail"}
            </span>
            {user?.branchName && (
              <span className="hidden md:inline text-[12px] text-muted-foreground border-l border-border pl-2 truncate max-w-30">
                {user.branchName}
              </span>
            )}
          </div>

          {/* Theme Toggle */}
          <Button
            variant="ghost"
            size="icon"
            onClick={toggleTheme}
            className="h-10 w-10 rounded-full bg-raised text-muted-foreground shadow-raised hover:bg-raised hover:text-foreground transition-colors shrink-0 [&_svg]:size-[18px]"
            aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          >
            {theme === "dark" ? (
              <Sun className="h-4 w-4" />
            ) : (
              <Moon className="h-4 w-4" />
            )}
          </Button>

          <NotificationPanel />
        </div>
      </header>

      {/* ── Global Command & Search Modal ── */}
      <CommandSearchDialog
        open={searchOpen}
        onOpenChange={setSearchOpen}
        initialQuery={searchQuery}
      />
    </>
  );
}
