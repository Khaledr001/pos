import { NextResponse, type NextRequest } from "next/server";
import { API_STOREFRONT_BASE, PREVIEW_COOKIE, PREVIEW_HEADER, PROXY_HEADERS, storefrontHost } from "@/lib/api-server";
import { safePreviewPath, previewCookieOptions } from "@/lib/preview";

/**
 * Opens the store's draft for one browser. The admin panel links here with a
 * short-lived token minted for this store.
 *
 * The token is checked by the API, not here: this route only asks whether the
 * API accepts it for this host, and stores it in an httpOnly cookie if so.
 * Every later render forwards the cookie's token, and the API checks it again
 * each time, so a cookie that outlives its token simply shows the live store.
 */
export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("token") ?? "";
  const path = safePreviewPath(request.nextUrl.searchParams.get("path"));
  if (!token || token.length > 2048) return refused();

  let expiresAt: string | null = null;
  try {
    const res = await fetch(`${API_STOREFRONT_BASE}/content/preview`, {
      headers: { "x-storefront-host": await storefrontHost(), [PREVIEW_HEADER]: token, ...PROXY_HEADERS },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    const body = (await res.json().catch(() => null)) as { data?: { preview?: boolean; expiresAt?: string | null } } | null;
    if (res.ok && body?.data?.preview && body.data.expiresAt) expiresAt = body.data.expiresAt;
  } catch {
    // API unreachable: no preview, and say so rather than show the live store as if it were the draft.
  }
  if (!expiresAt) return refused();

  const secondsLeft = Math.max(0, Math.floor((Date.parse(expiresAt) - Date.now()) / 1000));
  // A relative Location: behind a proxy, request.url carries the internal host.
  const response = new NextResponse(null, { status: 303, headers: { location: path, "cache-control": "no-store" } });
  response.cookies.set(PREVIEW_COOKIE, token, { ...previewCookieOptions(request), maxAge: secondsLeft });
  return response;
}

function refused() {
  return new NextResponse(
    "This preview link has expired or is not valid for this shop. Open the preview again from the admin panel.",
    { status: 401, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } },
  );
}
