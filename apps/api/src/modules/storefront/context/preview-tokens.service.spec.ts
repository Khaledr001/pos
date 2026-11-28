import { JwtService } from "@nestjs/jwt";
import { describe, expect, it } from "vitest";
import { PreviewTokens } from "./preview-tokens.service.js";
import { ShopperTokens } from "./shopper-tokens.service.js";

const config = (values: Record<string, unknown>) => ({ get: (key: string) => values[key] }) as never;
const env = { JWT_ACCESS_SECRET: "a".repeat(64), STOREFRONT_ACCESS_TTL: "15m", STOREFRONT_REFRESH_DAYS: 30 };

describe("PreviewTokens", () => {
  const previews = new PreviewTokens(config(env));

  it("verifies a token it issued, naming the tenant and storefront", async () => {
    const { token } = await previews.issue("tenant-1", "sf-1");
    await expect(previews.verify(token)).resolves.toMatchObject({ tenantId: "tenant-1", storefrontId: "sf-1" });
  });

  it("refuses a staff access token signed with the platform key", async () => {
    const staff = await new JwtService({ secret: env.JWT_ACCESS_SECRET }).signAsync({ tid: "tenant-1", sid: "sf-1", typ: "preview" });
    await expect(previews.verify(staff)).resolves.toBeNull();
  });

  it("is not accepted as a shopper token", async () => {
    const { token } = await previews.issue("tenant-1", "sf-1");
    await expect(new ShopperTokens(config(env)).verifyAccess(token)).resolves.toBeNull();
  });

  it("refuses an expired token", async () => {
    const jwt = (previews as unknown as { jwt: JwtService }).jwt;
    const expired = await jwt.signAsync({ tid: "tenant-1", sid: "sf-1", typ: "preview" }, { expiresIn: -10 });
    await expect(previews.verify(expired)).resolves.toBeNull();
  });

  it("refuses anything that is not a preview token, even signed with its key", async () => {
    const jwt = (previews as unknown as { jwt: JwtService }).jwt;
    const other = await jwt.signAsync({ tid: "tenant-1", sid: "sf-1", typ: "shopper" });
    await expect(previews.verify(other)).resolves.toBeNull();
    await expect(previews.verify("not-a-token")).resolves.toBeNull();
  });
});
