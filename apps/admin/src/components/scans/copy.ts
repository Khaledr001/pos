import type { ScanKind, ScanStatus } from "@devsfleet/shared-types";

export const KIND_COPY: Record<ScanKind, { title: string; intro: string; party: string; commit: string; back: string; backLabel: string }> = {
  purchase: {
    title: "Scan a purchase invoice",
    intro: "Photograph a supplier's invoice. Each line is matched to your products for you to check, then the stock is received.",
    party: "Supplier",
    commit: "Receive stock",
    back: "/purchases",
    backLabel: "Purchases",
  },
  sale: {
    title: "Scan a sell invoice",
    intro: "Photograph a handwritten sell invoice. Each line is matched to your products for you to check, then it's recorded as a sale on the invoice date.",
    party: "Customer",
    commit: "Record sale",
    back: "/sales",
    backLabel: "Sales",
  },
};

export const STATUS_BADGE: Record<ScanStatus, { label: string; variant: "default" | "secondary" | "warning" | "success" | "destructive" | "outline" }> = {
  reading: { label: "Reading", variant: "secondary" },
  review: { label: "To check", variant: "warning" },
  committed: { label: "Recorded", variant: "success" },
  failed: { label: "Couldn't read", variant: "destructive" },
  discarded: { label: "Discarded", variant: "outline" },
};
