"use client";

import React from "react";
import { SOCIAL_NETWORKS, type StorefrontTheme } from "@devsfleet/shared-types";
import { Input } from "@/components/ui/input";
import { Field } from "../shared";
import { SOCIAL_LABELS } from "./checks";

/**
 * What belongs to the shop whichever theme draws it: the announcement bar, the
 * browser and sharing images, and social links. Switching theme keeps all of it.
 * The logo and business name come from business settings, shared with receipts.
 */
export function BrandPanel({ theme, onChange }: { theme: StorefrontTheme; onChange: (patch: Partial<StorefrontTheme>) => void }) {
  const a = theme.announcement;
  return (
    <div className="space-y-6 text-xs">
      <section className="space-y-3" aria-labelledby="announcement-heading">
        <h3 id="announcement-heading" className="font-semibold">Announcement bar</h3>
        <label className="flex min-h-9 items-center gap-2">
          <input type="checkbox" className="h-4 w-4" checked={a.enabled} onChange={(e) => onChange({ announcement: { ...a, enabled: e.target.checked } })} /> Show a bar above the header
        </label>
        <Field label="Message" hint={`${a.text.length}/160`}>
          <Input maxLength={160} placeholder="Free delivery over 300" value={a.text} onChange={(e) => onChange({ announcement: { ...a, text: e.target.value } })} />
        </Field>
        <Field label="Link (optional)" hint="A page on your shop, like /pages/delivery, or an https:// address.">
          <Input value={a.href ?? ""} onChange={(e) => onChange({ announcement: { ...a, href: e.target.value } })} />
        </Field>
      </section>

      <section className="space-y-3" aria-labelledby="images-heading">
        <h3 id="images-heading" className="font-semibold">Images</h3>
        <Field label="Favicon" hint="Square PNG or SVG, shown in the browser tab.">
          <Input inputMode="url" placeholder="https://…" value={theme.faviconUrl ?? ""} onChange={(e) => onChange({ faviconUrl: e.target.value })} />
        </Field>
        <Field label="Share image" hint="1200×630, shown when a link to your shop is shared.">
          <Input inputMode="url" placeholder="https://…" value={theme.shareImageUrl ?? ""} onChange={(e) => onChange({ shareImageUrl: e.target.value })} />
        </Field>
        <p className="text-muted-foreground">Your logo and business name are set in business settings, and used on receipts too.</p>
      </section>

      <section className="space-y-3" aria-labelledby="social-heading">
        <h3 id="social-heading" className="font-semibold">Social links</h3>
        {SOCIAL_NETWORKS.map((n) => (
          <Field key={n} label={SOCIAL_LABELS[n] ?? n}>
            <Input inputMode="url" placeholder="https://…" value={theme.social[n] ?? ""} onChange={(e) => onChange({ social: { ...theme.social, [n]: e.target.value } })} />
          </Field>
        ))}
      </section>
    </div>
  );
}
