import { Module } from "@nestjs/common";
import { OrdersModule } from "../orders/orders.module.js";
import { PricingModule } from "../pricing/pricing.module.js";
import { AccountController } from "./account/account.controller.js";
import { ContentAdminService } from "./admin/content-admin.service.js";
import { CourierDeskService } from "./admin/courier-desk.service.js";
import { WebOrderShippingSink } from "./orders/web-order-shipping.sink.js";
import { CouriersModule } from "../couriers/couriers.module.js";
import { DraftController } from "./admin/draft.controller.js";
import { DraftService } from "./admin/draft.service.js";
import { FormsAdminService } from "./admin/forms-admin.service.js";
import { LeadsAdminService } from "./admin/leads-admin.service.js";
import { SiteAdminService } from "./admin/site-admin.service.js";
import { FormsAdminController, LeadsAdminController, SiteAdminController } from "./admin/site-forms-leads.controller.js";
import { FormsController } from "./forms/forms.controller.js";
import { FormsService } from "./forms/forms.service.js";
import { ListingsAdminService } from "./admin/listings-admin.service.js";
import { OrderDeskService } from "./admin/order-desk.service.js";
import { SettingsAdminService } from "./admin/settings-admin.service.js";
import {
  ContentAdminController,
  ListingsAdminController,
  NotificationsAdminController,
  OrderDeskController,
  SettingsAdminController,
  TradeAdminController,
} from "./admin/storefront-admin.controller.js";
import { TradeAdminService } from "./admin/trade-admin.service.js";
import { AccountService } from "./account/account.service.js";
import { ShopperAuthController } from "./account/shopper-auth.controller.js";
import { ShopperAuthService } from "./account/shopper-auth.service.js";
import { CartController } from "./cart/cart.controller.js";
import { CartService } from "./cart/cart.service.js";
import { CouponsService } from "./cart/coupons.service.js";
import { StorefrontCatalogController } from "./catalog/storefront-catalog.controller.js";
import { StorefrontCatalogService } from "./catalog/storefront-catalog.service.js";
import { CheckoutController } from "./checkout/checkout.controller.js";
import { CheckoutService } from "./checkout/checkout.service.js";
import { StorefrontContentController } from "./content/storefront-content.controller.js";
import { StorefrontContentService } from "./content/storefront-content.service.js";
import { DomainCheckController } from "./context/domain-check.controller.js";
import { SessionCookies } from "./context/session-cookies.service.js";
import { PreviewTokens } from "./context/preview-tokens.service.js";
import { ShopperTokens } from "./context/shopper-tokens.service.js";
import { StorefrontGuard } from "./context/storefront.guard.js";
import { StorefrontResolver } from "./context/storefront-resolver.service.js";
import { WebOrdersController } from "./orders/web-orders.controller.js";
import { WebOrdersService } from "./orders/web-orders.service.js";
import { SalesModule } from "../sales/sales.module.js";
import { WhatsappModule } from "../whatsapp/whatsapp.module.js";
import { NotificationsAdminService } from "./admin/notifications-admin.service.js";
import { MailService } from "./notifications/mail.service.js";
import { NotificationEnqueueService } from "./notifications/notification-enqueue.service.js";
import { NotificationSweepService } from "./notifications/notification-sweep.service.js";
import { PaymentExpiryService } from "./payments/payment-expiry.service.js";
import { SslcommerzCallbackController, StorefrontPaymentsController, StripeWebhookController } from "./payments/payments.controller.js";
import { PaymentAccountsService } from "./payments/payment-accounts.service.js";
import { SecretBoxService } from "../../common/crypto/secret-box.service.js";
import { StorefrontPaymentsService } from "./payments/payments.service.js";
import { StorefrontPricing } from "./pricing/storefront-pricing.service.js";
import { QuotesAdminController } from "./admin/quotes-admin.controller.js";
import { StockAlertsAdminController } from "./admin/stock-alerts-admin.controller.js";
import { QuotesController } from "./quotes/quotes.controller.js";
import { QuotesAdminService } from "./quotes/quotes-admin.service.js";
import { QuotesService } from "./quotes/quotes.service.js";
import { RevalidationService } from "./revalidation/revalidation.service.js";
import { StockAlertSweepService } from "./stock-alerts/stock-alert-sweep.service.js";
import { StockAlertsController } from "./stock-alerts/stock-alerts.controller.js";
import { ReviewsController } from "./reviews/reviews.controller.js";
import { ReviewNotifier } from "./reviews/review-notifier.service.js";
import { ReviewsService } from "./reviews/reviews.service.js";
import { ReviewsAdminController } from "./admin/reviews-admin.controller.js";
import { ReviewsAdminService } from "./admin/reviews-admin.service.js";
import { NotificationsModule } from "../notifications/notifications.module.js";
import { StockAlertsService } from "./stock-alerts/stock-alerts.service.js";

/**
 * The online store, as a channel on the platform's own catalogue, prices,
 * stock and orders. See packages/db/src/schema/storefront.ts for what lives
 * here and what deliberately does not.
 *
 * Every controller is `/storefront/*` and carries `@StorefrontRoute()`: the
 * tenant comes from the request's host, never from a token or a body. The one
 * exception is the Stripe webhook, which is routed by its payment account.
 *
 * `/storefront-admin/*` is the staff side: ordinary authenticated routes, each
 * with its permission, scoped to the staff member's own tenant.
 */
@Module({
  imports: [PricingModule, OrdersModule, SalesModule, WhatsappModule, CouriersModule, NotificationsModule],
  controllers: [
    StorefrontCatalogController,
    StorefrontContentController,
    ShopperAuthController,
    AccountController,
    CartController,
    CheckoutController,
    WebOrdersController,
    StripeWebhookController,
    StorefrontPaymentsController,
    SslcommerzCallbackController,
    DomainCheckController,
    StockAlertsController,
    ReviewsController,
    QuotesController,
    // Staff side — ordinary JWT + permission routes under /storefront-admin.
    OrderDeskController,
    ListingsAdminController,
    ContentAdminController,
    TradeAdminController,
    SettingsAdminController,
    QuotesAdminController,
    StockAlertsAdminController,
    ReviewsAdminController,
    NotificationsAdminController,
    FormsAdminController,
    LeadsAdminController,
    SiteAdminController,
    DraftController,
    // Public: render a form, take a submission.
    FormsController,
  ],
  providers: [
    StorefrontResolver,
    ShopperTokens,
    PreviewTokens,
    SessionCookies,
    StorefrontGuard,
    StorefrontPricing,
    StorefrontCatalogService,
    StorefrontContentService,
    ShopperAuthService,
    AccountService,
    CouponsService,
    CartService,
    CheckoutService,
    WebOrdersService,
    StorefrontPaymentsService,
    PaymentAccountsService,
    SecretBoxService,
    PaymentExpiryService,
    RevalidationService,
    OrderDeskService,
    ListingsAdminService,
    ContentAdminService,
    TradeAdminService,
    SettingsAdminService,
    StockAlertsService,
    ReviewsService,
    ReviewNotifier,
    ReviewsAdminService,
    StockAlertSweepService,
    QuotesService,
    QuotesAdminService,
    // Shopper notifications: queued in the transaction that causes them, sent by the sweep.
    MailService,
    NotificationEnqueueService,
    NotificationSweepService,
    NotificationsAdminService,
    FormsService,
    FormsAdminService,
    LeadsAdminService,
    SiteAdminService,
    DraftService,
    CourierDeskService,
    WebOrderShippingSink,
  ],
  exports: [StorefrontResolver, WebOrdersService],
})
export class StorefrontModule {}
