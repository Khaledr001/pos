import { and, asc, desc, eq, schema, sql, type SQL, type Transaction } from "@devsfleet/db";
import type { OwnReview, PublicReview, PublicReviewPage, ReviewSort } from "@devsfleet/shared-types";
import { AppError, ERROR_CODES } from "@devsfleet/shared-utils";
import { Injectable } from "@nestjs/common";
import { RequestContext } from "../../../common/context/request-context.js";
import { TenantDatabase } from "../../../database/tenant-database.service.js";
import { requireShopper } from "../context/storefront.guard.js";
import { HANDOVER } from "../orders/web-order-status.js";
import type { ReviewPageQueryDto, WriteReviewDto } from "./dto.js";
import { publicAuthorName, refreshListingRating, variantLabel } from "./rating.js";
import { ReviewNotifier } from "./review-notifier.service.js";

export const REVIEW_PAGE_SIZE = 10;

type ReviewRecord = typeof schema.productReviews.$inferSelect;

const ORDER: Record<ReviewSort, (r: typeof schema.productReviews) => SQL[]> = {
  recent: (r) => [desc(r.createdAt), desc(r.id)],
  highest: (r) => [desc(r.rating), desc(r.createdAt), desc(r.id)],
  lowest: (r) => [asc(r.rating), desc(r.createdAt), desc(r.id)],
};

export function ownView(row: ReviewRecord): OwnReview {
  return {
    id: row.id,
    rating: row.rating,
    title: row.title,
    body: row.body,
    fit: row.fit,
    variantId: row.variantId,
    status: row.status,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Did this shopper buy this product? A sale to their customer record (a till
 * sale, or a web order handed over and turned into one) or a web order of
 * theirs that reached delivered or collected. A voided sale doesn't count; a
 * returned one does: they bought it, and "didn't fit, sent it back" is a
 * review worth reading.
 */
export async function hasBought(tx: Transaction, who: { accountId: string; customerId: string }, productId: string): Promise<boolean> {
  const handover = sql.join(HANDOVER.map((s) => sql`${s}`), sql`, `);
  const [row] = await tx.execute<{ bought: boolean }>(sql`
    SELECT (
      EXISTS (
        SELECT 1 FROM sales s
        JOIN sale_items si ON si.sale_id = s.id
        JOIN product_variants v ON v.id = si.variant_id
        WHERE s.customer_id = ${who.customerId} AND s.status <> 'voided' AND v.product_id = ${productId}
      ) OR EXISTS (
        SELECT 1 FROM web_orders w
        JOIN order_items oi ON oi.order_id = w.order_id
        JOIN product_variants v ON v.id = oi.variant_id
        WHERE w.account_id = ${who.accountId} AND w.status IN (${handover}) AND v.product_id = ${productId}
      )
    ) AS bought`);
  return Boolean(row?.bought);
}

/**
 * Product reviews, the shopper's side: reading the approved ones, and writing
 * (or rewriting) your own.
 *
 * Nothing a shopper writes is shown until staff approve it, and an edit goes
 * back to the queue: approval is of the words, not of the person. One review
 * per shopper per product, enforced by a unique index, so a second submit is
 * an edit, never a second vote.
 */
@Injectable()
export class ReviewsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly notifier: ReviewNotifier,
  ) {}

  async list(slug: string, query: ReviewPageQueryDto): Promise<PublicReviewPage> {
    return this.db.run(async (tx) => {
      const productId = await this.publishedProductId(tx, { slug });
      const r = schema.productReviews;
      const where = and(eq(r.productId, productId), eq(r.status, "approved"));
      const [rows, [total]] = await Promise.all([
        tx
          .select({ review: r, options: schema.productVariants.attributes, variantName: schema.productVariants.variantName })
          .from(r)
          .leftJoin(schema.productVariants, eq(schema.productVariants.id, r.variantId))
          .where(where)
          .orderBy(...ORDER[query.sort](r))
          .limit(REVIEW_PAGE_SIZE)
          .offset((query.page - 1) * REVIEW_PAGE_SIZE),
        tx.select({ n: sql<number>`count(*)::int` }).from(r).where(where),
      ]);
      return {
        total: Number(total?.n ?? 0),
        page: query.page,
        pageSize: REVIEW_PAGE_SIZE,
        items: rows.map(({ review, options, variantName }) => publicView(review, variantLabel(options as Record<string, unknown> | null, variantName))),
      };
    });
  }

  async mine(productId: string): Promise<{ review: OwnReview | null; verifiedPurchase: boolean }> {
    const shopper = requireShopper();
    return this.db.run(async (tx) => {
      const [row] = await tx
        .select()
        .from(schema.productReviews)
        .where(and(eq(schema.productReviews.accountId, shopper.accountId), eq(schema.productReviews.productId, productId)));
      return { review: row ? ownView(row) : null, verifiedPurchase: await hasBought(tx, shopper, productId) };
    });
  }

  /** Always "waiting for approval": nothing here goes live on its own. */
  async write(dto: WriteReviewDto): Promise<{ review: OwnReview | null }> {
    // A bot that filled the hidden field gets the same shape back and nothing is stored.
    if (dto.website) return { review: null };

    const shopper = requireShopper();
    const { review, productName } = await this.db.run(async (tx) => {
      const productId = await this.publishedProductId(tx, { id: dto.productId });
      if (dto.variantId) {
        const variant = await tx.query.productVariants.findFirst({
          where: (t, { and: a, eq: e, isNull: n }) => a(e(t.id, dto.variantId!), e(t.productId, productId), n(t.deletedAt)),
          columns: { id: true },
        });
        if (!variant) throw new AppError(ERROR_CODES.VALIDATION_FAILED, "That size or colour isn't one of this product's.");
      }
      const account = await tx.query.shopperAccounts.findFirst({
        where: (t, { eq: e }) => e(t.id, shopper.accountId),
        columns: { firstName: true, lastName: true },
      });
      if (!account) throw new AppError(ERROR_CODES.SHOPPER_AUTH_REQUIRED, "Sign in again to write a review.");
      const verifiedPurchase = await hasBought(tx, shopper, productId);

      const r = schema.productReviews;
      const content = {
        variantId: dto.variantId ?? null,
        authorName: publicAuthorName(account.firstName, account.lastName),
        rating: dto.rating,
        title: dto.title ?? null,
        body: dto.body,
        fit: dto.fit ?? null,
        verifiedPurchase,
        status: "pending" as const,
        moderatedAt: null,
        moderatedBy: null,
        updatedAt: new Date(),
      };
      const [row] = await tx
        .insert(r)
        .values({ tenantId: RequestContext.requireTenantId(), productId, accountId: shopper.accountId, ...content })
        .onConflictDoUpdate({ target: [r.accountId, r.productId], targetWhere: sql`account_id IS NOT NULL`, set: content })
        .returning();
      // An approved review that was just edited has left the average until it is approved again.
      await refreshListingRating(tx, productId);
      const product = await tx.query.products.findFirst({ where: (t, { eq: e }) => e(t.id, productId), columns: { name: true } });
      return { review: row!, productName: product?.name ?? "a product" };
    });

    await this.notifier.reviewWaiting(review.productId, productName, review.rating);
    return { review: ownView(review) };
  }

  /** A product the shop is showing online. Anything else is "not found", whatever the reason. */
  private async publishedProductId(tx: Transaction, by: { slug: string } | { id: string }): Promise<string> {
    const [row] = await tx
      .select({ id: schema.products.id })
      .from(schema.productListings)
      .innerJoin(schema.products, eq(schema.products.id, schema.productListings.productId))
      .where(
        and(
          "slug" in by ? eq(schema.productListings.slug, by.slug) : eq(schema.products.id, by.id),
          eq(schema.productListings.isPublished, true),
          eq(schema.products.isActive, true),
          sql`${schema.products.deletedAt} IS NULL`,
        ),
      );
    if (!row) throw new AppError(ERROR_CODES.PRODUCT_NOT_FOUND, "That product is not available online.");
    return row.id;
  }
}

export function publicView(row: ReviewRecord, label: string | null): PublicReview {
  return {
    id: row.id,
    authorName: row.authorName,
    rating: row.rating,
    title: row.title,
    body: row.body,
    fit: row.fit,
    variantLabel: label,
    verifiedPurchase: row.verifiedPurchase,
    staffReply: row.staffReply,
    createdAt: row.createdAt.toISOString(),
  };
}
