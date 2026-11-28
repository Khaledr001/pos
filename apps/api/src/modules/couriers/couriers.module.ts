import { Module } from "@nestjs/common";
import { SecretBoxService } from "../../common/crypto/secret-box.service.js";
import { CourierAccountsService } from "./courier-accounts.service.js";
import { CourierResolver } from "./courier-resolver.js";
import { CourierShipmentsService } from "./courier-shipments.service.js";
import { CourierSweepService } from "./courier-sweep.service.js";
import { CourierWebhookController } from "./courier-webhook.controller.js";
import { CourierWebhookService } from "./courier-webhook.service.js";
import { CouriersController } from "./couriers.controller.js";
import { RemittanceService } from "./remittance.service.js";

/**
 * Courier integrations (Bangladesh and UAE). See docs/COURIERS.md.
 *
 * Knows parcels, not orders: the order side uses CourierShipmentsService to
 * book, and registers a status sink to hear what couriers report.
 */
@Module({
  controllers: [CouriersController, CourierWebhookController],
  providers: [SecretBoxService, CourierResolver, CourierShipmentsService, CourierAccountsService, CourierWebhookService, CourierSweepService, RemittanceService],
  exports: [CourierShipmentsService],
})
export class CouriersModule {}
