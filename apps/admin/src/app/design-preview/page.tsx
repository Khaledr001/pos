"use client";

import React, { useState } from "react";
import {
  Activity,
  BarChart3,
  Bell,
  Boxes,
  ChevronDown,
  Menu,
  Moon,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Receipt,
  Settings,
  Sun,
  Users,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { IconCircle, Segmented } from "./ui";
import { CommandSearch } from "./search";
import { Dashboard } from "./dashboard";
import { ComponentsSheet } from "./components-sheet";

type Theme = "light" | "dark";
type Accent = "vermilion" | "blue";
type View = "dashboard" | "components";

const NAV = [
  { label: "Overview", icon: Activity, active: true },
  { label: "Sales", icon: Receipt, chevron: true },
  { label: "Products", icon: Package },
  { label: "Inventory", icon: Boxes, open: true, children: ["Stock levels", "Movements", "Transfers", "Stock take"] },
  { label: "Restaurant", icon: UtensilsCrossed, chevron: true },
  { label: "Customers", icon: Users },
  { label: "Reports", icon: BarChart3, chevron: true },
  { label: "Settings", icon: Settings, chevron: true },
];

/**
 * A proposal for the admin panel's look, on sample data, for review before
 * any real screen changes. Reached at /design-preview; it draws its own shell
 * and touches nothing else.
 */
export default function DesignPreviewPage() {
  const [theme, setTheme] = useState<Theme>("light");
  const [accent, setAccent] = useState<Accent>("vermilion");
  const [view, setView] = useState<View>("dashboard");
  const [navOpen, setNavOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  return (
    <div className="dfx min-h-dvh" data-theme={theme} data-accent={accent}>
      {/* Review controls: not part of the design. */}
      <div className="sticky top-0 z-40 flex flex-wrap items-center justify-between gap-3 border-b border-[color:var(--hairline)] bg-[var(--raised)]/85 px-4 py-2 backdrop-blur">
        <p className="text-[12.5px] text-[var(--ink-2)]">
          <span className="font-semibold text-[var(--ink)]">Design preview</span> — sample data, nothing here is saved
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            label="Show"
            value={view}
            onChange={setView}
            options={[
              { value: "dashboard", label: "Example dashboard" },
              { value: "components", label: "Components" },
            ]}
          />
          <Segmented
            label="Accent colour"
            value={accent}
            onChange={setAccent}
            options={[
              { value: "vermilion", label: <Swatch color="#d6452a" text="Vermilion" /> },
              { value: "blue", label: <Swatch color="#2f6fe4" text="DevsFleet blue" /> },
            ]}
          />
        </div>
      </div>

      <div className="mx-auto flex max-w-[1560px] gap-6 px-4 py-5 sm:px-6">
        {/* Sidebar. On wide screens it folds to an icon rail; on narrow ones it is a drawer. */}
        <aside
          aria-label="Sidebar"
          className={cn(
            "fixed inset-y-0 left-0 z-50 flex w-[236px] shrink-0 flex-col bg-[var(--canvas)] px-4 py-5 transition-[transform,width] duration-300 ease-[cubic-bezier(0.22,0.8,0.24,1)] lg:sticky lg:top-[64px] lg:z-auto lg:h-[calc(100dvh-84px)] lg:translate-x-0 lg:px-0 lg:py-0",
            navOpen ? "translate-x-0 shadow-[var(--shadow-pop)]" : "-translate-x-full",
            collapsed && "lg:w-[60px]",
          )}
        >
          <div className={cn("flex items-center justify-between gap-2 px-1", collapsed && "lg:flex-col lg:px-0")}>
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--raised)] shadow-[var(--shadow-raised)]">
                <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden>
                  <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="1.6" />
                  <path d="M12 3v18M3 12h18M6 6l12 12M18 6 6 18" stroke="currentColor" strokeWidth="1.1" opacity=".45" />
                  <circle cx="12" cy="12" r="2.6" fill="var(--accent)" />
                </svg>
              </span>
              <span className={cn("min-w-0 leading-tight", collapsed && "lg:sr-only")}>
                <span className="block truncate text-[14px] font-semibold">DevsFleet</span>
                <span className="block truncate text-[11.5px] text-[var(--ink-3)]">DevsFleet Trading LLC</span>
              </span>
            </span>
            <button
              type="button"
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-expanded={!collapsed}
              title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              onClick={() => setCollapsed((c) => !c)}
              className={cn(
                "hidden h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-[10px] text-[var(--ink-3)] transition-colors hover:bg-[var(--panel)] hover:text-[var(--ink)] lg:grid",
                collapsed && "lg:mt-3",
              )}
            >
              {collapsed ? <PanelLeftOpen className="h-[18px] w-[18px]" /> : <PanelLeftClose className="h-[18px] w-[18px]" />}
            </button>
            <button type="button" aria-label="Close menu" onClick={() => setNavOpen(false)} className="grid h-8 w-8 cursor-pointer place-items-center rounded-[10px] text-[var(--ink-3)] hover:text-[var(--ink)] lg:hidden">
              <X className="h-5 w-5" />
            </button>
          </div>

          <nav aria-label="Main" className={cn("no-scrollbar mt-7 flex-1 overflow-y-auto", collapsed && "lg:mt-5")}>
            <ul className="space-y-1">
              {NAV.map((item) => (
                <li key={item.label}>
                  <a
                    href="#"
                    aria-current={item.active ? "page" : undefined}
                    title={collapsed ? item.label : undefined}
                    onClick={(e) => e.preventDefault()}
                    className={cn(
                      "flex h-11 items-center gap-3 rounded-[14px] px-3.5 text-[14px] transition-colors",
                      item.active ? "bg-[var(--raised)] font-medium text-[var(--ink)] shadow-[var(--shadow-raised)]" : "text-[var(--ink-2)] hover:text-[var(--ink)]",
                      collapsed && "lg:mx-auto lg:w-11 lg:justify-center lg:px-0",
                    )}
                  >
                    <item.icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.7} />
                    <span className={cn("flex-1 truncate", collapsed && "lg:sr-only")}>{item.label}</span>
                    {(item.chevron || item.children) && <ChevronDown className={cn("h-4 w-4 shrink-0 text-[var(--ink-3)]", item.open && "rotate-180", collapsed && "lg:hidden")} />}
                  </a>
                  {item.children && (
                    <ul className={cn("nav-tree mt-1 space-y-1", collapsed && "lg:hidden")}>
                      {item.children.map((c) => (
                        <li key={c}>
                          <a href="#" onClick={(e) => e.preventDefault()} className="flex h-9 items-center text-[13.5px] text-[var(--ink-3)] hover:text-[var(--ink)]">
                            {c}
                          </a>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          </nav>

          <p className={cn("mt-4 px-1 text-[11.5px] text-[var(--ink-3)]", collapsed && "lg:hidden")}>v2 proposal</p>
        </aside>
        {navOpen && <div className="fixed inset-0 z-40 bg-black/20 lg:hidden" onClick={() => setNavOpen(false)} aria-hidden />}

        {/* Main */}
        <div className="min-w-0 flex-1">
          <header className="mb-5 flex items-center gap-3">
            <IconCircle label="Open menu" onClick={() => setNavOpen(true)} className="lg:hidden">
              <Menu />
            </IconCircle>
            <CommandSearch />
            <IconCircle
              className="ml-auto"
              label={theme === "light" ? "Switch to dark mode" : "Switch to light mode"}
              title={theme === "light" ? "Dark mode" : "Light mode"}
              onClick={() => setTheme((t) => (t === "light" ? "dark" : "light"))}
            >
              <span key={theme} className="turn-in grid place-items-center">
                {theme === "light" ? <Moon /> : <Sun />}
              </span>
            </IconCircle>
            <IconCircle label="Notifications, 3 unread">
              <Bell />
              <span className="absolute right-2.5 top-2.5 h-2 w-2 rounded-full border-2 border-[color:var(--raised)] bg-[var(--accent)]" />
            </IconCircle>
            <button type="button" aria-label="Your account" className="grid h-10 w-10 shrink-0 cursor-pointer place-items-center rounded-full bg-[var(--raised)] p-[3px] shadow-[var(--shadow-raised)]">
              <span className="grid h-full w-full place-items-center rounded-full bg-[var(--accent-tint)] text-[12px] font-semibold text-[var(--accent-text)]">SA</span>
            </button>
          </header>

          {view === "dashboard" ? <Dashboard /> : <ComponentsSheet />}
        </div>
      </div>
    </div>
  );
}

function Swatch({ color, text }: { color: string; text: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className="h-2.5 w-2.5 rounded-full" style={{ background: color }} />
      {text}
    </span>
  );
}
