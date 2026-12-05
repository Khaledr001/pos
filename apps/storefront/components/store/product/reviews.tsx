"use client";

import { reviewsApi, type OwnReview, type ProductDetail, type PublicReview, type PublicReviewPage, type ReviewFit, type ReviewSort } from "@devsfleet/storefront-client";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, CheckCircle2, MessageSquareText, PenLine, Star } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { friendlyError } from "@/components/store/account/session";
import { Button } from "@/components/ui/button";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/ui/field";
import { Stars, formatRating } from "@/components/ui/stars";
import { api } from "@/lib/api-browser";
import { cn } from "@/lib/cn";
import { useMe } from "@/lib/hooks/store";
import { sizeAxis } from "@/lib/product-axes";
import { useStoreConfig } from "@/lib/store-config";

const FIT_LABEL: Record<ReviewFit, string> = { small: "Runs small", true: "True to size", large: "Runs large" };
const SORT_LABEL: Record<ReviewSort, string> = { recent: "Newest", highest: "Highest rated", lowest: "Lowest rated" };
const STAR_WORDS = ["", "Poor", "Fair", "Good", "Very good", "Excellent"];

/**
 * Reviews on a product page: the summary, the approved reviews, and the
 * signed-in shopper's own review form. Every number here comes from the API;
 * nothing is shown until staff approve it, and the form says so.
 *
 * The first page arrives with the page itself (and feeds its structured data),
 * so a product with reviews is never an empty box waiting for JavaScript.
 */
export function ProductReviews({ product, initial }: { product: ProductDetail; initial: PublicReviewPage | null }) {
  const rating = product.rating;
  const [sort, setSort] = useState<ReviewSort>("recent");
  const [writing, setWriting] = useState(false);
  const headingId = useId();
  const { data: me } = useMe();
  const pathname = usePathname();

  const list = useInfiniteQuery({
    queryKey: ["reviews", product.slug, sort],
    queryFn: ({ pageParam }) => reviewsApi(api).list(product.slug, pageParam, sort),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page * last.pageSize < last.total ? last.page + 1 : undefined),
    initialData: sort === "recent" && initial ? { pages: [initial], pageParams: [1] } : undefined,
    staleTime: 60_000,
  });
  const reviews = list.data?.pages.flatMap((p) => p.items) ?? [];
  const total = list.data?.pages[0]?.total ?? rating?.count ?? 0;

  const mine = useQuery({
    queryKey: ["my-review", product.id],
    queryFn: () => reviewsApi(api).mine(product.id),
    enabled: !!me,
  });
  const own = mine.data?.review ?? null;

  return (
    <section id="reviews" aria-labelledby={headingId} className="mt-14 scroll-mt-24 border-t border-galv pt-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h2 id={headingId} className="text-2xl">
          Reviews{total > 0 && <span className="ml-2 text-lg font-normal text-steel tabular-nums">({total})</span>}
        </h2>
        {me ? (
          !writing && (
            <Button variant="secondary" onClick={() => setWriting(true)}>
              <PenLine className="size-4" aria-hidden /> {own ? "Edit your review" : "Write a review"}
            </Button>
          )
        ) : (
          <Link href={`/login?next=${encodeURIComponent(`${pathname}#reviews`)}`} className="inline-flex h-10 items-center gap-2 rounded-[var(--radius-tag)] border border-galv px-4 text-[15px] font-semibold text-ink hover:border-steel-light">
            <PenLine className="size-4" aria-hidden /> Sign in to write a review
          </Link>
        )}
      </div>

      {own && !writing && <OwnStatus review={own} />}
      {writing && me && (
        <ReviewForm
          product={product}
          existing={own}
          verified={mine.data?.verifiedPurchase ?? false}
          onClose={() => setWriting(false)}
        />
      )}

      <div className="mt-6 grid gap-10 lg:grid-cols-[18rem_1fr]">
        <Summary product={product} />
        <div>
          {total > 0 ? (
            <>
              <div className="mb-4 flex items-center justify-end">
                <label className="flex items-center gap-2 text-sm text-steel">
                  Sort by
                  <select
                    value={sort}
                    onChange={(e) => setSort(e.target.value as ReviewSort)}
                    className="h-9 rounded-[var(--radius-tag)] border border-galv bg-paper px-2 text-sm text-ink focus:border-pipe focus:outline-none focus:ring-2 focus:ring-pipe/20"
                  >
                    {(Object.keys(SORT_LABEL) as ReviewSort[]).map((s) => (
                      <option key={s} value={s}>
                        {SORT_LABEL[s]}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <ul className="divide-y divide-galv" aria-busy={list.isFetching}>
                {reviews.map((r) => (
                  <ReviewItem key={r.id} review={r} />
                ))}
              </ul>
              {list.hasNextPage && (
                <Button variant="secondary" className="mt-4" loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
                  Show more reviews
                </Button>
              )}
              {list.isError && <FormError message="The reviews didn't load. Check your connection and try again." />}
            </>
          ) : (
            <div className="flex flex-col items-start gap-2 rounded-[var(--radius-card,12px)] border border-dashed border-galv px-5 py-8">
              <MessageSquareText className="size-6 text-steel" aria-hidden />
              <p className="font-semibold">No reviews yet</p>
              <p className="text-[15px] text-steel">Bought it? Tell other shoppers what you think.</p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function Summary({ product }: { product: ProductDetail }) {
  const rating = product.rating;
  if (!rating) return <div className="hidden lg:block" />;
  const max = Math.max(...rating.distribution, 1);
  return (
    <div className="space-y-5">
      <div>
        <p className="text-5xl font-semibold tabular-nums leading-none">{formatRating(rating.average)}</p>
        <Stars value={Number(rating.average)} size={20} className="mt-2" />
        <p className="mt-1 text-sm text-steel">
          Based on {rating.count} review{rating.count === 1 ? "" : "s"}
        </p>
      </div>
      <dl className="space-y-1.5">
        {[5, 4, 3, 2, 1].map((stars) => {
          const n = rating.distribution[stars - 1] ?? 0;
          return (
            <div key={stars} className="flex items-center gap-2 text-sm">
              <dt className="flex w-8 shrink-0 items-center gap-0.5 tabular-nums text-steel">
                {stars} <Star className="size-3" aria-hidden />
                <span className="sr-only">stars</span>
              </dt>
              <dd className="flex flex-1 items-center gap-2">
                <span className="h-2 flex-1 overflow-hidden rounded-full bg-galv">
                  <span className="block h-full rounded-full bg-[var(--color-stars,#e0a100)]" style={{ width: `${(n / max) * 100}%` }} />
                </span>
                <span className="w-7 text-right tabular-nums text-steel">{n}</span>
              </dd>
            </div>
          );
        })}
      </dl>
      {rating.fit && <FitMeter fit={rating.fit} />}
    </div>
  );
}

/** Where the fit answers lean, as a marker on a small-to-large scale, with the counts in words for anyone not reading the marker. */
function FitMeter({ fit }: { fit: Record<ReviewFit, number> }) {
  const total = fit.small + fit.true + fit.large;
  const lean = total ? (fit.large - fit.small) / total : 0; // -1 … 1
  const verdict = fit.true >= Math.max(fit.small, fit.large) ? "true to size" : fit.small > fit.large ? "small" : "large";
  return (
    <div>
      <p className="text-sm font-semibold">
        Fit: <span className="font-normal">most say it runs {verdict}</span>
      </p>
      <div className="relative mt-3 h-1.5 rounded-full bg-galv" aria-hidden>
        <span className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-paper bg-ink shadow" style={{ left: `${50 + lean * 50}%` }} />
      </div>
      <div className="mt-1.5 flex justify-between text-xs text-steel" aria-hidden>
        <span>Small</span>
        <span>True to size</span>
        <span>Large</span>
      </div>
      <p className="sr-only">
        {fit.small} said it runs small, {fit.true} said true to size, {fit.large} said it runs large.
      </p>
    </div>
  );
}

function ReviewItem({ review }: { review: PublicReview }) {
  const { date } = useStoreConfig();
  return (
    <li className="py-5 first:pt-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Stars value={review.rating} size={15} />
        {review.title && <p className="font-semibold">{review.title}</p>}
      </div>
      <p className="mt-2 whitespace-pre-line break-words text-[15px] leading-relaxed">{review.body}</p>
      <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-steel">
        <span className="font-medium text-ink">{review.authorName}</span>
        {review.verifiedPurchase && (
          <span className="inline-flex items-center gap-1 text-pipe">
            <BadgeCheck className="size-4" aria-hidden /> Verified purchase
          </span>
        )}
        <time dateTime={review.createdAt}>{date(review.createdAt)}</time>
        {review.variantLabel && <span>{review.variantLabel}</span>}
        {review.fit && <span>{FIT_LABEL[review.fit]}</span>}
      </p>
      {review.staffReply && (
        <div className="mt-3 rounded-[var(--radius-tag)] border-l-2 border-pipe bg-pipe-tint/60 px-3 py-2 text-[15px]">
          <p className="text-xs font-semibold uppercase tracking-wide text-steel">Reply from the shop</p>
          <p className="mt-1 whitespace-pre-line break-words">{review.staffReply}</p>
        </div>
      )}
    </li>
  );
}

function OwnStatus({ review }: { review: OwnReview }) {
  const copy =
    review.status === "pending"
      ? "Thanks for your review. It will appear here once the shop has checked it."
      : review.status === "approved"
        ? "Your review is live on this page."
        : "Your review wasn't published. You can edit it and send it again.";
  return (
    <p role="status" className="mt-4 flex items-start gap-2 rounded-[var(--radius-tag)] bg-pipe-tint px-3 py-2 text-[15px] text-pipe-dark">
      <CheckCircle2 className="mt-0.5 size-5 shrink-0" aria-hidden /> {copy}
    </p>
  );
}

function ReviewForm({
  product,
  existing,
  verified,
  onClose,
}: {
  product: ProductDetail;
  existing: OwnReview | null;
  verified: boolean;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [rating, setRating] = useState(existing?.rating ?? 0);
  const [hover, setHover] = useState(0);
  const [title, setTitle] = useState(existing?.title ?? "");
  const [body, setBody] = useState(existing?.body ?? "");
  const [fit, setFit] = useState<ReviewFit | "">(existing?.fit ?? "");
  const [variantId, setVariantId] = useState(existing?.variantId ?? "");
  const [website, setWebsite] = useState("");
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const starsId = useId();
  const fitId = useId();
  const sized = !!sizeAxis(product.optionAxes);

  const ratingError = touched && rating === 0 ? "Choose a star rating" : null;
  const bodyError = touched && body.trim().length < 3 ? "Say a few words about it" : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    setError(null);
    if (rating === 0 || body.trim().length < 3) return;
    setPending(true);
    try {
      await reviewsApi(api).write({
        productId: product.id,
        rating,
        body: body.trim(),
        ...(title.trim() ? { title: title.trim() } : {}),
        ...(fit ? { fit } : {}),
        ...(variantId ? { variantId } : {}),
        website,
      });
      await qc.invalidateQueries({ queryKey: ["my-review", product.id] });
      onClose();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setPending(false);
    }
  };

  const shown = hover || rating;

  return (
    <form onSubmit={submit} noValidate className="mt-6 max-w-2xl space-y-4 rounded-[var(--radius-card,12px)] border border-galv p-5">
      <p className="text-sm text-steel">
        Reviews are checked by the shop before they appear.{verified && " You bought this, so yours will show as a verified purchase."}
      </p>

      <fieldset aria-describedby={ratingError ? `${starsId}-error` : undefined}>
        <legend className="text-sm font-medium">Your rating</legend>
        <div className="mt-1 flex items-center gap-3">
          <div className="flex" onMouseLeave={() => setHover(0)}>
            {[1, 2, 3, 4, 5].map((n) => (
              <label key={n} className="cursor-pointer p-1" onMouseEnter={() => setHover(n)}>
                <input type="radio" name={starsId} value={n} checked={rating === n} onChange={() => setRating(n)} className="peer sr-only" />
                <Star
                  aria-hidden
                  className={cn(
                    "size-8 text-[var(--color-stars,#e0a100)] transition-transform peer-focus-visible:rounded peer-focus-visible:outline-2 peer-focus-visible:outline-pipe motion-reduce:transition-none",
                    n <= shown ? "fill-current" : "opacity-35",
                    n === hover && "scale-110",
                  )}
                />
                <span className="sr-only">
                  {n} star{n === 1 ? "" : "s"}, {STAR_WORDS[n]}
                </span>
              </label>
            ))}
          </div>
          <span className="text-sm text-steel" aria-hidden>
            {STAR_WORDS[shown]}
          </span>
        </div>
        {ratingError && (
          <p id={`${starsId}-error`} role="alert" className="mt-1 text-sm text-signal">
            {ratingError}
          </p>
        )}
      </fieldset>

      <TextField label="Headline (optional)" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Sum it up in a few words" />
      <TextAreaField
        label="Your review"
        rows={5}
        maxLength={2000}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        onBlur={() => setTouched(true)}
        error={bodyError}
        hint={`${body.length}/2000`}
      />

      {product.variants.length > 1 && (
        <SelectField label="Which one did you get? (optional)" value={variantId} onChange={(e) => setVariantId(e.target.value)}>
          <option value="">Not saying</option>
          {product.variants.map((v) => (
            <option key={v.id} value={v.id}>
              {Object.values(v.options).join(" / ") || v.name}
            </option>
          ))}
        </SelectField>
      )}

      {sized && (
        <fieldset>
          <legend className="text-sm font-medium">How did it fit? (optional)</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {(Object.keys(FIT_LABEL) as ReviewFit[]).map((f) => (
              <label
                key={f}
                className={cn(
                  "inline-flex h-10 cursor-pointer items-center rounded-full border px-4 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-pipe/40",
                  fit === f ? "border-ink bg-ink text-paper" : "border-galv hover:border-steel-light",
                )}
              >
                <input type="radio" name={fitId} value={f} checked={fit === f} onChange={() => setFit(f)} className="sr-only" />
                {FIT_LABEL[f]}
              </label>
            ))}
          </div>
        </fieldset>
      )}

      {/* Honeypot: invisible and unreachable for people, tempting for form-filling scripts. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label>
          Leave this field empty
          <input type="text" name="website" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
        </label>
      </div>

      <div aria-live="polite">
        <FormError message={error} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" loading={pending}>
          {existing ? "Send updated review" : "Send review"}
        </Button>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
