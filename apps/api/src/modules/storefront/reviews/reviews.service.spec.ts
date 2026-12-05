import { describe, expect, it, vi } from "vitest";
import { RequestContext } from "../../../common/context/request-context.js";
import type { TenantDatabase } from "../../../database/tenant-database.service.js";
import { ReviewsAdminService } from "../admin/reviews-admin.service.js";
import type { ReviewNotifier } from "./review-notifier.service.js";
import { ReviewsService } from "./reviews.service.js";

const PRODUCT = "11111111-1111-4111-8111-111111111111";
const OTHER_VARIANT = "22222222-2222-4222-8222-222222222222";
const REVIEW = "33333333-3333-4333-8333-333333333333";

const reviewRow = (over: Record<string, unknown> = {}) => ({
  id: REVIEW,
  tenantId: "t",
  productId: PRODUCT,
  variantId: null,
  accountId: "acct",
  authorName: "Rahim K.",
  rating: 4,
  title: null,
  body: "Comfortable",
  fit: null,
  status: "pending",
  verifiedPurchase: false,
  staffReply: null,
  repliedAt: null,
  repliedBy: null,
  moderatedAt: null,
  moderatedBy: null,
  createdAt: new Date("2026-12-01T10:00:00Z"),
  updatedAt: new Date("2026-12-01T10:00:00Z"),
  ...over,
});

function chain(rows: unknown) {
  const b: Record<string, unknown> = {};
  for (const m of ["from", "where", "innerJoin", "leftJoin", "orderBy", "limit", "offset", "groupBy", "$dynamic"]) b[m] = () => b;
  b.then = (resolve: (v: unknown) => unknown) => resolve(rows);
  return b;
}

function setup(opts: { published?: boolean; variantOk?: boolean; bought?: boolean } = {}) {
  const inserts: { values: Record<string, unknown>; conflict: Record<string, unknown> }[] = [];
  const updates: Record<string, unknown>[] = [];
  const executed: string[] = [];
  const tx = {
    select: () => chain(opts.published === false ? [] : [{ id: PRODUCT }]),
    execute: async (q: { queryChunks?: unknown[] }) => {
      executed.push(JSON.stringify(q));
      return [{ bought: opts.bought ?? false }];
    },
    query: {
      productVariants: { findFirst: async () => (opts.variantOk === false ? undefined : { id: OTHER_VARIANT }) },
      shopperAccounts: { findFirst: async () => ({ firstName: "Rahim", lastName: "Khan" }) },
      products: { findFirst: async () => ({ name: "Court trainer" }) },
    },
    insert: () => ({
      values: (values: Record<string, unknown>) => ({
        onConflictDoUpdate: (conflict: Record<string, unknown>) => ({
          returning: async () => (inserts.push({ values, conflict }), [reviewRow(values)]),
        }),
      }),
    }),
    update: () => ({ set: (v: Record<string, unknown>) => ({ where: async () => void updates.push(v) }) }),
  };
  const db = { run: async (fn: (t: unknown) => unknown) => fn(tx) } as unknown as TenantDatabase;
  const notifier = { reviewWaiting: vi.fn(async () => undefined) };
  const service = new ReviewsService(db, notifier as unknown as ReviewNotifier);
  const asShopper = <T>(fn: () => T) =>
    RequestContext.run({ requestId: "r", startedAt: 0, tenantId: "t", shopper: { accountId: "acct", customerId: "cust" } } as never, fn);
  return { service, inserts, updates, executed, notifier, asShopper };
}

const dto = { productId: PRODUCT, rating: 5, body: "Great fit" };

describe("ReviewsService.write", () => {
  it("answers a honeypot hit like a success and stores nothing", async () => {
    const { service, inserts, notifier, asShopper } = setup();
    expect(await asShopper(() => service.write({ ...dto, website: "bot" }))).toEqual({ review: null });
    expect(inserts).toHaveLength(0);
    expect(notifier.reviewWaiting).not.toHaveBeenCalled();
  });

  it("needs a signed-in shopper", async () => {
    const { service } = setup();
    await expect(RequestContext.run({ requestId: "r", startedAt: 0, tenantId: "t" } as never, () => service.write(dto))).rejects.toMatchObject({
      code: "SHOPPER_AUTH_REQUIRED",
    });
  });

  it("refuses a product that isn't on the shop", async () => {
    const { service, asShopper } = setup({ published: false });
    await expect(asShopper(() => service.write(dto))).rejects.toMatchObject({ code: "PRODUCT_NOT_FOUND" });
  });

  it("refuses a size or colour from another product", async () => {
    const { service, inserts, asShopper } = setup({ variantOk: false });
    await expect(asShopper(() => service.write({ ...dto, variantId: OTHER_VARIANT }))).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(inserts).toHaveLength(0);
  });

  it("upserts one review per shopper, always back to pending, with a snapshotted name and the verified flag", async () => {
    const { service, inserts, updates, notifier, asShopper } = setup({ bought: true });
    const out = await asShopper(() => service.write({ ...dto, fit: "true" }));
    expect(out.review).toMatchObject({ status: "pending", rating: 5, fit: "true" });
    const [{ values, conflict }] = inserts as [(typeof inserts)[number]];
    expect(values).toMatchObject({ accountId: "acct", authorName: "Rahim K.", status: "pending", verifiedPurchase: true, moderatedAt: null });
    // The edit path resets approval too: approval is of the words.
    expect(conflict.set).toMatchObject({ status: "pending", moderatedAt: null, moderatedBy: null, verifiedPurchase: true });
    // The listing's stars are recomputed in the same transaction (an approved review just left the average).
    expect(updates.some((u) => "ratingAvg" in u && "ratingCount" in u)).toBe(true);
    expect(notifier.reviewWaiting).toHaveBeenCalledWith(PRODUCT, "Court trainer", 5);
  });

  it("checks the purchase against till sales and handed-over web orders, not voided sales", async () => {
    const { service, executed, asShopper } = setup();
    await asShopper(() => service.write(dto));
    const q = executed.join("");
    expect(q).toContain("voided");
    expect(q).toContain("delivered");
    expect(q).toContain("collected");
  });
});

describe("ReviewsAdminService.moderate", () => {
  function admin(current = { id: REVIEW, productId: PRODUCT, status: "pending" }) {
    const updates: Record<string, unknown>[] = [];
    const tx = {
      query: { productReviews: { findFirst: async () => current } },
      update: () => ({ set: (v: Record<string, unknown>) => ({ where: async () => void updates.push(v) }) }),
      select: () =>
        chain([{ review: reviewRow({ status: "approved" }), productName: "Court trainer", productImage: null, slug: "court", options: { size: "9" }, variantName: null, accountEmail: "r@example.com" }]),
      delete: () => ({ where: async () => undefined }),
    };
    const db = { run: async (fn: (t: unknown) => unknown) => fn(tx) } as unknown as TenantDatabase;
    const asStaff = <T>(fn: () => T) => RequestContext.run({ requestId: "r", startedAt: 0, tenantId: "t", user: { id: "staff-1", tenantId: "t" } } as never, fn);
    return { service: new ReviewsAdminService(db), updates, asStaff };
  }

  it("records who approved it and recomputes the listing's stars", async () => {
    const { service, updates, asStaff } = admin();
    const row = await asStaff(() => service.moderate(REVIEW, { status: "approved" }));
    expect(updates[0]).toMatchObject({ status: "approved", moderatedBy: "staff-1" });
    expect(updates[1]).toHaveProperty("ratingAvg");
    expect(row).toMatchObject({ status: "approved", variantLabel: "9", product: { name: "Court trainer", slug: "court" } });
  });

  it("an empty reply removes the reply", async () => {
    const { service, updates, asStaff } = admin();
    await asStaff(() => service.moderate(REVIEW, { reply: "" }));
    expect(updates[0]).toMatchObject({ staffReply: null, repliedAt: null, repliedBy: null });
    expect(updates[0]).not.toHaveProperty("status");
  });

  it("deleting recomputes the stars too", async () => {
    const { service, updates, asStaff } = admin();
    await asStaff(() => service.remove(REVIEW));
    expect(updates[0]).toHaveProperty("ratingCount");
  });
});
