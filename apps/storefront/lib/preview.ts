import type { NextRequest } from "next/server";

/**
 * A path on this shop, or "/". Never another origin: "//evil.example" and
 * "/\evil.example" are both read by browsers as a different host.
 */
export function safePreviewPath(raw: string | null | undefined): string {
  if (!raw || raw.length > 300) return "/";
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\") || /\s/.test(raw)) return "/";
  return raw;
}

/**
 * The preview cookie is read inside the admin panel's editor, which frames the
 * shop. On the platform's own subdomains (shop.devsfleet.com framed by
 * pos.devsfleet.com) that is same-site and Lax would do; a tenant's own domain
 * framed by the admin is cross-site, and a cookie is only sent there as
 * `SameSite=None; Secure`. Plain http (local development) cannot be Secure,
 * and localhost:3000 framing localhost:3002 is same-site anyway.
 */
export function previewCookieOptions(request: NextRequest) {
  const proto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ?? request.nextUrl.protocol.replace(":", "");
  const secure = proto === "https";
  return { httpOnly: true, path: "/", secure, sameSite: secure ? ("none" as const) : ("lax" as const) };
}

/** Where the editor runs. Only this origin may frame the shop in preview, and only it may drive the preview. */
export function adminOrigin(): string {
  return (process.env.ADMIN_ORIGIN ?? "http://localhost:3000").replace(/\/+$/, "");
}
