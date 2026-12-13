import { Module } from "@nestjs/common";
import { PurchasesModule } from "../purchases/purchases.module.js";
import { ReorderController } from "./reorder.controller.js";
import { ReorderService } from "./reorder.service.js";

@Module({
  imports: [PurchasesModule],
  controllers: [ReorderController],
  providers: [ReorderService],
  // The assistant reads suggestions through it, sharing the one replay guard.
  exports: [ReorderService],
})
export class ReorderModule {}
