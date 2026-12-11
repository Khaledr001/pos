import { Controller, Get, Query } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { RequirePermissions } from "../../common/decorators/index.js";
import { zodPipe } from "../../common/pipes/zod-validation.pipe.js";
import { RestaurantReportSchema, VoidsReportSchema, type RestaurantReportDto, type VoidsReportDto } from "./reports-dto.js";
import { RestaurantReportsService } from "./restaurant-reports.service.js";

@ApiTags("restaurant")
@Controller("restaurant/reports")
export class RestaurantReportsController {
  constructor(private readonly reports: RestaurantReportsService) {}

  @Get("sales")
  @RequirePermissions("report:read")
  @ApiOperation({ summary: "Restaurant sales by order type, hour and waiter, with service charge and tips" })
  sales(@Query(zodPipe(RestaurantReportSchema)) query: RestaurantReportDto) {
    return this.reports.sales(query);
  }

  @Get("voids")
  @RequirePermissions("report:read")
  @ApiOperation({ summary: "Voided items, comps and voided sales: who, why, approved by" })
  voids(@Query(zodPipe(VoidsReportSchema)) query: VoidsReportDto) {
    return this.reports.voids(query);
  }

  @Get("tables")
  @RequirePermissions("report:read")
  @ApiOperation({ summary: "Table turnover: seatings, time seated, spend per seating and per cover" })
  tables(@Query(zodPipe(RestaurantReportSchema)) query: RestaurantReportDto) {
    return this.reports.tables(query);
  }

  /** `report:financial`, because it shows what the food cost. */
  @Get("food-cost")
  @RequirePermissions("report:financial")
  @ApiOperation({ summary: "Theoretical food cost from recipes, and kitchen waste" })
  foodCost(@Query(zodPipe(RestaurantReportSchema)) query: RestaurantReportDto) {
    return this.reports.foodCost(query);
  }
}
