import type { Metadata } from "next";
import { DevBkash } from "@/components/store/checkout/dev-bkash";

export const metadata: Metadata = { title: "Test bKash payment", robots: { index: false } };

/** Stand-in for bKash's payment page in development (STOREFRONT_DEV_PAYMENTS=true on the API). */
export default async function DevBkashPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const minor = Number(sp.amount ?? 0);
  const amount = Number.isFinite(minor) ? `${Math.trunc(minor / 100)}.${String(Math.abs(minor % 100)).padStart(2, "0")}` : "0.00";
  return <DevBkash reference={String(sp.ref ?? "")} amount={amount} />;
}
