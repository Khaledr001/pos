import {
  HEX_COLOR,
  NAV_HREF,
  SOCIAL_NETWORKS,
  type NavLink,
  type SiteMode,
  type StorefrontDraftSettings,
  type ThemeColors,
} from "@devsfleet/shared-types";
import { listProblems } from "../components/section-meta";

export const COLOR_FIELDS: { key: keyof ThemeColors; label: string }[] = [
  { key: "ink", label: "Text & dark panels" },
  { key: "accent", label: "Primary action" },
  { key: "highlight", label: "Highlight" },
  { key: "background", label: "Page background" },
  { key: "surface", label: "Cards & panels" },
];

export const SOCIAL_LABELS: Record<string, string> = {
  instagram: "Instagram",
  facebook: "Facebook",
  x: "X (Twitter)",
  tiktok: "TikTok",
  youtube: "YouTube",
  linkedin: "LinkedIn",
  snapchat: "Snapchat",
};

const IMAGE = /^(https?:\/\/\S+|\/(?![/\\])\S*)$/;
const HTTPS = /^https:\/\/\S+$/;

export type ProblemArea = "sections" | "theme" | "menus" | "brand";

/**
 * Everything the API would refuse in a draft, said in words and filed under the
 * editor tab that fixes it. The editor holds autosave back while any remain,
 * rather than send a save it knows will fail on every keystroke.
 */
export function draftProblems(
  doc: StorefrontDraftSettings,
  mode: SiteMode | null,
  pageTitles: Record<string, string> = {},
): { area: ProblemArea; text: string }[] {
  const out: { area: ProblemArea; text: string }[] = [];
  for (const text of listProblems(doc.homeSections, mode)) out.push({ area: "sections", text: `Home page: ${text}` });
  for (const [id, page] of Object.entries(doc.pages ?? {})) {
    for (const text of listProblems(page.sections, mode)) out.push({ area: "sections", text: `${pageTitles[id] ?? "A page"}: ${text}` });
  }

  for (const f of COLOR_FIELDS) if (!HEX_COLOR.test(doc.theme.colors[f.key])) out.push({ area: "theme", text: `${f.label} must be a hex colour like #0e6b53.` });

  const { announcement, faviconUrl, shareImageUrl, social } = doc.theme;
  if (announcement.enabled && !announcement.text.trim()) out.push({ area: "brand", text: "The announcement bar is on but has no text." });
  if (announcement.href?.trim() && !NAV_HREF.test(announcement.href.trim())) out.push({ area: "brand", text: "The announcement link must start with / or https://." });
  if (faviconUrl?.trim() && !IMAGE.test(faviconUrl.trim())) out.push({ area: "brand", text: "The favicon must be a web address or an uploaded file's path." });
  if (shareImageUrl?.trim() && !IMAGE.test(shareImageUrl.trim())) out.push({ area: "brand", text: "The share image must be a web address or an uploaded file's path." });
  for (const n of SOCIAL_NETWORKS) {
    const v = social[n]?.trim();
    if (v && !HTTPS.test(v)) out.push({ area: "brand", text: `${SOCIAL_LABELS[n] ?? n} must be an https:// address.` });
  }

  const nav = doc.navigation;
  const links: NavLink[] = [...nav.header, ...nav.legal, ...nav.footerColumns.flatMap((c) => c.links)];
  const linkTexts = new Set<string>();
  for (const l of links) {
    if (!l.label.trim()) linkTexts.add("Every menu link needs a label.");
    else if (!NAV_HREF.test(l.href)) linkTexts.add(`“${l.label}” must link to a path starting with / or an https:// address.`);
  }
  if (nav.footerColumns.some((c) => !c.title.trim())) linkTexts.add("Every footer column needs a title.");
  for (const text of linkTexts) out.push({ area: "menus", text });
  return out;
}

/**
 * The draft as the API takes it: brand fields trimmed, empty ones cleared, and
 * social networks left blank dropped (the API replaces that list wholesale).
 * The editor keeps what was typed; only the save is tidied.
 */
export function toDraftPatch(doc: StorefrontDraftSettings): StorefrontDraftSettings {
  const t = doc.theme;
  return {
    theme: {
      ...t,
      colors: Object.fromEntries(Object.entries(t.colors).map(([k, v]) => [k, v.toLowerCase()])) as unknown as ThemeColors,
      faviconUrl: t.faviconUrl?.trim() || null,
      shareImageUrl: t.shareImageUrl?.trim() || null,
      announcement: { ...t.announcement, text: t.announcement.text.trim(), href: t.announcement.href?.trim() || null },
      social: Object.fromEntries(Object.entries(t.social).filter(([, v]) => v?.trim()).map(([k, v]) => [k, v!.trim()])),
    },
    homeSections: doc.homeSections,
    navigation: { ...doc.navigation, footerNote: doc.navigation.footerNote.trim() },
    // Only the pages edited since the last publish; the rest stay as they are live.
    ...(doc.pages && Object.keys(doc.pages).length ? { pages: doc.pages } : {}),
  };
}
