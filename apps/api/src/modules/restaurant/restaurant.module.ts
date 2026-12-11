import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { InventoryModule } from "../inventory/inventory.module.js";
import { PricingModule } from "../pricing/pricing.module.js";
import { FloorService } from "./floor.service.js";
import { KitchenService } from "./kitchen.service.js";
import { MenuService } from "./menu.service.js";
import { RestaurantController } from "./restaurant.controller.js";
import { RecipesService } from "./recipes.service.js";
import { RestaurantReportsController } from "./restaurant-reports.controller.js";
import { RestaurantReportsService } from "./restaurant-reports.service.js";
import { RestaurantSettingsService } from "./restaurant-settings.service.js";
import { TabsService } from "./tabs.service.js";

/**
 * The restaurant module: switched on per tenant, invisible otherwise.
 *
 * Its part in selling lives in ./restaurant-sale.ts and ./pricing.ts, plain
 * functions the sale service calls, so a sale has one implementation whether
 * it came from a hardware shop or a dining room.
 */
@Module({
  // AuthModule: OverrideGrantsService, for the manager's approval on a void or a comp.
  // InventoryModule: ingredients leave stock through StockService, like everything else.
  // PricingModule: an ingredient's list purchase price, where it has no average cost yet.
  imports: [AuthModule, InventoryModule, PricingModule],
  controllers: [RestaurantController, RestaurantReportsController],
  providers: [RestaurantSettingsService, MenuService, KitchenService, FloorService, TabsService, RecipesService, RestaurantReportsService],
  // Sync applies the bills tills push through it.
  exports: [TabsService],
})
export class RestaurantModule {}
