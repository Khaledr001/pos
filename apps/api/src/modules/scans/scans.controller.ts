import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  UploadedFiles,
  UseInterceptors,
  type Type,
} from "@nestjs/common";
import { FilesInterceptor } from "@nestjs/platform-express";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Permission, ScanKind } from "@devsfleet/shared-types";
import type { Response } from "express";
import { Audited, RequirePermissions } from "../../common/decorators/index.js";
import { zodPipe } from "../../common/pipes/zod-validation.pipe.js";
import {
  AddLineSchema,
  CreateLineProductSchema,
  CreateScanSchema,
  LineSearchSchema,
  ListScansSchema,
  UpdateLineSchema,
  UpdateScanSchema,
  type AddLineDto,
  type CreateLineProductDto,
  type CreateScanDto,
  type LineSearchDto,
  type ListScansDto,
  type UpdateLineDto,
  type UpdateScanDto,
} from "./dto.js";
import { SCAN_LIMITS, ScansService } from "./scans.service.js";

/**
 * One controller per kind, so each route's permission is a literal in its
 * decorator: scanning a supplier's invoice is receiving stock, scanning a
 * sell invoice is making a sale, and they are granted separately.
 */
function scansController(kind: ScanKind, permission: Permission): Type<unknown> {
  @ApiTags("scans")
  @Controller(`scans/${kind}`)
  class ScansController {
    constructor(readonly scans: ScansService) {}

    @Get("usage")
    @RequirePermissions(permission)
    @ApiOperation({ summary: `Whether ${kind} invoices can be scanned, and how many scans are left this month` })
    usage() {
      return this.scans.usage();
    }

    @Get()
    @RequirePermissions(permission)
    @ApiOperation({ summary: `List scanned ${kind} invoices` })
    list(@Query(zodPipe(ListScansSchema)) query: ListScansDto) {
      return this.scans.list(kind, query);
    }

    @Post()
    @RequirePermissions(permission)
    @Audited("document_scans", "create")
    @UseInterceptors(FilesInterceptor("pages", SCAN_LIMITS.pages, { limits: { fileSize: SCAN_LIMITS.bytesPerPage } }))
    @ApiOperation({ summary: `Upload photos of a ${kind} invoice to be read` })
    create(@UploadedFiles() pages: Express.Multer.File[] | undefined, @Body(zodPipe(CreateScanSchema)) dto: CreateScanDto) {
      return this.scans.create(kind, dto, pages ?? []);
    }

    @Get(":id")
    @RequirePermissions(permission)
    @ApiOperation({ summary: "A scan, its lines and their candidate products" })
    get(@Param("id", ParseUUIDPipe) id: string) {
      return this.scans.get(kind, id);
    }

    @Get(":id/pages/:n")
    @RequirePermissions(permission)
    @ApiOperation({ summary: "One photo of the invoice" })
    async page(@Param("id", ParseUUIDPipe) id: string, @Param("n", ParseIntPipe) n: number, @Res() res: Response) {
      const page = await this.scans.page(kind, id, n);
      res.set({ "Content-Type": page.contentType, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
      res.send(page.data);
    }

    @Patch(":id")
    @RequirePermissions(permission)
    @ApiOperation({ summary: "Edit the invoice header: party, number, date, paid" })
    update(@Param("id", ParseUUIDPipe) id: string, @Body(zodPipe(UpdateScanSchema)) dto: UpdateScanDto) {
      return this.scans.update(kind, id, dto);
    }

    @Post(":id/lines")
    @RequirePermissions(permission)
    @ApiOperation({ summary: "Add a line the reader missed" })
    addLine(@Param("id", ParseUUIDPipe) id: string, @Body(zodPipe(AddLineSchema)) dto: AddLineDto) {
      return this.scans.addLine(kind, id, dto);
    }

    @Patch(":id/lines/:lineId")
    @RequirePermissions(permission)
    @ApiOperation({ summary: "Choose a line's product or unit, correct its numbers, or skip it" })
    updateLine(
      @Param("id", ParseUUIDPipe) id: string,
      @Param("lineId", ParseUUIDPipe) lineId: string,
      @Body(zodPipe(UpdateLineSchema)) dto: UpdateLineDto,
    ) {
      return this.scans.updateLine(kind, id, lineId, dto);
    }

    @Delete(":id/lines/:lineId")
    @RequirePermissions(permission)
    @ApiOperation({ summary: "Remove a line" })
    removeLine(@Param("id", ParseUUIDPipe) id: string, @Param("lineId", ParseUUIDPipe) lineId: string) {
      return this.scans.removeLine(kind, id, lineId);
    }

    @Get(":id/lines/:lineId/search")
    @RequirePermissions(permission)
    @ApiOperation({ summary: "Search products for a line" })
    search(
      @Param("id", ParseUUIDPipe) id: string,
      @Param("lineId", ParseUUIDPipe) lineId: string,
      @Query(zodPipe(LineSearchSchema)) query: LineSearchDto,
    ) {
      return this.scans.search(kind, id, lineId, query);
    }

    @Post(":id/accept-suggestions")
    @RequirePermissions(permission)
    @HttpCode(HttpStatus.OK)
    @ApiOperation({ summary: "Confirm every suggested match" })
    acceptSuggestions(@Param("id", ParseUUIDPipe) id: string) {
      return this.scans.acceptSuggestions(kind, id);
    }

    @Post(":id/lines/:lineId/product")
    @RequirePermissions(permission, "product:write")
    @Audited("products", "create")
    @ApiOperation({ summary: "Create a new product from a line" })
    createProduct(
      @Param("id", ParseUUIDPipe) id: string,
      @Param("lineId", ParseUUIDPipe) lineId: string,
      @Body(zodPipe(CreateLineProductSchema)) dto: CreateLineProductDto,
    ) {
      return this.scans.createProductForLine(kind, id, lineId, dto);
    }

    @Post(":id/retry")
    @RequirePermissions(permission)
    @HttpCode(HttpStatus.OK)
    @ApiOperation({ summary: "Read an invoice again after a failure" })
    retry(@Param("id", ParseUUIDPipe) id: string) {
      return this.scans.retry(kind, id);
    }

    @Post(":id/commit")
    @RequirePermissions(permission)
    @Audited("document_scans", "commit")
    @HttpCode(HttpStatus.OK)
    @ApiOperation({ summary: kind === "purchase" ? "Receive the stock on this invoice" : "Record this invoice as a sale" })
    commit(@Param("id", ParseUUIDPipe) id: string) {
      return this.scans.commit(kind, id);
    }

    @Post(":id/discard")
    @RequirePermissions(permission)
    @Audited("document_scans", "discard")
    @HttpCode(HttpStatus.NO_CONTENT)
    @ApiOperation({ summary: "Discard the scan and delete its photos" })
    discard(@Param("id", ParseUUIDPipe) id: string) {
      return this.scans.discard(kind, id);
    }
  }
  Object.defineProperty(ScansController, "name", { value: kind === "purchase" ? "PurchaseScansController" : "SaleScansController" });
  return ScansController;
}

export const PurchaseScansController = scansController("purchase", "purchase:receive");
export const SaleScansController = scansController("sale", "sale:create");
