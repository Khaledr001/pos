import { Module } from "@nestjs/common";
import { AiModule } from "../ai/ai.module.js";
import { ProductsModule } from "../products/products.module.js";
import { PurchasesModule } from "../purchases/purchases.module.js";
import { SalesModule } from "../sales/sales.module.js";
import { SuppliersModule } from "../suppliers/suppliers.module.js";
import { StorageModule } from "../storage/storage.module.js";
import { PurchaseScansController, SaleScansController } from "./scans.controller.js";
import { ScansService } from "./scans.service.js";
import { VisionReader } from "./vision-reader.js";

/**
 * Scan invoice (D25): a photo of a paper invoice becomes a goods receipt or
 * a sale, through PurchasesService and SalesService. The model only reads.
 */
@Module({
  imports: [AiModule, StorageModule, ProductsModule, PurchasesModule, SalesModule, SuppliersModule],
  controllers: [PurchaseScansController, SaleScansController],
  providers: [ScansService, VisionReader],
})
export class ScansModule {}
