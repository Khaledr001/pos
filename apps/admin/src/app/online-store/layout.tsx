import type { ReactNode } from "react";
import { WebsiteFrame } from "./store-nav";

export default function OnlineStoreLayout({ children }: { children: ReactNode }) {
  return (
    <WebsiteFrame>
      <div className="space-y-6">{children}</div>
    </WebsiteFrame>
  );
}
