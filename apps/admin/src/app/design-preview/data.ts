/**
 * Sample data for the design preview. Shaped like the platform's real reports
 * (sales by day, tenders, stock alerts, recent sales) but invented, and the
 * page says so.
 */

function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

export interface TrendPoint {
  date: string;
  /** Net sales, this period. */
  sales: number;
  /** The same day last year. */
  lastYear: number;
  /** The online store's share of `sales`. */
  online: number;
}

/** 91 days to 11 Dec 2026: a weekly rhythm (Fridays busiest) on a slow climb. */
export const TREND: TrendPoint[] = (() => {
  const rnd = seeded(7);
  const out: TrendPoint[] = [];
  const end = Date.UTC(2026, 11, 11);
  let drift = 0;
  let drift2 = 0;
  for (let i = 90; i >= 0; i--) {
    const t = new Date(end - i * 86_400_000);
    const dow = t.getUTCDay();
    const week = dow === 5 ? 1.32 : dow === 6 ? 1.18 : dow === 0 ? 0.86 : 1;
    drift += (rnd() - 0.47) * 260;
    drift2 += (rnd() - 0.5) * 220;
    const climb = (90 - i) * 14;
    const sales = Math.max(2600, Math.round((4300 + climb + drift) * week));
    const lastYear = Math.max(2400, Math.round((4050 + climb * 0.55 + drift2) * week));
    const online = Math.round(sales * (0.12 + rnd() * 0.08) + (90 - i) * 4);
    out.push({ date: t.toISOString().slice(0, 10), sales, lastYear, online });
  }
  return out;
})();

export interface HourBar {
  hour: number;
  sales: number;
  count: number;
}

export const HOURLY: HourBar[] = [
  { hour: 9, sales: 210, count: 6 },
  { hour: 10, sales: 380, count: 11 },
  { hour: 11, sales: 512, count: 15 },
  { hour: 12, sales: 690, count: 19 },
  { hour: 13, sales: 455, count: 13 },
  { hour: 14, sales: 812, count: 23 },
  { hour: 15, sales: 590, count: 17 },
  { hour: 16, sales: 420, count: 12 },
  { hour: 17, sales: 735, count: 21 },
  { hour: 18, sales: 640, count: 18 },
  { hour: 19, sales: 360, count: 9 },
];

export type SaleState = "paid" | "on_account" | "returned" | "voided" | "e_invoice";

export interface SampleSale {
  id: string;
  when: string;
  today: boolean;
  number: string;
  customer: string | null;
  phone: string;
  tender: string;
  state: SaleState;
  branch: string;
  total: string;
  detail?: {
    lines: number;
    units: string;
    categories: string[];
    cashier: string;
    paid: string;
    tender: string;
    margin: number;
    note: string;
  };
}

export const SALES: SampleSale[] = [
  { id: "s1", when: "Today, 14:12", today: true, number: "INV-SHJ-2026-004812", customer: null, phone: "Walk-in", tender: "Cash", state: "paid", branch: "Sharjah", total: "186.90" },
  { id: "s2", when: "Today, 13:47", today: true, number: "INV-SHJ-2026-004811", customer: "Al Noor Contracting", phone: "+971 50 412 7781", tender: "On account", state: "on_account", branch: "Sharjah", total: "4,215.00" },
  { id: "s3", when: "Dec 10, 17:57", today: false, number: "INV-AUH-2026-002390", customer: "Rashid Electricals", phone: "+971 55 908 1123", tender: "Card", state: "paid", branch: "Abu Dhabi", total: "742.50" },
  {
    id: "s4",
    when: "Dec 10, 16:20",
    today: false,
    number: "INV-SHJ-2026-004790",
    customer: "Bright Homes Interiors",
    phone: "+971 52 330 4490",
    tender: "Card + cash",
    state: "e_invoice",
    branch: "Sharjah",
    total: "2,968.35",
    detail: {
      lines: 14,
      units: "62 units",
      categories: ["Paint", "Sanitary"],
      cashier: "Counter Cashier 1",
      paid: "AED 2,500.00 card · AED 468.35 cash",
      tender: "Card + cash",
      margin: 0.34,
      note: "Delivery to Al Majaz 3, Friday morning",
    },
  },
  { id: "s5", when: "Dec 10, 11:05", today: false, number: "CRN-SHJ-2026-000118", customer: "Walk-in", phone: "—", tender: "Cash refund", state: "returned", branch: "Sharjah", total: "-58.00" },
  { id: "s6", when: "Dec 9, 19:32", today: false, number: "INV-AUH-2026-002371", customer: "Gulf Tiles Trading", phone: "+971 56 771 0204", tender: "Bank transfer", state: "paid", branch: "Abu Dhabi", total: "1,120.00" },
  { id: "s7", when: "Dec 9, 18:14", today: false, number: "INV-SHJ-2026-004761", customer: null, phone: "Walk-in", tender: "Card", state: "voided", branch: "Sharjah", total: "31.50" },
];

export const STOCK_ALERTS = [
  { name: "Ducab 3-core 2.5mm² cable, 100 m", sku: "EL-CBL-3CX25-100M", left: "4", min: "10", unit: "roll" },
  { name: "Jotun Fenomastic Pure White, 4 L", sku: "PT-JOT-FPW-4L", left: "7", min: "24", unit: "tin" },
  { name: "Schneider 13A switched socket", sku: "EL-SW-SCH-13A", left: "0", min: "40", unit: "pcs" },
];

export const TOP_SELLERS = [
  { name: "PVC elbow 90° ½\"", sold: "800", icon: "pipe" },
  { name: "Fenomastic 4 L", sold: "64", icon: "paint" },
  { name: "Cable 2.5mm²", sold: "38", icon: "cable" },
  { name: "LED panel 60×60", sold: "29", icon: "light" },
] as const;
