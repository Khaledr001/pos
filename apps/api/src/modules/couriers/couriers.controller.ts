import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { Audited, RequirePermissions } from "../../common/decorators/index.js";
import { zodPipe } from "../../common/pipes/zod-validation.pipe.js";
import { CourierAccountsService } from "./courier-accounts.service.js";
import {
  CreateCourierAccountSchema,
  MarkRemittedSchema,
  RemittanceQuerySchema,
  UpdateCourierAccountSchema,
  type CreateCourierAccountDto,
  type MarkRemittedDto,
  type RemittanceQueryDto,
  type UpdateCourierAccountDto,
} from "./dto.js";
import { RemittanceService } from "./remittance.service.js";

/**
 * Courier accounts are business settings (they will serve POS orders too, not
 * only the online store), so connecting one needs `settings:write`. Booking a
 * parcel is an order action and lives on the order desk.
 */
@ApiTags("couriers")
@Controller("couriers")
export class CouriersController {
  constructor(
    private readonly accounts: CourierAccountsService,
    private readonly remittance: RemittanceService,
  ) {}

  @Get("catalog")
  @RequirePermissions("settings:read")
  catalog() {
    return this.accounts.catalog();
  }

  @Get("accounts")
  @RequirePermissions("order:read")
  list() {
    return this.accounts.list();
  }

  @Post("accounts")
  @RequirePermissions("settings:write")
  @Audited("courier_accounts", "create")
  create(@Body(zodPipe(CreateCourierAccountSchema)) dto: CreateCourierAccountDto) {
    return this.accounts.create(dto);
  }

  @Patch("accounts/:id")
  @RequirePermissions("settings:write")
  @Audited("courier_accounts", "update")
  update(@Param("id", ParseUUIDPipe) id: string, @Body(zodPipe(UpdateCourierAccountSchema)) dto: UpdateCourierAccountDto) {
    return this.accounts.update(id, dto);
  }

  @Delete("accounts/:id")
  @RequirePermissions("settings:write")
  @Audited("courier_accounts", "delete")
  remove(@Param("id", ParseUUIDPipe) id: string) {
    return this.accounts.remove(id);
  }

  @Post("accounts/:id/test")
  @RequirePermissions("settings:write")
  test(@Param("id", ParseUUIDPipe) id: string) {
    return this.accounts.test(id);
  }

  @Post("accounts/:id/webhook-secret")
  @RequirePermissions("settings:write")
  @Audited("courier_accounts", "webhook_secret")
  regenerateWebhookSecret(@Param("id", ParseUUIDPipe) id: string) {
    return this.accounts.regenerateWebhookSecret(id);
  }

  @Get("remittance")
  @RequirePermissions("order:read")
  remittanceList(@Query(zodPipe(RemittanceQuerySchema)) query: RemittanceQueryDto) {
    return this.remittance.list(query);
  }

  @Post("remittance/mark")
  @RequirePermissions("order:write", "payment:write")
  @Audited("web_shipments", "remitted")
  markRemitted(@Body(zodPipe(MarkRemittedSchema)) dto: MarkRemittedDto) {
    return this.remittance.markRemitted(dto);
  }
}
