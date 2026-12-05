import { eq, schema, sql, type Transaction } from "@devsfleet/db";
import { REVIEW_FITS, type ProductRating, type ReviewFit } from "@devsfleet/shared-types";

/**
 * "Rahim Khan" → "Rahim K.": enough for a shopper to recognise themselves,
 * not enough to find them. Snapshotted on the review when it is written.
 */
export function publicAuthorName(firstName: string, lastName: string): string {
  const first = firstName.trim().slice(0, 60);
  const initial = lastName.trim().charAt(0).toUpperCase();
  if (!first) return initial ? `${initial}.` : "A shopper";
  return initial ? `${first} ${initial}.` : first;
}

/** A variant's options as a reviewer would describe what they bought: "UK 9 / Black". */
export function variantLabel(options: Record<string, unknown> | null | undefined, name?: string | null): string | null {
  const values = Object.values(options ?? {}).map((v) => String(v).trim()).filter(Boolean);
  if (values.length > 0) return values.join(" / ");
  return name?.trim() || null;
}

/**
 * The summary a product page shows, from per-star and per-fit counts of
 * APPROVED reviews. Pure, so the arithmetic is tested without a database.
 * Null when nothing is approved: a product with no reviews has no rating, not
 * a rating of zero.
 */
export function summariseRatings(
  stars: { rating: number; n: number }[],
  fits: { fit: string | null; n: number }[],
): ProductRating | null {
  const distribution = [0, 0, 0, 0, 0];
  for (const row of stars) {
    if (row.rating >= 1 && row.rating <= 5) distribution[row.rating - 1] = distribution[row.rating - 1]! + Number(row.n);
  }
  const count = distribution.reduce((a, b) => a + b, 0);
  if (count === 0) return null;
  // Integer arithmetic in hundredths, rounded half up, so "4.25" is exact and matches the listing column.
  const total = distribution.reduce((sum, n, i) => sum + n * (i + 1), 0);
  const hundredths = Math.floor((total * 100 * 2 + count) / (count * 2));
  const average = `${Math.floor(hundredths / 100)}.${String(hundredths % 100).padStart(2, "0")}`;

  const fit = Object.fromEntries(REVIEW_FITS.map((f) => [f, 0])) as Record<ReviewFit, number>;
  let answered = 0;
  for (const row of fits) {
    if (row.fit && (REVIEW_FITS as readonly string[]).includes(row.fit)) {
      fit[row.fit as ReviewFit] += Number(row.n);
      answered += Number(row.n);
    }
  }
  return { average, count, distribution, fit: answered > 0 ? fit : null };
}

/** The product page's rating, from approved reviews. */
export async function productRating(tx: Transaction, productId: string): Promise<ProductRating | null> {
  const r = schema.productReviews;
  const approved = sql`${r.productId} = ${productId} AND ${r.status} = 'approved'`;
  const [stars, fits] = await Promise.all([
    tx.select({ rating: r.rating, n: sql<number>`count(*)::int` }).from(r).where(approved).groupBy(r.rating),
    tx.select({ fit: r.fit, n: sql<number>`count(*)::int` }).from(r).where(approved).groupBy(r.fit),
  ]);
  return summariseRatings(stars, fits);
}

/**
 * Copy the approved average and count onto the listing, in the same
 * transaction as the change that moved them. Product cards read these two
 * columns instead of aggregating reviews per card, and touching the listing's
 * `updated_at` is what tells cached pages the product changed.
 */
export async function refreshListingRating(tx: Transaction, productId: string): Promise<void> {
  await tx
    .update(schema.productListings)
    .set({
      ratingAvg: sql`(SELECT round(avg(rating)::numeric, 2) FROM product_reviews WHERE product_id = ${productId} AND status = 'approved')`,
      ratingCount: sql`(SELECT count(*)::int FROM product_reviews WHERE product_id = ${productId} AND status = 'approved')`,
      updatedAt: new Date(),
    })
    .where(eq(schema.productListings.productId, productId));
}
