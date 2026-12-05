import { and, desc, eq, schema, sql, type SQL, type Transaction } from "@devsfleet/db";
import { REVIEW_STATUSES, type AdminReviewPage, type AdminReviewRow, type ReviewStatus } from "@devsfleet/shared-types";
import { AppError, ERROR_CODES } from "@devsfleet/shared-utils";
import { Injectable } from "@nestjs/common";
import { RequestContext } from "../../../common/context/request-context.js";
import { TenantDatabase } from "../../../database/tenant-database.service.js";
import { refreshListingRating, variantLabel } from "../reviews/rating.js";
import { publicView } from "../reviews/reviews.service.js";
import type { ListReviewsDto, ModerateReviewDto } from "./reviews.dto.js";

function reviewRows(tx: Transaction, where: SQL | undefined) {
  const r = schema.productReviews;
  return tx
    .select({
      review: r,
      productName: schema.products.name,
      productImage: schema.products.imageUrl,
      slug: schema.productListings.slug,
      options: schema.productVariants.attributes,
      variantName: schema.productVariants.variantName,
      accountEmail: schema.shopperAccounts.email,
    })
    .from(r)
    .innerJoin(schema.products, eq(schema.products.id, r.productId))
    .leftJoin(schema.productListings, eq(schema.productListings.productId, r.productId))
    .leftJoin(schema.productVariants, eq(schema.productVariants.id, r.variantId))
    .leftJoin(schema.shopperAccounts, eq(schema.shopperAccounts.id, r.accountId))
    .where(where)
    .$dynamic();
}

const escapeLike = (value: string) => value.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * The review queue. Nothing a shopper writes reaches the shop until someone
 * here approves it; every change that could move a product's stars
 * recomputes the listing's rating in the same transaction, so a card can
 * never show an average that includes a rejected review.
 */
@Injectable()
export class ReviewsAdminService {
  constructor(private readonly db: TenantDatabase) {}

  private scope(filters: ListReviewsDto): SQL[] {
    const r = schema.productReviews;
    const conditions: SQL[] = [];
    if (filters.rating) conditions.push(eq(r.rating, filters.rating));
    if (filters.verified !== undefined) conditions.push(eq(r.verifiedPurchase, filters.verified));
    if (filters.productId) conditions.push(eq(r.productId, filters.productId));
    if (filters.q) {
      const like = `%${escapeLike(filters.q)}%`;
      conditions.push(sql`(${schema.products.name} ILIKE ${like} OR ${r.authorName} ILIKE ${like} OR ${r.title} ILIKE ${like} OR ${r.body} ILIKE ${like})`);
    }
    return conditions;
  }

  async list(dto: ListReviewsDto): Promise<AdminReviewPage> {
    const r = schema.productReviews;
    const scope = this.scope(dto);
    const where = and(...scope, dto.status ? eq(r.status, dto.status) : undefined);
    return this.db.run(async (tx) => {
      const [rows, [total], grouped] = await Promise.all([
        reviewRows(tx, where)
          .orderBy(desc(r.createdAt), desc(r.id))
          .limit(dto.pageSize)
          .offset((dto.page - 1) * dto.pageSize),
        tx.select({ n: sql<number>`count(*)::int` }).from(r).innerJoin(schema.products, eq(schema.products.id, r.productId)).where(where),
        tx
          .select({ status: r.status, n: sql<number>`count(*)::int` })
          .from(r)
          .innerJoin(schema.products, eq(schema.products.id, r.productId))
          .where(and(...scope))
          .groupBy(r.status),
      ]);
      const counts = Object.fromEntries(REVIEW_STATUSES.map((s) => [s, 0])) as Record<ReviewStatus, number>;
      for (const row of grouped) counts[row.status] = Number(row.n);
      return { total: Number(total?.n ?? 0), page: dto.page, items: rows.map(adminView), counts };
    });
  }

  async moderate(id: string, dto: ModerateReviewDto): Promise<AdminReviewRow> {
    const user = RequestContext.requireUser();
    return this.db.run(async (tx) => {
      const current = await this.require(tx, id);
      const now = new Date();
      const reply = dto.reply === undefined ? undefined : dto.reply || null;
      await tx
        .update(schema.productReviews)
        .set({
          ...(dto.status !== undefined && dto.status !== current.status ? { status: dto.status, moderatedAt: now, moderatedBy: user.id } : {}),
          ...(reply !== undefined ? { staffReply: reply, repliedAt: reply ? now : null, repliedBy: reply ? user.id : null } : {}),
          updatedAt: now,
        })
        .where(eq(schema.productReviews.id, id));
      // A reply alone doesn't move the stars, but the listing's updated_at is what refreshes the cached product page.
      await refreshListingRating(tx, current.productId);
      const [row] = await reviewRows(tx, eq(schema.productReviews.id, id));
      return adminView(row!);
    });
  }

  /** For spam and a shopper's request to be forgotten. Rejecting keeps the record; deleting doesn't. */
  async remove(id: string): Promise<{ deleted: true }> {
    return this.db.run(async (tx) => {
      const current = await this.require(tx, id);
      await tx.delete(schema.productReviews).where(eq(schema.productReviews.id, id));
      await refreshListingRating(tx, current.productId);
      return { deleted: true as const };
    });
  }

  private async require(tx: Transaction, id: string) {
    const row = await tx.query.productReviews.findFirst({ where: (t, { eq: e }) => e(t.id, id), columns: { id: true, productId: true, status: true } });
    if (!row) throw new AppError(ERROR_CODES.NOT_FOUND, "That review no longer exists.");
    return row;
  }
}

type Row = Awaited<ReturnType<typeof reviewRows>>[number];

function adminView(row: Row): AdminReviewRow {
  const { review } = row;
  return {
    ...publicView(review, variantLabel(row.options as Record<string, unknown> | null, row.variantName)),
    status: review.status,
    product: { id: review.productId, name: row.productName, slug: row.slug ?? null, imageUrl: row.productImage ?? null },
    accountEmail: row.accountEmail ?? null,
    moderatedAt: review.moderatedAt?.toISOString() ?? null,
    updatedAt: review.updatedAt.toISOString(),
  };
}
