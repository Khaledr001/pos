import type { Metadata } from "next";
import type { ReactNode } from "react";
import { DM_Mono, DM_Sans } from "next/font/google";
import "./preview.css";

const sans = DM_Sans({ subsets: ["latin"], variable: "--font-dm-sans", display: "swap" });
const mono = DM_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-dm-mono", display: "swap" });

export const metadata: Metadata = { title: "Design preview" };

/** A sandbox for the proposed design. Nothing here is wired to the API. */
export default function DesignPreviewLayout({ children }: { children: ReactNode }) {
  return <div className={`${sans.variable} ${mono.variable}`}>{children}</div>;
}
