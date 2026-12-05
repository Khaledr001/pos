import { describe, expect, it } from "vitest";
import { ReviewPageQuerySchema, WriteReviewSchema } from "./dto.js";

const productId = "11111111-1111-4111-8111-111111111111";

describe("WriteReviewSchema", () => {
  it("takes a rating of 1 to 5 and nothing else", () => {
    for (const rating of [0, 6, 2.5]) {
      expect(WriteReviewSchema.safeParse({ productId, rating, body: "Good pair" }).success).toBe(false);
    }
    expect(WriteReviewSchema.parse({ productId, rating: "5", body: "Good pair" }).rating).toBe(5);
  });

  it("needs a few words, caps the text, and treats a blank title as none", () => {
    expect(WriteReviewSchema.safeParse({ productId, rating: 4, body: " a " }).success).toBe(false);
    expect(WriteReviewSchema.safeParse({ productId, rating: 4, body: "x".repeat(2001) }).success).toBe(false);
    expect(WriteReviewSchema.safeParse({ productId, rating: 4, body: "Fine", title: "t".repeat(121) }).success).toBe(false);
    expect(WriteReviewSchema.parse({ productId, rating: 4, body: "Fine", title: "  " }).title).toBeUndefined();
  });

  it("only knows three fits", () => {
    expect(WriteReviewSchema.safeParse({ productId, rating: 4, body: "Fine", fit: "huge" }).success).toBe(false);
    expect(WriteReviewSchema.parse({ productId, rating: 4, body: "Fine", fit: "small" }).fit).toBe("small");
  });

  it("lets the honeypot through so the service can answer the bot as if it worked", () => {
    expect(WriteReviewSchema.parse({ productId, rating: 4, body: "Fine", website: "spam.example" }).website).toBe("spam.example");
  });
});

describe("ReviewPageQuerySchema", () => {
  it("defaults to the newest first, page 1", () => {
    expect(ReviewPageQuerySchema.parse({})).toEqual({ page: 1, sort: "recent" });
    expect(ReviewPageQuerySchema.safeParse({ sort: "random" }).success).toBe(false);
  });
});
