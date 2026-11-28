import { NextResponse, type NextRequest } from "next/server";
import { PREVIEW_COOKIE } from "@/lib/api-server";
import { previewCookieOptions, safePreviewPath } from "@/lib/preview";

/** Back to the live store: drops the preview cookie and returns to the same page. */
export async function GET(request: NextRequest) {
  const path = safePreviewPath(request.nextUrl.searchParams.get("path"));
  const response = new NextResponse(null, { status: 303, headers: { location: path, "cache-control": "no-store" } });
  response.cookies.set(PREVIEW_COOKIE, "", { ...previewCookieOptions(request), maxAge: 0 });
  return response;
}
