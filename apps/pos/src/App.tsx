import { restaurantOnly, type Permission } from "@devsfleet/shared-types";
import { Banknote, Settings2, ShoppingCart, Undo2, FileText, Landmark, PackageOpen, PackageCheck, LayoutGrid } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { HashRouter, NavLink, Navigate, Route, Routes } from "react-router-dom";
import { KitchenBanner } from "./components/KitchenBanner.js";
import { TopBar } from "./components/TopBar.js";
import { useIdleTimer } from "./lib/idle-timer.js";
import { useHotkeys } from "./lib/keyboard.js";
import { hasBridge, posData, type PosCashSession } from "./lib/pos-data.js";
import { CashRegister } from "./pages/CashRegister.js";
import { Floor } from "./pages/Floor.js";
import { Tab } from "./pages/Tab.js";
import { Login } from "./pages/Login.js";
import { RegisterTerminal } from "./pages/RegisterTerminal.js";
import { Quotations } from "./pages/Quotations.js";
import { Returns } from "./pages/Returns.js";
import { Sale } from "./pages/Sale.js";
import { Accounts } from "./pages/Accounts.js";
import { Transfers } from "./pages/Transfers.js";
import { Receiving } from "./pages/Receiving.js";
import { Settings } from "./pages/Settings.js";
import { useAuth } from "./store/auth.js";
import { useRestaurant, useTerminalConfigSync } from "./store/terminal-config.js";
import { tablesAvailable } from "./lib/tabs.js";

/**
 * HashRouter, not BrowserRouter.
 *
 * The renderer is loaded from a `file://` URL in a packaged build, where the
 * History API has no server to resolve a path against and a refresh on
 * /returns would 404. The hash keeps routing entirely client-side.
 */
export function App() {
  return (
    <HashRouter>
      <Shell />
    </HashRouter>
  );
}

function Shell() {
  useIdleTimer(5); // 5 minutes inactivity locks the screen
  useTerminalConfigSync();
  const cashier = useAuth((s) => s.cashier);
  const terminal = useAuth((s) => s.terminal);
  const [session, setSession] = useState<PosCashSession | null>(null);

  const refreshSession = useCallback(() => {
    void posData.getOpenCashSession().then(setSession);
  }, []);

  useEffect(refreshSession, [refreshSession, cashier]);

  // A terminal without a binding cannot sell anything because it doesn't know what branch it is.
  if (!terminal) return <RegisterTerminal />;

  // The whole app is behind sign-in. A till left on the sale screen with no
  // cashier attached is an unattributed transaction waiting to happen.
  if (!cashier) return <Login />;

  return (
    <div className="flex h-full flex-col">
      <TopBar
        cashSessionFloat={session?.openingAmount ?? null}
        onSyncNow={() => hasBridge() && void window.devsfleet.sync.now()}
      />
      <KitchenBanner />

      <div className="flex min-h-0 flex-1">
        <SideNav />

        <main className="flex min-w-0 flex-1 flex-col">
          <Routes>
            <Route
              path="/"
              element={<Sale cashSessionId={session?.id ?? null} />}
            />
            <Route
              path="/drawer"
              element={<CashRegister session={session} onChanged={refreshSession} />}
            />
            <Route path="/floor" element={<Floor />} />
            <Route path="/tab/:localId" element={<Tab />} />
            <Route path="/quotations" element={<Quotations />} />
            <Route
              path="/returns"
              element={<Returns cashSessionId={session?.id ?? null} />}
            />
            <Route path="/accounts" element={<Accounts />} />
            <Route path="/transfers" element={<Transfers />} />
            <Route path="/receiving" element={<Receiving />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </div>
    </div>
  );
}

/**
 * Icons and labels both.
 *
 * Icon-only navigation is a false economy on a till: staff turnover is high and
 * a new cashier should not have to learn a pictogram to find returns.
 *
 * `permission` hides what this cashier cannot actually use. Transfers and
 * Receiving are the reason: neither is in the cashier role's grant list, so
 * every cashier was shown both tabs and met a swallowed 403 on arrival —
 * which reads as a broken till, not as a boundary. This is presentation only;
 * the API refuses the data regardless, which is the real control.
 */
function SideNav() {
  const can = useAuth((s) => s.can);

  const restaurant = useRestaurant();
  const tables = !!restaurant && tablesAvailable();
  const allItems: Array<{
    to: string;
    label: string;
    icon: typeof ShoppingCart;
    end?: boolean;
    permission?: Permission;
    /** Hidden on a restaurant-only till (see `restaurantOnly`); the page itself still works. */
    retail?: true;
  }> = [
    // Restaurant table service: open bills shared with the other tills.
    ...(tables ? [{ to: "/floor", label: "Tables", icon: LayoutGrid, permission: "restaurant:order" as Permission }] : []),
    { to: "/", label: "Sell", icon: ShoppingCart, end: true },
    { to: "/drawer", label: "Drawer", icon: Banknote },
    { to: "/quotations", label: "Quotes", icon: FileText, permission: "quotation:read", retail: true },
    { to: "/accounts", label: "Accounts", icon: Landmark, permission: "payment:write" },
    { to: "/transfers", label: "Transfers", icon: PackageOpen, permission: "transfer:read" },
    { to: "/receiving", label: "Receiving", icon: PackageCheck, permission: "purchase:receive" },
    { to: "/returns", label: "Returns", icon: Undo2, permission: "sale:return" },
    { to: "/settings", label: "Settings", icon: Settings2 },
  ];

  const hideRetail = restaurantOnly(restaurant);
  const items = allItems.filter((item) => (!item.permission || can(item.permission)) && !(item.retail && hideRetail));

  useHotkeys({
    "ctrl+1": () => (location.hash = "#/"),
    "ctrl+2": () => (location.hash = "#/drawer"),
    "ctrl+3": () => {
      if (!hideRetail) location.hash = "#/quotations";
    },
    "ctrl+4": () => (location.hash = "#/accounts"),
    "ctrl+5": () => (location.hash = "#/transfers"),
    "ctrl+6": () => (location.hash = "#/receiving"),
    "ctrl+7": () => (location.hash = "#/returns"),
    "ctrl+8": () => (location.hash = "#/settings"),
    "ctrl+9": () => {
      if (tables) location.hash = "#/floor";
    },
  });

  return (
    <nav
      aria-label="Sections"
      className="flex w-20 shrink-0 flex-col gap-1 border-r border-pos-border bg-pos-panel p-2"
    >
      {items.map(({ to, label, icon: Icon, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          className={({ isActive }) =>
            [
              "flex flex-col items-center gap-1.5 rounded-lg py-3 text-[11px] font-medium transition-colors",
              isActive
                ? "bg-brass/12 text-brass"
                : "text-pos-text-3 hover:bg-pos-raised hover:text-pos-text",
            ].join(" ")
          }
        >
          <Icon className="size-5" aria-hidden />
          {label}
        </NavLink>
      ))}
    </nav>
  );
}
