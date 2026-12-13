import { Module } from "@nestjs/common";
import { AiModule } from "../ai/ai.module.js";
import { CustomersModule } from "../customers/customers.module.js";
import { DayCloseModule } from "../day-close/day-close.module.js";
import { InventoryModule } from "../inventory/inventory.module.js";
import { ProductsModule } from "../products/products.module.js";
import { ReorderModule } from "../reorder/reorder.module.js";
import { ReportsModule } from "../reports/reports.module.js";
import { SalesModule } from "../sales/sales.module.js";
import { AssistantController } from "./assistant.controller.js";
import { AssistantService } from "./assistant.service.js";
import { RunEvents } from "./run-events.js";
import { AssistantRunner } from "./runner.js";
import { AssistantToolsService } from "./tools/registry.js";

/**
 * The back-office assistant (D24). Reads through the same services the admin
 * screens use, so it imports their modules rather than querying tables.
 */
@Module({
  imports: [AiModule, ProductsModule, InventoryModule, ReorderModule, ReportsModule, SalesModule, CustomersModule, DayCloseModule],
  controllers: [AssistantController],
  providers: [AssistantService, AssistantRunner, RunEvents, AssistantToolsService],
})
export class AssistantModule {}
