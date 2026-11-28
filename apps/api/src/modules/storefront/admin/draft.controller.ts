import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { Audited, RequirePermissions } from "../../../common/decorators/index.js";
import { zodPipe } from "../../../common/pipes/zod-validation.pipe.js";
import { DraftPatchSchema, PreviewLinkSchema, type DraftPatchDto, type PreviewLinkDto } from "./appearance.dto.js";
import { DraftService } from "./draft.service.js";

/**
 * The store's unpublished look (theme, home sections, menus), its preview, and
 * the history of what was published. Saving a draft changes nothing a shopper
 * sees; only `publish` does, and that is what gets audited.
 */
@ApiTags("storefront-admin")
@Controller("storefront-admin")
export class DraftController {
  constructor(private readonly drafts: DraftService) {}

  @Get("draft")
  @RequirePermissions("storefront:read")
  get() {
    return this.drafts.get();
  }

  @Patch("draft")
  @RequirePermissions("storefront:write")
  update(@Body(zodPipe(DraftPatchSchema)) dto: DraftPatchDto) {
    return this.drafts.update(dto);
  }

  @Delete("draft")
  @RequirePermissions("storefront:write")
  discard() {
    return this.drafts.discard();
  }

  @Post("draft/publish")
  @RequirePermissions("storefront:write")
  @Audited("storefronts", "publish_look")
  publish() {
    return this.drafts.publish();
  }

  @Get("versions")
  @RequirePermissions("storefront:read")
  versions() {
    return this.drafts.versions();
  }

  @Post("versions/:id/restore")
  @RequirePermissions("storefront:write")
  restore(@Param("id", ParseUUIDPipe) id: string) {
    return this.drafts.restore(id);
  }

  /** Read access is enough: a preview shows the draft to the person asking, and changes nothing. */
  @Post("preview")
  @RequirePermissions("storefront:read")
  preview(@Body(zodPipe(PreviewLinkSchema)) dto: PreviewLinkDto) {
    return this.drafts.previewLink(dto.path);
  }
}
