import { Controller, Param, ParseUUIDPipe, Post, Req, Res } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { SkipThrottle } from "@nestjs/throttler";
import type { Request, Response } from "express";
import { Public } from "../../common/decorators/index.js";
import { CourierWebhookService } from "./courier-webhook.service.js";

/**
 * Where couriers report parcel status. Public: a courier holds no session.
 * The service authenticates every call (unguessable token + the courier's own
 * proof). The answer's status and headers come from the service, because one
 * courier (Pathao) checks the endpoint with a handshake that expects a
 * particular status and header back.
 */
@ApiTags("couriers")
@Controller("couriers/webhook")
export class CourierWebhookController {
  constructor(private readonly webhooks: CourierWebhookService) {}

  @Post(":token")
  @Public()
  @SkipThrottle()
  @ApiOperation({ summary: "Courier status webhook" })
  async receive(@Param("token", ParseUUIDPipe) token: string, @Req() req: Request & { rawBody?: Buffer }, @Res() res: Response) {
    const answer = await this.webhooks.handle(token, { headers: req.headers, rawBody: req.rawBody ?? Buffer.alloc(0) });
    for (const [name, value] of Object.entries(answer.headers ?? {})) res.setHeader(name, value);
    res.status(answer.status).json(answer.body);
  }
}
