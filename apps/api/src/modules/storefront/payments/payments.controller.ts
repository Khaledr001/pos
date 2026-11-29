import { Body, Controller, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Req, Res } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { SkipThrottle, Throttle } from "@nestjs/throttler";
import type { Request, Response } from "express";
import { z } from "zod";
import { Public } from "../../../common/decorators/index.js";
import { zodPipe } from "../../../common/pipes/zod-validation.pipe.js";
import { StorefrontRoute } from "../context/storefront.guard.js";
import { StorefrontPaymentsService } from "./payments.service.js";

const DevCompleteSchema = z.object({ outcome: z.enum(["success", "fail"]) });
const DevBkashSchema = z.object({ decision: z.enum(["approve", "cancel", "insufficient"]) });
const DevSslcommerzSchema = z.object({ decision: z.enum(["pay", "pay_risky", "fail", "cancel"]) });
/** "dev" for the simulator, else a payment account id. */
const accountParam = z.union([z.literal("dev"), z.string().uuid()]);
const resultParam = z.enum(["success", "fail", "cancel"]);

/** SSLCommerz's form fields, as strings; anything it adds that we don't read is ignored. */
function formFields(body: unknown): Record<string, string> {
  const fields: Record<string, string> = {};
  if (body && typeof body === "object") {
    for (const [key, value] of Object.entries(body as Record<string, unknown>)) {
      if (typeof value === "string" && key.length <= 64) fields[key] = value.slice(0, 500);
    }
  }
  return fields;
}
const ReturnSchema = z.object({
  paymentId: z.string().trim().min(1).max(255),
  status: z.string().trim().max(20).default("success"),
});
const RetrySchema = z.object({ order: z.string().trim().min(1).max(100) });

/**
 * Stripe's callback. Not a storefront route: Stripe calls the API host
 * directly, with no shop hostname — the account id in the path is how it is
 * routed, and the signature (checked against that account's own secret) is
 * how it is authenticated.
 */
@ApiTags("storefront")
@Public()
@Controller("storefront/payments/stripe")
export class StripeWebhookController {
  constructor(private readonly payments: StorefrontPaymentsService) {}

  @Post("webhook/:accountId")
  @HttpCode(HttpStatus.OK)
  @SkipThrottle()
  async webhook(@Param("accountId", ParseUUIDPipe) accountId: string, @Req() req: Request & { rawBody?: Buffer }) {
    await this.payments.stripeWebhook(accountId, req.rawBody, req.header("stripe-signature"));
    return { received: true };
  }
}

/**
 * SSLCommerz's way back: the shopper's browser posts a form here after paying
 * (or failing, or cancelling), and SSLCommerz's server posts the IPN. Not a
 * storefront route — neither carries a shop hostname — so the account id in
 * the path routes it, and the Validation API, not the form, decides.
 */
@ApiTags("storefront")
@Public()
@Controller("storefront/payments/sslcommerz")
export class SslcommerzCallbackController {
  constructor(private readonly payments: StorefrontPaymentsService) {}

  @Post(":accountId/return/:result")
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async return(@Param("accountId") accountId: string, @Param("result") result: string, @Body() body: unknown, @Res() res: Response) {
    const url = await this.payments.sslcommerzReturn(accountParam.parse(accountId), resultParam.parse(result), formFields(body));
    // 303: the browser follows with a GET, so a refresh never re-posts the form.
    res.redirect(303, url);
  }

  @Post(":accountId/ipn")
  @HttpCode(HttpStatus.OK)
  @SkipThrottle()
  async ipn(@Param("accountId") accountId: string, @Body() body: unknown) {
    await this.payments.sslcommerzIpn(accountParam.parse(accountId), formFields(body));
    return { received: true };
  }
}

@ApiTags("storefront")
@StorefrontRoute()
@Controller("storefront/payments")
export class StorefrontPaymentsController {
  constructor(private readonly payments: StorefrontPaymentsService) {}

  /**
   * The shopper is back from bKash. The storefront page posts what bKash put
   * in the URL; nothing is believed until bKash itself confirms it.
   */
  @Post("return/:order")
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  completeReturn(@Param("order") order: string, @Body(zodPipe(ReturnSchema)) dto: z.infer<typeof ReturnSchema>) {
    return this.payments.completeReturn(order, dto.paymentId, dto.status);
  }

  /** "Try again" after a cancelled or failed bKash payment, while the order still holds its stock. */
  @Post("retry")
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  retry(@Body(zodPipe(RetrySchema)) dto: z.infer<typeof RetrySchema>) {
    return this.payments.retry(dto.order);
  }

  /** The bKash simulator's test page. 404 unless STOREFRONT_DEV_PAYMENTS is on. */
  @Post("dev-bkash/:ref/decide")
  @HttpCode(HttpStatus.OK)
  devBkashDecide(@Param("ref") ref: string, @Body(zodPipe(DevBkashSchema)) dto: z.infer<typeof DevBkashSchema>) {
    return this.payments.devBkashDecide(ref, dto.decision);
  }

  /** The SSLCommerz simulator's test page. 404 unless STOREFRONT_DEV_PAYMENTS is on. */
  @Post("dev-sslcommerz/:ref/decide")
  @HttpCode(HttpStatus.OK)
  devSslcommerzDecide(@Param("ref") ref: string, @Body(zodPipe(DevSslcommerzSchema)) dto: z.infer<typeof DevSslcommerzSchema>) {
    return this.payments.devSslcommerzDecide(ref, dto.decision);
  }

  /** The dev gateway's test page. 404 unless STOREFRONT_DEV_PAYMENTS is on. */
  @Post("dev/:ref/complete")
  @HttpCode(HttpStatus.OK)
  complete(@Param("ref") ref: string, @Body(zodPipe(DevCompleteSchema)) dto: z.infer<typeof DevCompleteSchema>) {
    return this.payments.devComplete(ref, dto.outcome);
  }
}
