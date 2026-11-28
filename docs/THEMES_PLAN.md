# Plan — Shopify-style themes for the online store

Status: **P1–P5 built** on `feat/storefront-themes` (D22; how it works:
[STOREFRONT.md](STOREFRONT.md#themes-drafts-and-preview)). Souq is deferred
until the storefront has i18n / RTL. Where the build differs from this plan:

- `themeCss` stayed in the storefront: the editor sends theme *data* and the
  shop builds the CSS itself, so nothing the editor sends reaches a
  stylesheet unvalidated. Nothing needed it in shared-utils.
- The draft lives in its own table (`storefront_drafts`), not a column on
  `storefronts`, so autosaves never trigger cache revalidation of the live shop.
- No `themeEditor` plan flag: the editor is a UI over the same draft API as
  the forms, so gating it would be a client-side check pretending to be a
  control (Rule 9). Only publishing a premium theme is gated.
- Today every plan with an online store (Trial, Pro, Enterprise) includes
  premium themes; Starter has no store. The gate is ready for a cheaper store tier.
- Gallery cards use drawn miniatures, not screenshots; "Try on my shop" opens
  the real thing in the editor.
- Decisions on section 5's questions: Atelier first; no RTL at launch; no
  custom CSS; draft covers home page + theme + menus; after a downgrade the
  live premium theme stays and its content still publishes, but it cannot be
  restyled; premium themes come with the plan, not as add-ons.
- After building it, the five screens that edited the look (Themes, Visual
  editor, Appearance, Home page, Navigation) were merged into one Design screen
  plus the editor, which gained Menus and Brand tabs and a phone layout. The
  website tabs went from 11 to 6.

Goal: a tenant can pick a theme that changes the store's whole look and layout, not
only its colours. They can try it on their own products, adjust it in a visual
editor with a live preview, and publish when they are ready, without breaking the
live shop while they work.

---

## 1. Where we are today

The groundwork is already Shopify-shaped. A store's look is **data**
(`storefronts.settings`), not code ([STOREFRONT.md](STOREFRONT.md#appearance-sections-navigation-region-headless)).

| Exists                                                                | Where                                                                            |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| 5 colour presets, 5 colour tokens, 4 font pairs, 3 radii              | `packages/shared-types/src/storefront-appearance.ts`                           |
| Layout variants: header ×4, product card ×3, footer ×3, boxed/wide | same; applied via `data-*` on `<html>` in `apps/storefront/app/layout.tsx` |
| Tokens → CSS variables, injection-safe                               | `apps/storefront/lib/theme.ts` (`themeCss`)                                  |
| 23 section types with per-section style, home page and custom page    | `components/store/sections/*`, `page-sections.tsx`                           |
| Site templates (shop, catalogue, corporate, landing)                  | `packages/shared-types/src/site-templates.ts`                                  |
| Headless mode for fully bespoke front ends                            | [HEADLESS.md](HEADLESS.md)                                                        |
| Admin appearance form with a **mock** preview                   | `apps/admin/src/app/online-store/appearance/`                                  |

What makes it **not yet** feel like Shopify:

1. **Every store has the same layout.** Presets only recolour one design, so a
   lighting showroom and a cement supplier look like siblings.
2. **Every save goes live at once.** There is no draft, so a tenant
   experiments on their real shop in front of customers.
3. **No real preview.** The admin preview is a sketch, not the actual shop with
   the tenant's own products.
4. **No visual editor.** Sections are edited in forms on one page and checked on
   another.
5. **No rollback.** A bad change can't be undone with one click.

---

## 2. The model

Three separate layers, as Shopify has them:

| Layer             | What it is                                                                                                 | Who changes it                                        | Stored as                                                         |
| ----------------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------- |
| **Theme**   | A complete design: header, footer, product card, product page, listing page, and how each section is drawn | **We** ship it, as code in the storefront build | `theme.id`, a closed enum                                       |
| **Style**   | Colours, fonts, radius, and the theme's own options                                                        | The tenant, in the editor                             | `theme.colors`, `theme.font`, …, `theme.options[themeId]`  |
| **Content** | Sections, pages, navigation, products                                                                      | The tenant                                            | `homeSections`, `storefront_pages`, `navigation`; unchanged |

Content belongs to no theme. Switching themes **never** loses sections, pages or
menus. Each theme draws the same data in its own way.

### The boundary: tenants never upload code

Every tenant's shop runs on **one shared Next.js deployment**. Tenant-supplied
templates (Shopify's Liquid, or uploaded React) would run alongside every other
tenant's shop and their shoppers' sessions. So:

- Themes are code **we** write and ship. A closed set, reviewed and tested.
- Tenants change **settings**, and every setting is validated by a Zod schema
  (hex colours, closed enums, https-only links, no HTML), as today.
- A design that settings can't express is a **headless** build (Enterprise /
  agency work), as with the lighting showcase site.

To be recorded as **D22** in [DECISIONS.md](DECISIONS.md).

Bonus: because themes are our code, a fix reaches every shop on the next deploy.
There is no theme versioning and no "your theme is out of date".

---

## 3. Phases

```
P1 Theme registry ──┐
                    ├──► P3 Visual editor ──► P5 Gallery + plan gating
P2 Draft / publish ─┘           │
                                ▼
                     P4 New themes (one at a time, from P1 onward)
```

P1 and P2 are independent and can run in parallel. A first new theme (P4) can
ship right after P1 through the existing appearance page, if a client needs
something to see early.

---

### P1 — Theme registry (no visual change)

Restructure the storefront so a theme can replace parts of the page.

**Data**

- `THEME_IDS = ["foundry", …]` in `storefront-appearance.ts`. `foundry` is
  **today's design**, given a name.
- `StorefrontTheme.id: ThemeId`. Stores saved without it resolve to `foundry`
  through the existing default-filling resolver. No migration needed.
- `StorefrontTheme.options: Partial<Record<ThemeId, ThemeOptions>>`: settings
  specific to one theme (e.g. "transparent header over hero"), kept per theme so
  switching back restores them.
- Each theme declares its colour presets ("styles"). Today's 5 presets become
  `foundry`'s styles.

**Storefront**

```
apps/storefront/themes/
  types.ts        ThemeComponents: Header, Footer, ProductCard, ProductPage,
                  ListingPage, sections: Partial<Record<SectionType, Component>>
  base/           today's components, moved, not rewritten
  foundry/        = base
  registry.ts     getTheme(id) → base merged with the theme's overrides
```

- A theme overrides **slots** it cares about; everything else falls back to base.
  A new section type works in every theme on day one.
- **Not themeable:** the buy box logic, variant picker, cart, checkout, account,
  money formatting. A theme can rearrange the page around them and restyle them
  through tokens, but it never forks the money path. (Shopify keeps checkout
  apart from themes for the same reason.)
- Themes are server components by default, so an unused theme adds no
  JavaScript to a shopper's download.

**API**

- `appearance.dto.ts` validates `id` against `THEME_IDS` and `options[id]`
  against **that theme's** Zod schema (strict: an unknown key is an error).

**Done when:** every page renders exactly as before, and a spec pins that a
settings row with no `id` resolves to `foundry`.

Size: **M**

---

### P2 — Draft, publish, versions, preview

**Database** (`packages/db/src/schema/storefront.ts`)

- `storefronts.draft_settings jsonb null`. Null means no unpublished changes.
- `storefront_settings_versions`: `...tenantScope`, `storefrontId`,
  `settings jsonb`, `publishedBy`, `createdAt`. One row per publish; keep the
  last 30. Restoring copies a version **into the draft**, so a restore is itself
  previewed and published, never applied blind.

**What the draft covers:** `theme`, `homeSections`, `navigation`. Not site mode,
region, payments, domains or notifications. Those are operational switches and
stay immediate, as today.

**API** (`storefront/admin/`)

| Route                                                                | Does                                                                                  |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `GET /storefront-admin/draft`                                      | draft merged over live, plus `hasChanges`                                           |
| `PATCH /storefront-admin/draft`                                    | same merge rules and validation as today's `PATCH settings`                         |
| `POST /storefront-admin/draft/publish`                             | draft → live, writes a version, revalidates, clears draft; **one transaction** |
| `DELETE /storefront-admin/draft`                                   | discard                                                                               |
| `GET /storefront-admin/versions`, `POST …/versions/:id/restore` | history, restore into draft                                                           |
| `POST /storefront-admin/preview-token`                             | short-lived signed token                                                              |

Reads use `@RequirePermissions("storefront:read")` and writes use
`storefront:write`, the same permissions as the existing settings routes.

**Preview token**

- Signed with its **own** key, separate from staff and shopper tokens, so it
  verifies nowhere else. Claims: `tenantId`, `storefrontId`, `purpose: "preview"`, optional `themeOverride`. 30 min.
- The **API** verifies it (Rule 9). The storefront only forwards it.
- Storefront: `/api/preview?token=…` sets Next's `draftMode` and a preview
  cookie. Data fetches then send `x-storefront-preview`, the API answers with
  the draft, the fetch is `no-store`, and the page gets `noindex` plus a
  "Preview — not live" bar.
- Preview only changes how the shop **looks**. Cart and checkout behave as live
  (prices and stock are never in the draft).

**Framing**

- In preview, the storefront sends `Content-Security-Policy: frame-ancestors <admin origin>` so the editor can embed it. Otherwise `frame-ancestors 'none'`,
  which also closes a clickjacking gap the shop has today.

**Admin:** the existing appearance, home and navigation pages switch to editing
the draft and gain a **Publish / Discard** bar. That alone fixes "saving goes live
at once", before the editor exists.

**Done when:** a tenant edits, previews on the real shop, a normal visitor
still sees the live version, publish swaps them, and restore brings back the
previous version.

Size: **M**

---

### P3 — Visual editor

A full-screen page at `apps/admin/src/app/online-store/editor/`.

```
┌──────────────┬──────────────────────────────────────┬─────────────┐
│ Sections     │                                      │ Settings    │
│  ≡ Header    │   <iframe: the real shop in preview> │ for the     │
│  ≡ Hero    ◉ │                                      │ selected    │
│  ≡ Products  │                                      │ section     │
│  + Add       │                                      │             │
│  ≡ Footer    │                                      │             │
│ Theme style  │       [Desktop] [Tablet] [Mobile]    │             │
├──────────────┴──────────────────────────────────────┴─────────────┤
│ Page: Home ▾     Undo  Redo      Draft saved      Discard  Publish │
└────────────────────────────────────────────────────────────────────┘
```

- **Left:** section list with drag reorder, add, hide and delete; a header,
  footer and theme-style group; a page switcher (home, custom pages, product,
  category).
- **Right:** the selected section's form, **reusing**
  `online-store/components/section-forms.tsx`.
- **Centre:** the real storefront in an iframe, in preview mode, with a
  device-width toggle.

**Editor ↔ shop messages** (`postMessage`, typed in
`shared-types/storefront-editor.ts`, origin checked on **both** sides):

| Direction     | Message                                                                                                                             |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| admin → shop | `tokens` (CSS variables, so colour, font and radius changes appear instantly with no reload), `select {sectionId}`, `refresh` |
| shop → admin | `ready`, `section-click {sectionId}`, `navigated {path}`                                                                      |

In preview, `PageSections` wraps each section with `data-section-id` and a hover
outline, so clicking a section in the shop selects it in the editor.

- `themeCss` moves from `apps/storefront/lib/theme.ts` to `shared-utils`, so the
  editor builds exactly the CSS the shop does.
- **Autosave** to the draft (debounced ~800 ms), then the iframe calls
  `router.refresh()`.
- **Undo / redo:** a local history of draft states.
- **Contrast warning** when accent on surface, or ink on background, falls
  below WCAG AA (4.5:1).
- Desktop only. Below ~1024 px it shows "open on a computer" and links to the
  existing forms.

Size: **L**

---

### P4 — The themes

Each theme is its own PR: slot overrides, an options schema, 2–4 styles,
screenshots and tests. Proposed set, aimed at our actual market:

| Theme             | Look                                                                                             | Best for                                                                                                     |
| ----------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| **Foundry** | Today's design: dense, condensed type, trade-counter feel                                        | Hardware, tools, building supply                                                                             |
| **Atelier** | Serif headings, large imagery, header over a full-bleed hero, minimal cards, generous whitespace | Lighting, tiles, sanitaryware **showrooms**                                                            |
| **Bazaar**  | Mega-menu, department sidebar, dense grid, deals strip, quick-add from the listing               | Big catalogues (5,000+ SKUs), electrical wholesale                                                           |
| **Studio**  | Minimal and modern, one product per row on mobile, sticky add-to-cart                            | Small brands, paint, gifts                                                                                   |
| **Souq**    | Arabic-first, RTL                                                                                | Arabic-speaking shoppers. **Blocked**: the storefront has no RTL or Arabic support yet (see questions) |

Each theme provides at minimum: Header, Footer, ProductCard, ProductPage layout,
ListingPage layout, and its own Hero. Other sections fall back to base until
restyled.

Size: **M each**

---

### P5 — Theme gallery and plan gating

- `online-store/themes`: cards with screenshots, "best for", and a plan badge.
  **Try on my store** switches the theme **in the draft** and opens the editor;
  Discard undoes it. The live shop is never touched.
- `ThemeMeta.tier: "standard" | "premium"`. New plan feature
  `features.premiumThemes`; `features.themeEditor` for the visual editor.
- **Enforced in the API on publish** (Rule 9), not by hiding cards. Previewing a
  premium theme is allowed on any plan, because trying it is the upsell.

Suggested tiers:

| Plan       | Themes          | Editor                |
| ---------- | --------------- | --------------------- |
| Starter    | Foundry, Studio | forms + draft/publish |
| Pro        | all             | visual editor         |
| Enterprise | all             | editor + headless     |

Size: **S**

---

## 4. Testing

| Layer                   | What                                                                                                                                                                                                                                                     |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| shared-types            | every theme's styles pass its options schema; a legacy settings row resolves to `foundry`                                                                                                                                                              |
| API                     | draft merge = live merge rules; publish is atomic and writes a version; restore goes to draft; preview token: expired, wrong tenant, staff token used as a preview token → all refused; premium theme on Starter refused on publish, allowed in preview |
| storefront (Playwright) | every theme × home / category / product / cart renders, with screenshot snapshots; a preview cookie shows the draft while a normal visitor sees live; `frame-ancestors` correct in both modes                                                         |
| admin (Playwright)      | change a colour → iframe updates without a reload; reorder → publish → live shop shows it                                                                                                                                                             |
| a11y                    | axe pass per theme                                                                                                                                                                                                                                       |

---

## 5. Questions for you

1. **Which theme after Foundry?** I'd suggest **Atelier**: it's a strong demo
   for showroom clients and is closest to the lighting site.
2. **Arabic / RTL.** The storefront has no RTL or translation support today.
   Is an Arabic shop needed at launch? If yes, storefront i18n becomes its own
   phase, ahead of Souq, and every theme must be built RTL-safe from the start.
   (It's cheaper to do that now than to retrofit five themes.)
3. **Custom CSS box** for Enterprise? It's low risk to other tenants if
   sanitised, but tenants can break their own shop with it and then call
   support. I'd leave it out of v1.
4. **Custom pages in the draft for v1**, or home page + theme + navigation only?
   I'd do home only first; pages are their own table and double P2.
5. **Downgrade.** A tenant on a premium theme drops to Starter: keep the live
   theme running but block publishing changes until they switch (my
   suggestion), or force a switch?
6. **Pricing.** Premium themes in the higher plan tiers, or sold as a one-off
   add-on like Shopify's paid themes?

---

## 6. Order of work

1. Record D22 (the no-tenant-code boundary).
2. **P1** registry and **P2** draft/publish, in parallel.
3. **Atelier**: the first new theme, shown through the existing forms + preview.
4. **P3** visual editor.
5. **Bazaar**, **Studio**.
6. **P5** gallery and plan gating, alongside the billing work in the roadmap.
7. **Souq**, once storefront i18n is decided.
