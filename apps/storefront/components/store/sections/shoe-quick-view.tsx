"use client";

import type { ProductDetail } from "@devsfleet/storefront-client";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { SneakerHero } from "@/components/store/product/sneaker-hero/sneaker-hero";
import { api } from "@/lib/api-browser";
import { useSite } from "@/lib/store-config";

type Open = (slug: string, trigger: HTMLElement) => void;

const QuickViewContext = createContext<Open | null>(null);

/**
 * The shoe wall's quick view: choosing a pair opens it in place, with colours,
 * sizes and add to cart, instead of leaving the wall.
 *
 * Only a plain left click is taken over. A new-tab click, a middle click, a
 * screen reader's link list and a browser without JavaScript all still follow
 * the link to the product page, and so does a click on a site that can't take
 * an order. The address bar never changes: closing it puts you exactly where
 * you were, with focus back on the pair you chose.
 */
export function ShoeQuickViewProvider({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const { features } = useSite();
  const [slug, setSlug] = useState<string | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const on = enabled && features.checkout;

  const open: Open = (next, from) => {
    trigger.current = from;
    setSlug(next);
  };
  const close = () => {
    setSlug(null);
    trigger.current?.focus();
  };

  return (
    <QuickViewContext.Provider value={on ? open : null}>
      {children}
      {on && <QuickViewDialog slug={slug} onClose={close} />}
    </QuickViewContext.Provider>
  );
}

/** A link to a product that opens the quick view on a plain click, when there is one. */
export function QuickViewLink({ slug, className, children, ...aria }: { slug: string; className?: string; children: ReactNode; "aria-label"?: string }) {
  const open = useContext(QuickViewContext);
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (!open || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    open(slug, e.currentTarget);
  };
  return (
    <Link href={`/product/${slug}`} className={className} onClick={onClick} aria-haspopup={open ? "dialog" : undefined} {...aria}>
      {children}
    </Link>
  );
}

function QuickViewDialog({ slug, onClose }: { slug: string | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const { data, isError } = useQuery({
    queryKey: ["product", slug],
    queryFn: () => api.get<ProductDetail>(`/catalog/products/${encodeURIComponent(slug!)}`),
    enabled: !!slug,
    staleTime: 60_000,
  });

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (slug && !dialog.open) dialog.showModal();
    if (!slug && dialog.open) dialog.close();
  }, [slug]);

  // If the product can't be loaded here, the product page can still say why.
  useEffect(() => {
    if (slug && isError) router.push(`/product/${slug}`);
  }, [slug, isError, router]);

  const product = data && data.slug === slug ? data : null;

  return (
    <dialog
      ref={ref}
      aria-label={product ? product.name : "Loading product"}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      className="m-auto max-h-[94vh] w-[min(96vw,72rem)] overflow-y-auto overscroll-contain rounded-[var(--radius-panel)] bg-paper p-0 text-ink backdrop:bg-ink/55 backdrop:backdrop-blur-[2px]"
    >
      {slug && (
        <div className="quick-view">
          <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-galv bg-paper/95 px-4 py-2 backdrop-blur">
            {product ? (
              <Link href={`/product/${product.slug}`} className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold underline-offset-4 hover:underline">
                View full details <ArrowRight className="size-4" aria-hidden />
              </Link>
            ) : (
              <span className="text-sm text-steel" role="status">
                Loading…
              </span>
            )}
            <button type="button" onClick={onClose} aria-label="Close" className="inline-flex size-11 items-center justify-center rounded-[var(--radius-tag)] hover:bg-galv/60">
              <X className="size-5" aria-hidden />
            </button>
          </div>
          {product ? <SneakerHero product={product} heading="h2" compact /> : <QuickViewSkeleton />}
        </div>
      )}
    </dialog>
  );
}

function QuickViewSkeleton() {
  return (
    <div className="grid gap-6 p-6 md:grid-cols-[1fr_1.6fr_1fr]" aria-hidden>
      <div className="space-y-3">
        <div className="h-4 w-24 animate-pulse rounded bg-galv motion-reduce:animate-none" />
        <div className="h-7 w-48 animate-pulse rounded bg-galv motion-reduce:animate-none" />
        <div className="h-16 w-full animate-pulse rounded bg-galv motion-reduce:animate-none" />
      </div>
      <div className="aspect-[16/10] animate-pulse rounded-[var(--radius-panel)] bg-galv motion-reduce:animate-none" />
      <div className="space-y-3">
        <div className="flex gap-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="size-11 animate-pulse rounded-full bg-galv motion-reduce:animate-none" />
          ))}
        </div>
        <div className="h-6 w-28 animate-pulse rounded bg-galv motion-reduce:animate-none" />
        <div className="h-12 w-full animate-pulse rounded bg-galv motion-reduce:animate-none" />
      </div>
    </div>
  );
}
