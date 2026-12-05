import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import { zodPipe } from "../../../common/pipes/zod-validation.pipe.js";
import { RequireShopper, RequireSiteFeature, StorefrontRoute } from "../context/storefront.guard.js";
import { ReviewPageQuerySchema, WriteReviewSchema, type ReviewPageQueryDto, type WriteReviewDto } from "./dto.js";
import { ReviewsService } from "./reviews.service.js";

@ApiTags("storefront")
@StorefrontRoute()
@RequireSiteFeature("reviews")
@Controller("storefront")
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  /** Approved reviews only. Public: they are on the product page for anyone. */
  @Get("catalog/products/:slug/reviews")
  list(@Param("slug") slug: string, @Query(zodPipe(ReviewPageQuerySchema)) query: ReviewPageQueryDto) {
    return this.reviews.list(slug, query);
  }

  @Post("reviews")
  @RequireShopper()
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  write(@Body(zodPipe(WriteReviewSchema)) dto: WriteReviewDto) {
    return this.reviews.write(dto);
  }

  /** The shopper's own review, whatever its status, so the form can say it is waiting for approval. */
  @Get("me/reviews/:productId")
  @RequireShopper()
  mine(@Param("productId", ParseUUIDPipe) productId: string) {
    return this.reviews.mine(productId);
  }
}
