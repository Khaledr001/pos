import { Eye } from "lucide-react";

/**
 * Says, on every page of a preview, that this is not what shoppers see. Hidden
 * inside the admin's editor, which has its own Publish bar.
 */
export function PreviewBar() {
  return (
    <div role="status" className="preview-bar fixed inset-x-0 bottom-0 z-[60] bg-ink text-sm text-white">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-2.5">
        <p className="inline-flex items-center gap-2">
          <Eye className="size-4" aria-hidden /> Preview of unpublished changes. Shoppers still see the published version.
        </p>
        {/* A plain link, not next/link: it has to reach the route handler that drops the cookie. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- a route handler, not a page */}
        <a href="/api/preview/exit" className="font-semibold underline underline-offset-2">
          Exit preview
        </a>
      </div>
    </div>
  );
}
