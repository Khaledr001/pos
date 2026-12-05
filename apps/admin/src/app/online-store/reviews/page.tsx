"use client";

import React, { useCallback, useEffect, useId, useMemo, useState } from "react";
import { BadgeCheck, Check, ImageOff, MessageSquareReply, MessageSquareText, Star, Trash2, X } from "lucide-react";
import { REVIEW_STATUSES, type AdminReviewPage, type AdminReviewRow, type ReviewFit, type ReviewStatus } from "@devsfleet/shared-types";
import { useAuth } from "@/lib/auth-context";
import { api } from "@/lib/api-client";
import { usePermission } from "@/lib/require-auth";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { SelectField } from "@/components/ui/select";
import { TablePagination } from "@/components/ui/data-table";
import { Loading, Notice, PageHeader, errorText, textareaClass } from "../shared";

const PAGE_SIZE = 20;

const STATUS_LABEL: Record<ReviewStatus, string> = { pending: "Waiting", approved: "Approved", rejected: "Rejected" };
const TONE: Record<ReviewStatus, "warning" | "success" | "secondary"> = { pending: "warning", approved: "success", rejected: "secondary" };
const FIT_LABEL: Record<ReviewFit, string> = { small: "Runs small", true: "True to size", large: "Runs large" };
const EMPTY_COUNTS = Object.fromEntries(REVIEW_STATUSES.map((s) => [s, 0])) as Record<ReviewStatus, number>;
const when = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

/**
 * The review queue. Nothing a shopper writes reaches the shop until it is
 * approved here, and an edited review comes back here. Each review is shown in
 * full, because the decision is about the words: a table row would hide them.
 */
export default function ReviewsPage() {
  const { tokens } = useAuth();
  const mayWrite = usePermission("storefront:write");
  const auth = useMemo(() => ({ accessToken: tokens?.accessToken }), [tokens]);

  const [status, setStatus] = useState<ReviewStatus | "">("pending");
  const [rating, setRating] = useState("");
  const [verified, setVerified] = useState("");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<AdminReviewPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(
        await api.get<AdminReviewPage>("/storefront-admin/reviews", {
          ...auth,
          query: { page, pageSize: PAGE_SIZE, status: status || undefined, rating: rating || undefined, verified: verified || undefined, q: query || undefined },
        }),
      );
      setError(null);
    } catch (err) {
      setError(errorText(err, "Failed to load reviews."));
    } finally {
      setLoading(false);
    }
  }, [auth, page, status, rating, verified, query]);

  useEffect(() => {
    void load();
  }, [load]);

  const counts = data?.counts ?? EMPTY_COUNTS;
  const totalAll = REVIEW_STATUSES.reduce((n, s) => n + (counts[s] ?? 0), 0);
  const items = data?.items ?? [];
  const filtered = !!(query || rating || verified);

  const tab = (value: ReviewStatus | "", label: string, n: number) => (
    <button
      key={value || "all"}
      type="button"
      aria-pressed={status === value}
      onClick={() => {
        setStatus(value);
        setPage(1);
      }}
      className={cn(
        "min-h-9 cursor-pointer rounded-full border px-3.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        status === value ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground hover:bg-accent",
      )}
    >
      {label} <span className="ml-1 font-mono tabular-nums opacity-80">{n}</span>
    </button>
  );

  const changed = (message: string) => {
    setSuccess(message);
    void load();
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Reviews" description="What shoppers say about your products. A review appears on the shop only after you approve it." />
      {success && <Notice kind="success" message={success} onClose={() => setSuccess(null)} />}
      {error && <Notice kind="error" message={error} onClose={() => setError(null)} />}

      <div className="flex flex-wrap gap-2" role="group" aria-label="Review status">
        {REVIEW_STATUSES.map((s) => tab(s, STATUS_LABEL[s], counts[s] ?? 0))}
        {tab("", "All", totalAll)}
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div className="w-full sm:w-72">
          <Input type="search" aria-label="Search reviews" placeholder="Search product, name or text" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="w-full sm:w-40">
          <SelectField
            size="sm"
            label="Stars"
            value={rating}
            onValueChange={(v) => {
              setRating(v);
              setPage(1);
            }}
            options={[{ value: "", label: "Any stars" }, ...[5, 4, 3, 2, 1].map((n) => ({ value: String(n), label: `${n} star${n === 1 ? "" : "s"}` }))]}
          />
        </div>
        <div className="w-full sm:w-48">
          <SelectField
            size="sm"
            label="Purchase"
            value={verified}
            onValueChange={(v) => {
              setVerified(v);
              setPage(1);
            }}
            options={[
              { value: "", label: "Buyers and others" },
              { value: "true", label: "Verified buyers" },
              { value: "false", label: "Not verified" },
            ]}
          />
        </div>
      </div>

      {loading && !data ? (
        <Loading label="Loading reviews..." />
      ) : items.length === 0 ? (
        <Card className="flex flex-col items-center gap-2 px-6 py-14 text-center">
          <MessageSquareText className="h-8 w-8 text-muted-foreground" aria-hidden />
          <p className="font-medium text-foreground">
            {filtered ? "No reviews match" : status === "pending" ? "Nothing waiting for approval" : status ? `No ${STATUS_LABEL[status].toLowerCase()} reviews` : "No reviews yet"}
          </p>
          <p className="max-w-sm text-sm text-muted-foreground">
            {filtered ? "Try another filter." : "When a signed-in shopper reviews a product, it lands here first."}
          </p>
        </Card>
      ) : (
        <ul className="space-y-3">
          {items.map((review) => (
            <li key={review.id}>
              <ReviewCard review={review} mayWrite={mayWrite} auth={auth} onChanged={changed} onError={setError} />
            </li>
          ))}
        </ul>
      )}
      <TablePagination page={page} pageSize={PAGE_SIZE} total={data?.total ?? 0} onPageChange={setPage} noun="reviews" />
    </div>
  );
}

function ReviewCard({
  review,
  mayWrite,
  auth,
  onChanged,
  onError,
}: {
  review: AdminReviewRow;
  mayWrite: boolean;
  auth: { accessToken: string | undefined };
  onChanged: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [replying, setReplying] = useState(false);
  const [reply, setReply] = useState(review.staffReply ?? "");
  const replyId = useId();

  useEffect(() => setReply(review.staffReply ?? ""), [review.staffReply]);

  async function patch(body: { status?: ReviewStatus; reply?: string }, message: string) {
    setBusy(true);
    try {
      await api.patch(`/storefront-admin/reviews/${review.id}`, body, auth);
      setReplying(false);
      onChanged(message);
    } catch (err) {
      onError(errorText(err, "Could not update that review."));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm(`Delete ${review.authorName}'s review of ${review.product.name}? This cannot be undone. To keep a record, reject it instead.`)) return;
    setBusy(true);
    try {
      await api.delete(`/storefront-admin/reviews/${review.id}`, auth);
      onChanged("Review deleted.");
    } catch (err) {
      onError(errorText(err, "Could not delete that review."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-4 sm:p-5">
      <div className="flex items-start gap-3">
        {review.product.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- the shop's own product photo, any host
          <img src={review.product.imageUrl} alt="" className="h-12 w-12 shrink-0 rounded-md object-cover" />
        ) : (
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-md bg-muted">
            <ImageOff className="h-4 w-4 text-muted-foreground" aria-hidden />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="truncate text-sm font-medium text-foreground">{review.product.name}</span>
            <Badge variant={TONE[review.status]}>{STATUS_LABEL[review.status]}</Badge>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <Stars rating={review.rating} />
            <span>
              {review.authorName}
              {review.accountEmail && <span className="hidden sm:inline"> · {review.accountEmail}</span>}
            </span>
            {review.verifiedPurchase && (
              <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                <BadgeCheck className="h-3.5 w-3.5" aria-hidden /> Verified purchase
              </span>
            )}
            <span>{when(review.createdAt)}</span>
          </div>
        </div>
      </div>

      <div className="mt-3 space-y-1.5 text-sm">
        {review.title && <p className="font-semibold text-foreground">{review.title}</p>}
        <p className="whitespace-pre-wrap break-words text-foreground">{review.body}</p>
        {(review.variantLabel || review.fit) && (
          <p className="text-xs text-muted-foreground">{[review.variantLabel, review.fit ? FIT_LABEL[review.fit] : null].filter(Boolean).join(" · ")}</p>
        )}
      </div>

      {review.staffReply && !replying && (
        <div className="mt-3 rounded-lg border-l-2 border-primary bg-muted/50 px-3 py-2 text-sm">
          <p className="text-xs font-medium text-muted-foreground">Your reply</p>
          <p className="mt-0.5 whitespace-pre-wrap break-words text-foreground">{review.staffReply}</p>
        </div>
      )}

      {replying && (
        <div className="mt-3 space-y-2">
          <label htmlFor={replyId} className="block text-xs font-medium text-foreground">
            Public reply <span className="font-normal text-muted-foreground">(shown under the review on the shop)</span>
          </label>
          <textarea id={replyId} rows={3} maxLength={2000} className={textareaClass} value={reply} onChange={(e) => setReply(e.target.value)} />
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => { setReplying(false); setReply(review.staffReply ?? ""); }}>
              Cancel
            </Button>
            {review.staffReply && (
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void patch({ reply: "" }, "Reply removed.")}>
                Remove reply
              </Button>
            )}
            <Button type="button" size="sm" disabled={busy || !reply.trim() || reply.trim() === review.staffReply} onClick={() => void patch({ reply }, "Reply saved.")}>
              Save reply
            </Button>
          </div>
        </div>
      )}

      {mayWrite && !replying && (
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-3">
          {review.status !== "approved" && (
            <Button type="button" size="sm" disabled={busy} onClick={() => void patch({ status: "approved" }, "Approved. It is on the shop now.")}>
              <Check className="h-4 w-4" /> Approve
            </Button>
          )}
          {review.status !== "rejected" && (
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void patch({ status: "rejected" }, review.status === "approved" ? "Rejected and taken off the shop." : "Rejected.")}>
              <X className="h-4 w-4" /> Reject
            </Button>
          )}
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setReplying(true)}>
            <MessageSquareReply className="h-4 w-4" /> {review.staffReply ? "Edit reply" : "Reply"}
          </Button>
          <Button type="button" size="sm" variant="ghost" className="ml-auto text-destructive" disabled={busy} onClick={() => void remove()}>
            <Trash2 className="h-4 w-4" /> Delete
          </Button>
        </div>
      )}
    </Card>
  );
}

function Stars({ rating }: { rating: number }) {
  return (
    <span className="inline-flex items-center gap-0.5" role="img" aria-label={`${rating} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} className={cn("h-3.5 w-3.5", n <= rating ? "fill-amber-400 text-amber-400" : "text-muted-foreground/40")} aria-hidden />
      ))}
    </span>
  );
}
