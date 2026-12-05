# Online store

Every tenant can sell online from the same catalogue, prices and stock the
counter uses. The website is a sales channel on the platform, not a second
system: there is no product, price, stock or order table that belongs only to
the shop, so there is nothing to sync and nothing to drift.

```
Browser ─▶ apps/storefront (Next.js, every tenant)
              │  /api/v1/* rewritten to the API's /api/v1/storefront/*
              ▼
           apps/api  ─ modules/storefront ─▶ Postgres (RLS)
              ▲          catalog, cart, checkout, accounts, payments
              │
           apps/admin ─ Online Store screens ─ /api/v1/storefront-admin/*
```

Why one backend and not the website's own: see
[DECISIONS.md D20](DECISIONS.md#d20--the-online-store-is-a-channel-on-the-platform-not-a-second-backend).

---

## How a request finds its tenant

The tenant comes from the **hostname**, never from a token or a body.

1. `storefront_domains` maps a hostname to a storefront and its tenant. It is
   unique across all tenants.
2. `StorefrontGuard` (on every `@StorefrontRoute()` controller) resolves the
   host through `StorefrontResolver` — with RLS bypassed, because there is no
   tenant yet, exactly like a WhatsApp phone number id — then sets the tenant
   on the request context. Every query after that is ordinary `db.run()` under
   RLS.
3. A host with no storefront, a suspended tenant, a lapsed trial or a plan
   without `onlineStore` gets `STOREFRONT_NOT_FOUND` (404).

The storefront server sends the shop's hostname as `x-storefront-host`
(server-side calls) or lets its rewrite proxy forward it as
`x-forwarded-host` (browser calls). Spoofing either buys another shop's
**public** catalogue and nothing else: shopper tokens carry their tenant and
are checked against the resolved one.

## What the shop adds to the POS data

| Table | Purpose |
|---|---|
| `storefronts`, `storefront_domains` | One per tenant; its hostnames and settings (delivery rates, COD limit, pickup slots, branches shown, synonyms) |
| `product_listings`, `product_links` | Which products are online, their web address, SEO copy, specs, related products. No row = not listed |
| `storefront_pages`, `storefront_banners` | Content pages, guides, home banners |
| `shopper_accounts`, `shopper_sessions`, `shopper_addresses`, `shopper_lists` | Shopper login (each backed by a `customers` row), rotating refresh tokens, addresses, wishlists |
| `carts`, `cart_items`, `coupons` | Variant + unit + quantity; never a price |
| `web_orders`, `web_order_events`, `web_payments`, `web_shipments` | The shopper's side of an `orders` row: contact, delivery, payment, timeline |
| `stock_alert_subscriptions` | "Notify me when it's back": variant, lowercased email, optional phone, status `pending` / `notified` / `cancelled`, unsubscribe token |
| `web_quotes`, `web_quote_items` | A trade buyer's request for a price, snapshotted like an order; staff-set `quoted_unit_price` per line |
| `storefront_payment_accounts` | The tenant's own gateway accounts (Stripe, bKash); credentials encrypted |

`categories` and `brands` gained `description`/SEO/`is_featured` columns.

## Money, stock and orders

- **Prices** come from `PriceResolverService`, the same ladder as the till.
  A packaging (a box of 50) is priced by `listedUnitPrice`, shared with
  `SalesService`. Display figures go through `calculateLine`; every total
  through `calculateDocument`.
- **Checkout** runs in one transaction. It re-prices, re-checks stock under
  row locks, redeems the coupon, then creates the POS order
  (`OrdersService.createInTransaction`, source `web`) and confirms it, which
  reserves the stock. The order total must equal the quote to the fils, or the
  transaction aborts.
- A moved price is refused with `PRICE_CHANGED` (409). The cart records that
  the shopper has now seen the new price, in its own committed transaction, so
  the retry goes through.
- **Idempotency**: the browser mints an `idempotencyKey` per checkout attempt.
  A retry returns the order already placed.
- **Delivery** is an order line on the tenant's non-stock `WEB-DELIVERY`
  product, so it is taxed and invoiced like goods.
- **Coupons** are percent or free-delivery, applied as a per-line percentage.
  That is what survives the hand-over into a sale exactly. Fixed-amount codes
  are refused online for now.
- **Reservations count base units**: a reserved box of 50 holds 50 pieces.
  This also fixed `OrdersService` for packaged lines generally.
- **Hand-over** (Delivered / Collected on the order desk) fulfils the POS
  order through `OrdersService.fulfill`, which goes through `SalesService`.
  That creates the sale, the tax invoice and the stock movement, under the
  staff member who handed it over. The shopper downloads that same invoice from the
  tracking page (`/orders/track/<token>/invoice.pdf`) or their account
  (`/me/orders/<id>/invoice.pdf`); it is rendered by `SalesService.invoicePdf`,
  the document the counter prints. Card orders settle as `card`; cash on
  delivery records how the money came in (cash into a till, card at the
  counter, or the courier's bank transfer).

## Shoppers

- Shopper tokens are signed with `STOREFRONT_JWT_SECRET` (or a key derived
  from `JWT_ACCESS_SECRET`). That is a different key from staff tokens, so a
  shopper token fails verification on every staff route outright.
- Access token in `sf_at`, refresh token in `sf_rt`, guest cart in `sf_cart`.
  All are httpOnly, first-party (the browser only ever talks to the shop's own
  origin) and `SameSite=Lax`.
- Refresh tokens rotate. Presenting an already-rotated token revokes the
  whole family, and that revocation commits before the refusal.
- Registering never links to an existing POS customer with the same email or
  phone; that would hand a stranger the customer's trade prices and credit.
  Staff approve trade applications, which assigns the customer a price list.

## Payments

- **Website → Payments** lists every gateway, labelled by country and currency
  (`PAYMENT_GATEWAY_CATALOG` in `shared-types/payment-gateways.ts`). A business
  may sell in several countries, so any gateway can be connected and switched
  on. The labels only say where each one works; the shop's own country decides
  the sort order, not what is allowed.
  - Filters: search, country, type and status, kept in the URL.
  - A gateway that can't charge in the shop's currency is flagged, and the
    checkout never shows it to shoppers.
  - Coming-soon gateways (Nagad, SSLCommerz, Tabby, Tamara) are listed but
    can't be switched on.
- Each tenant connects **its own** Stripe account (Website → Payments). There
  is no platform-wide key. Stripe calls
  `/api/v1/storefront/payments/stripe/webhook/<account id>`. The id routes the
  webhook to its tenant, and the signature is checked with that account's own
  secret.
- Card orders reserve stock at placement. An unpaid one is cancelled, and its
  stock released, after the payment window (45 min) plus 15 min.
- `STOREFRONT_DEV_PAYMENTS=true` sends card checkouts to a test page with
  "Pay" and "Decline", and bKash checkouts to a bKash simulator (approve,
  cancel, low balance). The API refuses to boot with it in production.
- **bKash** (Bangladesh): full payment, or cash on delivery with the delivery
  charge paid upfront. See [BKASH.md](BKASH.md).
- **SSLCommerz** (Bangladesh): cards, mobile banking and net banking on its own
  page; it can also take the cash-on-delivery advance. A high-risk payment
  holds the order for review. See [SSLCOMMERZ.md](SSLCOMMERZ.md).
- Gateway credentials are encrypted (SecretBox, `APP_ENCRYPTION_KEY`) in
  `credentials_enc` and never returned. Old plaintext Stripe keys are encrypted
  when the API starts; a later migration drops the two plaintext columns.

## Back-in-stock alerts

- A sold-out option on the product page shows a form (guest or signed in).
  `POST /storefront/stock-alerts` is public, throttled (5/min), Zod-validated and
  has a hidden honeypot field. It answers `{ subscribed: true }` whether the
  address is new, already waiting, or a bot's honeypot hit, so it cannot be used
  to find out who asked about what. Unique on (tenant, variant, lowercased email):
  a repeat is the same row, and re-subscribing after an alert fired starts a new wait.
  `POST /storefront/stock-alerts/unsubscribe/:token` cancels by the row's token.
- `StockAlertSweepService` runs every 5 minutes (modelled on `PaymentExpiryService`; there
  is no "stock arrived" event to hook, only low-stock crossings). For each tenant
  with pending rows it asks `StorefrontCatalogService.availability` — the
  same answer the product page gives (free stock less the safety buffer, at the branches
  shown online) — and claims the rows whose variant is no longer sold out with one
  conditional update, so two API instances fire each subscription once.
- **Firing queues a message.** In the same transaction as the claim, each fired alert
  writes an outbox row (see [Shopper notifications](#shopper-notifications)); the
  notification sweep sends it by email, and by WhatsApp template when the subscriber gave a
  phone number (giving one is consent for that alert). `delivered_at` is set only once a
  message has really left — an alert whose channels were all unavailable stays `notified` with
  a null `delivered_at`.
- **Unsubscribing.** Every alert email links to
  `<shop>/api/v1/stock-alerts/unsubscribe/<token>` (the storefront proxies `/api/v1/*` to the
  API). That GET only shows a button — link scanners fetch every URL in a message and must not
  cancel anyone's alert — and the button POSTs `…/<token>/confirm`, which cancels and shows
  a confirmation page. The email also carries `List-Unsubscribe` (one-click) headers. Both
  pages are served with a locked-down CSP, `noindex` and `no-store`.
- Staff: `GET /storefront-admin/stock-alerts` (`product:read`), pending subscribers
  per product, most wanted first. Admin → Online Store → Stock Alerts.

## Trade quotes

Cart → "Request a quote" (signed-in shoppers; any account, trade-approved or not,
because a quote is a request, and the prices are staff's) → staff price it → the shopper
accepts or declines from `/account/quotes`.

- `POST /storefront/quotes` takes the contact details and, optionally, explicit
  `lines` — by default it quotes the current cart. **The client never sends a price:**
  lines are priced server-side through the cart's own ladder (the shopper's trade list
  if they have one) and snapshotted (name, SKU, VAT rate, quantity, unit price, currency, tax
  mode). `clientId` makes the submit idempotent. Number: `QT-WEB-<year>-<seq>`, from the
  same `next_document_number` sequences as the till's quotations, with its own `WEB` counter.
- While `requested` the figures are a list-price **estimate**. Staff price every line
  (`POST /storefront-admin/quotes/:id/price`: `quoted_unit_price` per line, an optional
  document discount %, validity date, internal notes), which moves the quote to
  `quoted` and recomputes the totals through `calculateDocument`. Pricing below list, or a
  document discount, needs `sale:discount` and stays within the staff member's discount
  ceiling (`DISCOUNT_EXCEEDS_LIMIT`). Staff can also decline a request or lapse a sent quote.
- Shopper `accept` / `decline` work only from `quoted` and in date, as one conditional
  update (`QUOTE_INVALID_STATUS` / `QUOTE_EXPIRED` otherwise). A `quoted` quote past
  `valid_until` reads as `expired` everywhere, with no job needed.
- **Accepting does not create an order or fill the cart.** The cart holds no price and
  an order reserves stock and takes payment, which are the checkout's. Accepting
  records the decision; staff raise the order from the order desk and `converted_order_id` is
  where it is linked. Routes: `order:read` / `order:write`; pricing and closing are audited.
- No shopper or staff notification is sent when a quote is requested or priced (see Known gaps).

## Shopper notifications

What the shop tells its shoppers, and how it actually leaves the building.

| Message | Trigger | Where it is queued |
| --- | --- | --- |
| Order received | COD order placed; card order **paid** | `WebOrdersService.recordEvent` (`placed`) |
| Order confirmed / shipped / ready for pickup | Order desk status change | `recordEvent` |
| Delivered or collected | Hand-over (the sale is created) | `recordEvent` |
| Cancelled | Staff cancel an order the shopper had placed | `recordEvent` |
| Refunded | Staff refund a cancelled, paid order | `recordEvent` |
| Trade quote ready | Staff price a quote | `QuotesAdminService.price` |
| Back in stock | The stock-alert sweep fires a subscription | `StockAlertsService` |

Never sent: anything for an unpaid card checkout (an abandoned or expired one is not an order
the shopper placed), the warehouse-internal `packed` step, or a payment that arrives after an
order was cancelled.

**Outbox, not inline sending.** A change and the message about it are written in ONE
transaction (`storefront_notifications`, tenant-scoped, RLS like everything else), so a crash
can neither lose a message nor announce a change that rolled back. Slow or failing mail never
blocks a checkout. Each row is a **snapshot** (names, formatted totals, links as they were —
nothing is recomputed at send time) and has a unique `dedupe_key`
(`<event>:<channel>:<subject>[:version]`), so a retry, a webhook redelivery or two API instances
cannot queue the same message twice.

**The sweep** (`NotificationSweepService`, every 30 s, like the payment-expiry sweep) claims due
rows in one `UPDATE … WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED)`, commits the claim, *then*
sends — no transaction is held open across a mail server or Meta. Concurrent sweepers take
different rows, so a shopper is never messaged twice (verified with three sweepers over 30
rows). A row stuck `sending` for 5 minutes (a worker died) is reclaimed. Suspended tenants,
lapsed trials and plans without the online store send nothing.

**Retries.** A temporary failure (SMTP 4xx, timeout, Meta rate limit or outage) is requeued
with backoff 1 min → 2 → 4 → 8 → … capped at 6 h, at most 5 attempts, then `failed`. A
permanent one (SMTP 5xx, a bad address, a template that is missing or not approved, an expired
token) fails at once. Staff can retry a `failed` row from the log.

**Channels and consent**

| | Email | WhatsApp |
| --- | --- | --- |
| Default | on for every message | off |
| Needs | a valid address | a connected WhatsApp number, an approved template mapped to the message, a valid phone, **and the shopper's consent** |
| Consent | the shopper gave the address to order or subscribe | order messages: the checkout box "send order updates on WhatsApp" (`web_orders.whatsapp_opt_in`); stock alert: a phone number on the form; quote: only if the shopper opted in on any of their orders |

A channel that is switched on but cannot be used becomes a **`skipped` row with the reason**
("The shopper did not agree to WhatsApp messages", "No approved WhatsApp template is set…"), so
"why didn't this customer get a WhatsApp?" has an answer in the log. A channel that is simply
off leaves no row. Skipped-on-purpose rows cannot be retried — consent and templates cannot be
retried into existence; the one exception is email skipped only because SMTP was not configured.

**Email.** One platform SMTP transport (`nodemailer`; env in `docs/DEPLOYMENT.md`), one
verified sender (`MAIL_FROM_ADDRESS`), per-shop *display name* and *reply-to*. Mobile-friendly
inline-CSS HTML in the shop's accent colour with a plain-text alternative; every dynamic string
is HTML-escaped, links must be http(s), and CR/LF in a subject, address or name is refused
(header injection). With no SMTP configured the transport logs and the row is marked
**skipped**, never "sent" — the platform does not claim to have emailed anyone it did not.

**WhatsApp.** Approved templates only (a shopper has usually never opened the 24-hour window).
The platform's defaults are in `WHATSAPP_TEMPLATE_DEFS`; the shop submits them with one click and
the approved ones are mapped to events automatically — see `docs/WHATSAPP.md`.

**Admin API** (`/storefront-admin/notifications`, `storefront:read` / `storefront:write`):

- `GET /` — `NotificationOverview`: the settings, whether email is configured and the From
  address, whether WhatsApp is connected, and each message's template state
  (`approved | pending | rejected | paused | missing`, with Meta's reason). If Meta cannot be
  reached the call fails with Meta's plain-language problem instead of guessing.
- `POST /templates/sync` — submit the default templates the shop lacks, map the approved ones
  (a shop's own mapping is never overwritten), return the overview. Run it again later to pick
  up newly approved templates.
- `POST /test` `{ channel, to, event? }` — send a clearly marked test through the real
  transport; `{ ok, error }`. Five an hour per shop.
- `GET /log?page&status&channel` — `NotificationLogPage` (25 per page, newest first; recipients
  masked).
- `POST /log/:id/retry` — requeue a failed row.
- Rules and the From / reply-to live in `PATCH /storefront-admin/settings` under `notifications`:
  `events` merges per message, `whatsappTemplates` replaces wholesale.

## Appearance, sections, navigation, region, headless

One storefront deployment serves every tenant, so a tenant's look and regional
rules are **data in `storefronts.settings`** (JSONB, no migration), never code.
Types and defaults: `packages/shared-types/src/storefront-appearance.ts`.
Shape rules: `apps/api/.../admin/appearance.dto.ts`. All of it is edited with
the existing `PATCH /storefront-admin/settings`, merged one level per block (arrays are
replaced wholesale), and published to the shop through `GET /content/store`
(theme, navigation, region, timezone) and `GET /content/home` (`sections`).

| Block | What a tenant controls | Guard rails |
|---|---|---|
| `theme` | preset, five colours (ink, accent, highlight, background, surface), font pair, radius, header / product-card / footer layout variants, favicon, share image, announcement bar, social links | colours are six-digit hex, fonts and layouts are closed enums the build ships, images are http(s) or site-relative, social links https only |
| `homeSections` | ordered list of `hero`, `trust_badges`, `categories`, `products`, `promo_banner`, `brands`, `banner_strip`, `rich_text`, `faq`, each with its own settings | max 20, unique ids, per-type strict schema, links are a site path or https URL, no HTML. Unknown types are skipped on render |
| `navigation` | extra header links, footer columns, legal links, footer note | max 12 links per list, 4 columns, same link rule |
| `region` | country, calling code, zone label ("Emirate", "Region"…), the delivery **zones**, tax labels, number-format locale | zone codes `[A-Z0-9_]{1,20}`, unique, 1–60 zones. Currency and timezone still come from the tenant's own settings |
| `headless` | on/off and the exact origins allowed to call the API from a browser | plan needs `apiAccess`; exact https origins (or `http://localhost`), no wildcards, max 10 |

**Zones.** The wire/DB field is still called `emirate` (`web_orders`,
`shopper_addresses`, shipping rates, branches). It now holds any zone code from
the tenant's `region.zones`; the UAE emirates are just the `AE` preset. Address,
checkout and quote schemas check the code against the shop's zones, and
`PATCH` refuses delivery rates or branches that name a zone the region lacks
(it never silently drops one). `setup` takes an optional `region` (a key of
`REGION_PRESETS`); omitted, it is inferred from the tenant's timezone, then
currency, then falls back to the UAE, and seeds one delivery rate per zone.

**Phone and tax id.** `shopperPhone` normalises to the shop's calling code
(UAE numbers keep the exact 8–9 digit rule; any other country 8–15 digits).
`shopperTaxId` is the strict 15-digit TRN for `AE` and a lenient 5–20
letters/digits elsewhere. Both read the region off the request context.

**Refresh.** A settings save moves `storefronts.updated_at`, which the
revalidation job turns into the `content` and `home` tags, so a theme change
reaches the shop within ~30 s.

**Headless.** See [HEADLESS.md](HEADLESS.md).

## Site types, sections and forms

Not every tenant sells online. The same deployment serves four kinds of site,
and a tenant can start from a template and then reconfigure any part of it.
Types: `packages/shared-types/src/storefront-site.ts` (mode, features),
`storefront-appearance.ts` (sections), `storefront-forms.ts` (forms, leads),
`site-templates.ts` (the templates).

### Modes and what each can do

`storefronts.settings.site.mode` is `shop`, `catalogue` or `showcase`. The
feature flags are derived in **one** place, `resolveSiteFeatures()`, so the
storefront's navigation and the API's checks cannot disagree.

| Feature | `shop` | `catalogue` | `showcase` |
|---|---|---|---|
| Product, category, brand pages | yes | yes | no |
| Prices sent to browsers | yes | `showPrices` | no |
| Stock quantities and per-branch stock sent | yes | `showStock` | no |
| Cart, checkout | yes | no | no |
| Shopper accounts, quotes, saved lists | `features.account` | no | no |
| Order tracking | yes | no | no |
| Back-in-stock alerts | yes | no | no |
| Search | `features.search` | `features.search` | no |
| Product "Enquire" action | no | yes | no |
| Pages, blog, branches, **forms** | yes | yes | yes |

A store saved before sites had a mode has no `site` block and resolves to `shop`
(`resolveSite` fills the default), so nothing regressed.

### The API is the control, not the menu

Rule 9 applied to modes. `@RequireSiteFeature(...)` (on the controller, enforced by
`StorefrontGuard`, which already knows the shop) refuses a route whose feature the
site does not run, with `STORE_FEATURE_DISABLED` → **404** and the neutral message
"That is not available on this site." It runs before the shopper check, so a
signed-out visitor to a disabled route gets the same 404. The mapping is pinned by
`context/site-features.spec.ts`:

| Route group | Needs |
|---|---|
| `storefront/cart/*` | `cart` |
| `storefront/checkout/*` | `checkout` |
| `storefront/auth/*`, `storefront/me/*`, `storefront/quotes/*` | `accounts` |
| `storefront/orders/*` (tracking) | `tracking` |
| `POST storefront/stock-alerts` | `stockAlerts` (unsubscribe links always work) |
| `storefront/catalog/*` | `products` (`suggest` also `search`) |
| `storefront/content/*`, `storefront/forms/*` | always available |

**Price hiding** (catalogue with `showPrices: false`) happens in the catalogue
service, not the page: cards carry `fromPrice: null`, `facets.price` is `null`,
product detail units carry `price: null` (the units themselves — a box of 50 — are
still sent), `GET /catalog/prices` answers `{}`, a price filter is ignored and a
price sort falls back to the default (either would let a visitor bisect prices).
The price sheet is never queried. A text search on a site that turned search off
is refused, not just hidden. A settings save also refreshes the `catalog` cache tag,
so flipping a shop to a catalogue clears cached product pages that held prices.

**Stock hiding** (catalogue with `showStock: false`, the catalogue template's
default) works the same way: a product's `variants[].availability` is the stock
`label` alone; `available` and `branches` are not sent (`publicAvailability()` in
the catalogue service). Cards keep their `inStock` boolean. The full figures stay
on the server, where back-in-stock alerts still read them. A shop always sends
stock, since a shopper needs it to order; stores saved before the setting existed
default to `true`.

`GET /content/home` on a `showcase` site runs no catalogue queries and drops the
sections that need products (`COMMERCE_SECTION_TYPES`); `GET /content/store`
returns `site` and `features`.

### Sections on every page

A page is an ordered list of sections, the same registry for the home page
(`settings.homeSections`) and any custom page (`storefront_pages.sections`; null =
a plain text page rendered from `body`, `layout` = `standard` | `full`). 23 types:
the shop ones (`hero`, `trust_badges`, `categories`, `products`, `promo_banner`,
`brands`, `banner_strip`) and content ones (`rich_text`, `faq`, `image_text`,
`features`, `cards`, `stats`, `gallery`, `testimonials`, `logos`, `steps`,
`cta_banner`, `video`, `map`, `contact_info`, `form`, `spacer`). Every section also
takes a `style` (background, spacing, width, alignment, a jump `anchor`, hide on
mobile). One Zod definition (`admin/sections.dto.ts`) validates both lists: strict
per-type settings (an unknown key is an error), capped lists, links only as a site
path or https URL, images only https / an uploaded file / local dev, video only
YouTube and Vimeo (by parsed hostname), map embeds only Google Maps and
OpenStreetMap embed URLs, icons from a closed set. Nothing a tenant types is HTML.
A blog post cannot be built from sections.

`PATCH /storefront-admin/pages/:id` merges: **a field the request does not name is
left alone** (the update schemas carry no defaults; Zod 4 applies a default even
through `.partial()`, which used to blank the body and unpublish a page on a
one-field patch).

### Templates

`SITE_TEMPLATES`:
- `shop`: today's store
- `fashion` (Apparel & footwear): the premium Rail theme
  - home page: a clothing rail, new arrivals, a shoe wall, categories and best
    sellers
  - pages: size guide, delivery & returns, and contact
- `catalogue`: products + enquiry
- `corporate`: company site (services, projects, about, contact)
- `landing`: one page with anchor navigation

`applyTheme` runs the same premium-theme check as a publish: on a plan without
premium themes, `fashion` can still be applied for its content, on the shop's
current theme. Applying one — `POST /storefront-admin/site/apply-template`
`{ template, applyTheme, applyContent, createPages, createForms, overwritePages }` —
is one transaction that copies it into the tenant's own rows: `applyContent` sets
the site block (reset from the template), layout, navigation and home sections;
`applyTheme` also takes the preset's colours, font and radius (never the logo,
favicon, share image, announcement or social links); `createPages` and
`createForms` add the ones whose address is free; `overwritePages` replaces a
same-address page (never a blog post). Forms are created before the settings are
validated, so a catalogue's enquiry form exists when its mode is checked. It returns
the settings overview plus `applied` (what was created, replaced, skipped). Nothing
links back to the template afterwards. `site-templates.spec.ts` runs every template
through the real Zod schemas, so one the API would reject cannot ship.

### Forms and the leads inbox

`storefront_forms` (admin CRUD at `storefront-admin/forms`) is the builder:
fields of type text, email, phone, textarea, select, checkbox, number, date, an
optional `role` (name / email / phone) that fills the lead's own columns, who is
emailed, and whether to acknowledge the visitor. The public side:

- `GET storefront/forms/:slug` → `PublicForm` (never the staff addresses).
- `POST storefront/forms/:slug/submit` `{ values, source?, website?, startedAt? }`
  → `{ ok: true, message }`. Throttled (5/min per visitor). A honeypot hit, a
  submission under two seconds old and an identical submission within five minutes
  (form + email/phone + content hash) all get the **same** OK and store nothing,
  so a bot learns nothing. Answers are validated against the form's own
  definition (required, type, select options, region-aware phone, 2000 chars);
  field errors come back as a 400 `details` map keyed by field key. A product id
  is resolved server-side to a name and SKU snapshot — never taken from the
  visitor. The IP is stored only as an HMAC.

A lead snapshots the labels and answers (rule 5) so editing the form later does
not rewrite it. Notifications ride the shopper-notification outbox, in the same
transaction as the lead: `lead_received` (email to each staff address, replies go
to the visitor; the business email when the form names none; a visible `skipped`
row when there is nobody) and `lead_acknowledged` (to the visitor). Email only, not
shopper-configurable. Past 30 leads in ten minutes staff are no longer mailed each
one (they are all in the inbox). The staff mail carries no inbox link yet: the API
has no configured admin URL.

Inbox: `storefront-admin/leads` (`GET` list with `status`, `form`, `q`, paging and
per-status counts; `GET export` CSV/XLSX through the shared export writer, which
neutralises formula cells, capped at 10,000; `GET :id`; `PATCH :id` status/notes;
`DELETE :id`). Permissions reuse `storefront:read` / `storefront:write`.
A form that is the site's enquiry form cannot be deleted or switched off while a
catalogue site's "Enquire" button posts to it.

Cache tags (from `updated_at`, see `RevalidationService`): a form change pushes
`form:<slug>` and `content`; a page change `page:<slug>`; a settings save
`content`, `home` and `catalog`.

---

## Caching and refresh

Catalogue pages are cached by the storefront with tags (`product:<slug>`,
`category:<slug>`, `catalog`, `home`, `content`). Every 30 s the API looks at
`updated_at` on listings, products, variants, prices, inventory, categories,
brands, pages and banners. It POSTs the stale tags to the storefront's
`revalidateUrl`, authenticated with `STOREFRONT_REVALIDATE_SECRET`. Any write
path counts (till, admin, importer, a manual SQL fix), because a trigger
maintains `updated_at`. A missed push only means a page is stale until its
TTL; checkout always re-prices from the database.

## Rate limiting

All storefront traffic reaches the API from the storefront server. With
`STOREFRONT_PROXY_SECRET` set on both, the storefront names each shopper's IP
(`x-storefront-client-ip`) and proves itself (`x-storefront-proxy`), so limits
count shoppers. Cached catalogue reads carry the secret but no IP: Next keys
its fetch cache on headers, and a per-visitor header would defeat the cache.
Those reads are bounded by the cache instead. **Set the secret in production**,
or the whole shop shares one IP's limit.

---

## Running it locally

```bash
pnpm db:migrate
pnpm db:seed
# Put tenant devsfleet's shop on localhost:
pnpm db:seed:storefront -- --tenant devsfleet --domain localhost --site-url http://localhost:3002

pnpm --filter @devsfleet/api dev          # :3001
pnpm --filter @devsfleet/storefront dev   # :3002
pnpm --filter @devsfleet/admin dev        # :3000 → Online Store in the sidebar
```

`apps/storefront/.env.local` (copy `.env.example`) pins
`STOREFRONT_HOST=localhost`, since the browser's host is `localhost:3002`. For
card payments locally, start the API with `STOREFRONT_DEV_PAYMENTS=true`.

`db:seed:storefront` is idempotent and additive. Run it against a real tenant
to go live: it creates the storefront, attaches the domain, creates the
delivery line, and lists every active product that has no listing yet. It
never unpublishes or renames anything.

### Tests

```bash
pnpm --filter @devsfleet/api test                        # incl. storefront unit tests
pnpm --filter @devsfleet/storefront-client test          # compile-time API ⇄ website contract
pnpm --filter @devsfleet/storefront test:e2e             # Playwright, against a running stack
```

The contract test type-checks every storefront service's return type against
the types the website renders, so a change on either side fails the build.

## Going live for a tenant

1. Their plan must include `onlineStore` (trial, pro, enterprise).
2. Admin → Online Store → create the store with its domain, or run
   `db:seed:storefront`.
3. Point the domain's DNS at the platform. Caddy's catch-all issues the
   certificate on the first visit, after asking
   `/api/v1/storefront/domains/allowed` that the domain belongs to a live
   storefront.
4. Website Listings → publish products (or "Publish all unlisted").
5. Connect Stripe, set the webhook URL shown there, and tick card payments.

---

## Subdomain storefronts on the VPS

The VPS runs nginx + PM2 (`deploy/deploy.sh`), not the Caddy config, so a
tenant's free shop address is `<name>.devsfleet.com`, covered by **one wildcard
certificate**. One storefront process (PM2 `devsfleet-pos-storefront`, port
3002) serves every shop; nginx sends every `*.devsfleet.com` it doesn't have an
exact block for (`pos`, `pos-api`, `cdn`) to it, and the API picks the tenant
from the hostname.

**Platform subdomain rules.** With `STOREFRONT_BASE_DOMAIN=devsfleet.com` in
`apps/api/.env`, a storefront domain on that domain must be a single label of
3–40 characters (`a-z`, `0-9`, `-`), and the labels in `RESERVED_SUBDOMAINS`
(`apps/api/src/modules/storefront/platform-subdomain.ts` — `pos`, `pos-api`,
`api`, `cdn`, `www`, `admin`…) are refused. Add a label there BEFORE putting a
new platform site on the domain. Admin → Online Store offers a "Free shop
address" field with a live availability check
(`GET /storefront-admin/settings/subdomain-availability?label=`).

### One-time server setup

1. **DNS (Cloudflare).** Add a record `*` → the VPS's IPv4 (`A`) and, if it
   has one, IPv6 (`AAAA`), proxied. SSL/TLS mode: **Full (strict)**.
2. **Wildcard certificate.** The production VPS already has one: a
   Cloudflare Origin Certificate for `*.devsfleet.com, devsfleet.com` at
   `/etc/ssl/cloudflare/devsfleet.{pem,key}`, which every site on it uses and
   which `devsfleet-storefronts.conf` points at. Check a server with
   `openssl x509 -in /etc/ssl/cloudflare/devsfleet.pem -noout -ext subjectAltName`.
   It is trusted only by Cloudflare, so it needs the records proxied and SSL
   mode Full (strict). On a host without one — or for DNS-only records — issue
   a Let's Encrypt wildcard by DNS challenge (an HTTP challenge can't prove a
   wildcard) and change the two `ssl_certificate` lines to
   `/etc/letsencrypt/live/devsfleet.com/{fullchain,privkey}.pem`:
   ```bash
   sudo apt install python3-certbot-dns-cloudflare
   # Cloudflare → My Profile → API Tokens → Create token → "Edit zone DNS",
   # Zone Resources: Include → Specific zone → devsfleet.com
   sudo mkdir -p /root/.secrets
   echo 'dns_cloudflare_api_token = <TOKEN>' | sudo tee /root/.secrets/cloudflare.ini
   sudo chmod 600 /root/.secrets/cloudflare.ini
   sudo certbot certonly --dns-cloudflare \
     --dns-cloudflare-credentials /root/.secrets/cloudflare.ini \
     -d devsfleet.com -d '*.devsfleet.com' --cert-name devsfleet.com
   sudo certbot renew --dry-run   # renewal runs from certbot's own timer
   ```
3. **nginx:**
   ```bash
   sudo cp deploy/nginx/devsfleet-storefronts.conf /etc/nginx/sites-available/devsfleet-storefronts
   sudo ln -sf /etc/nginx/sites-available/devsfleet-storefronts /etc/nginx/sites-enabled/
   sudo nginx -t && sudo systemctl reload nginx
   ```
   If another enabled site already claims `*.devsfleet.com` or is the
   `default_server` for those names, remove that first (`nginx -t` warns about
   a conflicting server name).
4. **API env** — in `apps/api/.env`:
   ```
   STOREFRONT_BASE_DOMAIN=devsfleet.com
   STOREFRONT_PROXY_SECRET=<openssl rand -hex 32>
   STOREFRONT_REVALIDATE_SECRET=<openssl rand -hex 24>
   ```
5. **Storefront env:** `cp deploy/storefront.env.example apps/storefront/.env`
   and fill in the same two secrets (`STOREFRONT_PROXY_SECRET`,
   `REVALIDATE_SECRET`). Leave `STOREFRONT_HOST` and `NEXT_PUBLIC_SITE_URL`
   empty — either one pins every shop to one hostname.
6. **Deploy:** `./deploy/deploy.sh`. It builds and starts the storefront
   because `apps/storefront/.env` now exists, and checks it answers on :3002.

### Putting a tenant's shop on its address (e.g. Al Lahiq)

Preferred — **Admin**: sign in as the tenant (or impersonate it from Platform →
Tenants) → Online Store → Free shop address `allahiq` → Create online store.
Then Website Listings → publish products, Pages & Banners, payment settings.
The tenant's plan must include `onlineStore`.

Or on the VPS, from the repo:
```bash
DATABASE_URL_MIGRATOR=<migrator url> pnpm db:seed:storefront -- \
  --tenant al-lahiq-elect-sanitary-ware-trdg \
  --domain allahiq.devsfleet.com --site-url https://allahiq.devsfleet.com
```
That also publishes every unlisted product and adds starter pages, banners
**and two demo coupons** — delete the coupons (Online Store → Promo codes) on a
real shop. The script is an operator tool and does not apply the subdomain
rules; the admin path does.

Then open `https://allahiq.devsfleet.com`, and set the store's **Cache refresh
URL** to `https://allahiq.devsfleet.com/api/revalidate`.

### Custom domains later (shop.allahiq.ae)

nginx can't issue a certificate per tenant domain on demand. Two ways, when a
tenant wants their own domain:

- **Cloudflare for SaaS (custom hostnames)** — recommended while DNS is on
  Cloudflare: the tenant points a CNAME at a fallback origin on
  devsfleet.com, Cloudflare issues and renews their certificate, and the
  request arrives here with the tenant's Host, which the wildcard-style
  routing already handles. Needs a catch-all nginx server for those hosts.
- **Caddy** (`deploy/Caddyfile`) with on-demand TLS, which already asks
  `/api/v1/storefront/domains/allowed` before issuing — replaces nginx.

**Known gap — domain ownership isn't verified.** Any tenant can attach any
hostname outside the platform domain; uniqueness is the only check, so a
tenant could squat a domain another business will want. Add a DNS TXT
verification step before custom domains are offered widely.

---

## Themes, drafts and preview

Decision: D22. Plan and remaining work: [THEMES_PLAN.md](THEMES_PLAN.md).

**Themes.** `theme.id` picks one of the designs the storefront ships
(`THEME_IDS` in `packages/shared-types/src/storefront-themes.ts`):

| Theme | Draws its own | Tier |
|---|---|---|
| Foundry | — (the original design; keeps the header/card/footer layout variants) | standard |
| Atelier | header (optionally over the hero photo), footer, card (portrait or square), editorial hero | premium |
| Bazaar | header with a coloured search bar, footer with a service strip, dense card, 5-column grid | premium |
| Studio | slim header, sign-off footer, photo-first card, airy grid | standard |

Each theme's slots live in `apps/storefront/themes/<id>/`, registered in
`themes/index.ts`; everything else (product page, cart, checkout, account,
the sections a theme does not redraw) is shared and styled by the theme's
rules in `themes/themes.css`, scoped by `<body data-theme>`. A stored id this
build does not know draws as Foundry. Styles (`THEME_PRESETS`, each tagged
with its theme) are starting colours/font/corners; Foundry's five keep their
old ids. A theme's options are declared once in `THEMES[id].options` and
validated strictly by `appearance.dto.ts`.

**Draft and publish.** The look — `theme`, `homeSections`, `navigation`
(`DRAFT_SETTINGS_KEYS`) — is edited as a draft in `storefront_drafts`:

| Route | Does |
|---|---|
| `GET /storefront-admin/draft` | the draft (or live, if none), which blocks differ, `premiumThemes` |
| `PATCH /storefront-admin/draft` | the same merge as a live save (`mergeAppearance`) |
| `POST /storefront-admin/draft/publish` | draft → live + a version row, one transaction; audited |
| `DELETE /storefront-admin/draft` | discard |
| `GET /storefront-admin/versions`, `POST …/versions/:id/restore` | history (last 30); restore goes into the draft |
| `POST /storefront-admin/preview` `{ path }` | a 30-minute preview link on the shop's own origin |

The old `PATCH /storefront-admin/settings` still accepts `theme`,
`homeSections` and `navigation` (it goes live at once, as before); the admin
screens now use the draft. Applying a site template writes live and discards
any draft, which would otherwise undo it on its next publish.

**Preview.** The link opens `https://<shop>/api/preview?token=…&path=…`.
That route asks the API (`GET /storefront/content/preview` with
`x-storefront-preview`) whether the token holds for this host and only then
sets the httpOnly `sf_preview` cookie (`SameSite=None; Secure` on https, so it
also works framed from the admin on a tenant's own domain). While the cookie
is present, `publicApi` sends the token on every server read and bypasses the
fetch cache; `StorefrontGuard` verifies it each time and overlays the draft on
a copy of the cached store. `/content/store` then carries `preview`, which
adds a "Preview" bar, marks sections with `data-section-id` and mounts the
editor bridge. `/api/preview/exit` drops the cookie. A shop that is switched
off can be previewed but not otherwise reached.

**Custom pages in the draft.** A page's design (its sections and frame) is
drafted like the rest of the look: `storefront_drafts.settings.pages` holds the
pages edited since the last publish, keyed by id, and publishing writes each
back to its `storefront_pages` row (a drafted text page becomes a sections
page). Preview overlays drafted pages, and also shows pages not yet published.
A page's title, address, SEO and publishing switch are page details, saved at
once in Pages & banners, which links each page to the editor with
`?page=<id>`. Guides (blog posts) are articles and are never drafted.

**Admin: Design and the editor.** The look has one home in the admin,
Website → **Design** (`online-store/design`): the current theme with a single
Customize button, the draft bar (Preview, History, Discard, Publish) and the
other themes, each with "Try on my shop". The old Themes, Visual editor,
Appearance, Home page and Navigation screens are gone; their addresses redirect
to Design (`apps/admin/next.config.ts`).

Customize opens the **editor** (`online-store/editor`), which edits the whole
draft in four tabs: Pages (the home page and every custom page; a text page
can be designed with sections, its text becoming the first section), Theme (style, colours, type, Foundry's
layouts, the theme's options, page width), Menus (header, footer columns, legal
links, footer note) and Brand (announcement, favicon, share image, social
links). On a computer the real shop sits in an iframe beside it; on a phone the
controls fill the screen and Preview opens the shop in a tab. Edits autosave to
the draft ~0.8 s after the last change, held back while `editor/checks.ts`
finds anything the API would refuse (shown on the tab that fixes it); then the
frame refreshes, and colours, font and corners repaint instantly through a
`theme` message. Hovering a section in the frame shows an "Edit" chip that
selects it. Undo/redo, device widths and a page switcher. Messages are typed in
`storefront-themes.ts` (`EditorToPreviewMessage`, `PreviewToEditorMessage`);
both sides check origins (`ADMIN_ORIGIN` on the storefront, the preview link's
origin in the admin). The editor has its own Content-Security-Policy with
`frame-src` for shop origins, so links into it are full page loads.

**Framing.** Shop pages send `Content-Security-Policy: frame-ancestors 'self'`,
plus `ADMIN_ORIGIN` while the preview cookie is set (`proxy.ts`).

**Plans.** `premiumThemes` gates publishing a premium theme, never previewing
it. After a downgrade the live premium theme stays and its home page and menus
still publish; restyling it is refused.

## Known gaps

- **Quote *requested*, and staff-side alerts for new web orders, are not messaged.** Only the
  shopper-facing messages in the table above are sent.
- **No SMS channel**, and no per-shopper notification preferences beyond the checkout's
  WhatsApp box.
- **Notification text is English only**; the WhatsApp templates are registered in English.
- **Fixed-amount coupons** are refused online (see Money above).
- **Tabby / Tamara** are not integrated.
- **Couriers:** only the built-in test courier is bookable through the API so far
  (see [COURIERS.md](COURIERS.md)); real couriers follow per phase. Typing a
  courier and tracking number by hand still works for any courier.
- **WhatsApp credentials are plaintext** in `whatsapp_accounts` (payment
  credentials are encrypted now).
- **Themes:** no Arabic / right-to-left theme yet (the storefront has no RTL).
  Restoring a version that turned a text page into a sections page does not
  turn it back; switch it to text in Pages & banners (its text is kept).
- Settings changes reach shoppers within a minute: the API caches resolved
  storefronts for 60 s.
