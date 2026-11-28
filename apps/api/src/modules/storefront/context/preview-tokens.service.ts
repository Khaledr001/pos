import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { createHmac } from "node:crypto";
import type { Env } from "../../../config/env.js";

interface PreviewClaims {
  tid: string;
  sid: string;
  typ: "preview";
}

export interface PreviewPrincipal {
  tenantId: string;
  storefrontId: string;
  expiresAt: Date;
}

/** Long enough to work through a session in the editor, which renews it before it runs out. */
export const PREVIEW_TTL_SECONDS = 30 * 60;

/** The header the storefront server forwards a preview token in. Never sent by a browser. */
export const PREVIEW_HEADER = "x-storefront-preview";

/**
 * Tokens that let a storefront render its DRAFT look for one staff member.
 *
 * Signed with a key derived for this purpose alone, so a preview token is not
 * a staff token and not a shopper token: it verifies nowhere else, and neither
 * of those verifies here. It grants nothing but "render this shop's draft":
 * no data a shopper could not already see, only unpublished styling.
 *
 * The API verifies it (Rule 9); the storefront only carries it.
 */
@Injectable()
export class PreviewTokens {
  private readonly jwt: JwtService;

  constructor(config: ConfigService<Env, true>) {
    const secret = createHmac("sha256", config.get("JWT_ACCESS_SECRET", { infer: true }))
      .update("devsfleet:storefront:preview")
      .digest("hex");
    this.jwt = new JwtService({ secret });
  }

  async issue(tenantId: string, storefrontId: string): Promise<{ token: string; expiresAt: Date }> {
    const claims: PreviewClaims = { tid: tenantId, sid: storefrontId, typ: "preview" };
    const token = await this.jwt.signAsync(claims, { expiresIn: PREVIEW_TTL_SECONDS });
    return { token, expiresAt: new Date(Date.now() + PREVIEW_TTL_SECONDS * 1000) };
  }

  /** null for anything that is not a live preview token: expired, forged, or another kind of token. */
  async verify(token: string): Promise<PreviewPrincipal | null> {
    try {
      const claims = await this.jwt.verifyAsync<PreviewClaims & { exp: number }>(token);
      if (claims.typ !== "preview" || !claims.tid || !claims.sid) return null;
      return { tenantId: claims.tid, storefrontId: claims.sid, expiresAt: new Date(claims.exp * 1000) };
    } catch {
      return null;
    }
  }
}
