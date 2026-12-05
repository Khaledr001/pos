import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Query } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { Audited, RequirePermissions } from "../../../common/decorators/index.js";
import { zodPipe } from "../../../common/pipes/zod-validation.pipe.js";
import { ListReviewsSchema, ModerateReviewSchema, type ListReviewsDto, type ModerateReviewDto } from "./reviews.dto.js";
import { ReviewsAdminService } from "./reviews-admin.service.js";

@ApiTags("storefront-admin")
@Controller("storefront-admin/reviews")
export class ReviewsAdminController {
  constructor(private readonly reviews: ReviewsAdminService) {}

  @Get()
  @RequirePermissions("storefront:read")
  list(@Query(zodPipe(ListReviewsSchema)) dto: ListReviewsDto) {
    return this.reviews.list(dto);
  }

  /** Approve, reject, or answer in public. */
  @Patch(":id")
  @RequirePermissions("storefront:write")
  @Audited("product_reviews", "update")
  moderate(@Param("id", ParseUUIDPipe) id: string, @Body(zodPipe(ModerateReviewSchema)) dto: ModerateReviewDto) {
    return this.reviews.moderate(id, dto);
  }

  @Delete(":id")
  @RequirePermissions("storefront:write")
  @Audited("product_reviews", "delete")
  remove(@Param("id", ParseUUIDPipe) id: string) {
    return this.reviews.remove(id);
  }
}
