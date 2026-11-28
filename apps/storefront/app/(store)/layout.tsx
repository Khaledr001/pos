import { Providers } from "@/components/providers";
import { Analytics } from "@/components/store/analytics";
import { CompareTray } from "@/components/store/compare/compare-tray";
import { HashScroll } from "@/components/store/hash-scroll";
import { WhatsAppButton } from "@/components/store/whatsapp-button";
import { getStore, storefrontExists } from "@/lib/data";
import { notFound } from "next/navigation";
import { themeKit } from "@/themes";

// Rendered per request: pages read live prices and stock through the tagged
// fetch cache, which the API refreshes on change. This also lets the app build
// without the API running.
export const dynamic = "force-dynamic";

export default async function StoreLayout({ children }: LayoutProps<"/">) {
  if (!(await storefrontExists())) notFound();
  const { features, theme } = await getStore();
  // The shop's theme draws the header and footer; everything between them is shared.
  const { Header, Footer } = themeKit(theme.id);
  return (
    <Providers>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-paper focus:p-3">
        Skip to content
      </a>
      <Header />
      <main id="main" className="flex-1">
        {children}
      </main>
      <Footer />
      <WhatsAppButton />
      {features.compare && <CompareTray />}
      <Analytics />
      <HashScroll />
    </Providers>
  );
}
