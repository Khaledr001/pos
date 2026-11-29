import type { Metadata } from "next";
import { DevSslcommerz } from "@/components/store/checkout/dev-sslcommerz";

export const metadata: Metadata = { title: "Test online payment", robots: { index: false } };

/** Stand-in for SSLCommerz's payment page in development (STOREFRONT_DEV_PAYMENTS=true on the API). */
export default async function DevSslcommerzPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const minor = Number(sp.amount ?? 0);
  const amount = Number.isFinite(minor) ? `${Math.trunc(minor / 100)}.${String(Math.abs(minor % 100)).padStart(2, "0")}` : "0.00";
  return <DevSslcommerz reference={String(sp.ref ?? "")} amount={amount} />;
}
