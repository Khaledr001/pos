import type { Metadata } from "next";
import { Suspense } from "react";
import { PaymentReturn } from "@/components/store/checkout/payment-return";

export const metadata: Metadata = { title: "Confirming payment", robots: { index: false } };

/** Where bKash sends the shopper back, with `paymentID` and `status` added to the address. */
export default async function PaymentReturnPage({ params }: { params: Promise<{ order: string }> }) {
  const { order } = await params;
  return (
    <Suspense>
      <PaymentReturn order={order} />
    </Suspense>
  );
}
