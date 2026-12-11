# Roadmap

Phase order follows [implementation_plan.md](../implementation_plan.md). Tick
items here and in [apps/api/src/modules/README.md](../apps/api/src/modules/README.md)
as they land.

---

## Phase 0 — Scaffold ✅ done

- [x] Turborepo + pnpm workspace, shared TypeScript config
- [x] Docker Compose: PostgreSQL 18, Redis 8, MinIO (+ bucket bootstrap)
- [x] Two Postgres roles, RLS helper functions, extensions
- [x] `packages/shared-types` — enums, permissions, tenant settings, API + sync contracts
- [x] `packages/shared-utils` — exact money, tax totals, document numbers, text normalisation (27 tests)
- [x] `packages/db` — 44 tables, RLS generator, triggers, migrate/seed/reset
- [x] `apps/api` — NestJS core: config validation, request context, tenant DB, guards, filter, interceptor
- [x] `apps/api` — auth (password, PIN, refresh rotation) + health + `branches` reference module
- [x] `apps/admin` — Next.js 16, Tailwind v4, typed API client
- [x] `apps/pos` — Electron main/preload/renderer, SQLite with FTS5, electron-builder
- [x] `tools/import` — price-list profiler
- [x] Docs: CLAUDE.md, DECISIONS, PATTERNS, DATABASE, ROADMAP

**Verified against a live PostgreSQL 18.4 instance**, not just compiled:

- [x] 44 tables migrate clean; triggers and RLS reapply idempotently
- [x] Seed runs and is re-runnable
- [x] RLS isolation — no tenant context returns 0 rows; scoped to tenant A
      returns only A's rows and zero of tenant B's, and vice versa
- [x] RLS `WITH CHECK` — inserting a row stamped with another tenant's id is
      rejected
- [x] Ledger immutability — UPDATE on `inventory_transactions` and DELETE on
      `audit_log` both refused by trigger
- [x] Gapless numbering — a rolled-back transaction reuses its number, leaving
      no hole in the invoice series
- [x] `updated_at` trigger fires on real changes
- [x] API boots, `/health` and `/ready` correct
- [x] Login → JWT → authenticated tenant-scoped query
- [x] Refresh rotation, and replay of a rotated token rejected (401)
- [x] Duplicate key → 409 `CONFLICT` (not a 500)
- [x] Field-level validation errors
- [x] RBAC — cashier token gets 403 with the missing permission named, while
      `/auth/me` still works

## SaaS foundation ✅ done

- [x] **Product variants** — `product_variants` is now the sellable unit; barcode,
      stock, price and every document line repoint to it. `products` stays the
      catalogue entry. Migration regenerated clean (no production data existed).
- [x] Subscription plans as code constants (free/trial/starter/pro/enterprise),
      failing closed to `free` on an unknown id
- [x] Tenant subscription fields: `planId`, `trialEndsAt`, `subscriptionEndsAt`,
      payment references, suspension reason
- [x] ABAC on users: `maxDiscountPercent`, `maxSaleAmount`, `canApproveRefund`,
      `canViewCost`, `allowedBranchIds`, plus lockout counters
- [x] Access token carries permissions + ABAC + plan + trial, so no check costs
      a query; unknown claims default closed
- [x] Self-service registration — tenant, 4 roles, branch, unit, default price
      list and a signed-in session, in one transaction
- [x] Reserved slugs shared by the schema and the availability check
- [x] Plan-limit enforcement with live usage counts, wired into branch creation
- [x] Trial expiry blocks writes but never reads

Verified against live PostgreSQL 18: two tenants fully isolated, plan limit
refuses the 3rd branch on a 2-branch plan with `PLAN_LIMIT_EXCEEDED`, 11/11 RLS
checks pass.

### Still to do in this phase

- [x] SuperAdmin platform console (suspend/activate, change plan, impersonate)
- [x] Impersonation accountability — signed `impersonatedBy` claim, no refresh
      token, server-issued exit; see D18
- [ ] Billing: checkout session + webhook handling
- [ ] Users module with ABAC editing
- [ ] ABAC enforcement at sale time (discount cap, sale ceiling, branch scope)

## Phase 1 — Foundation (weeks 1–3)

**Blocked on the real price list** for the last three items.

- [ ] `tenants` module — provisioning, settings (VAT, currency, locales)
- [ ] `users` module — CRUD, role assignment, PIN management
- [ ] `categories` module — hierarchical tree, maintain `path` and `depth` on move
- [ ] `brands`, `units` modules
- [ ] `products` module — CRUD, full-text + trigram search, barcode lookup
- [ ] Product images — upload to MinIO, SHA-256 dedup, thumbnail generation
- [ ] `pricing` module — resolution ladder (customer → tier → default), floor enforcement, history on every change
- [x] `customers` module — CRUD, credit limit, balance, loyalty ledger
- [ ] **Profile the real price list** → `pnpm --filter @devsfleet/import profile -- "<file>"`
- [ ] Finalise `products` / `categories` / pricing schema against that output
- [ ] Product importer — dry-run, idempotent on SKU, price changes as history

## Phase 2 — Inventory (weeks 4–5)

- [x] `inventory` module — per-branch balance + append-only ledger, `balanceAfter` in-transaction
- [x] Stock adjustments with mandatory reason, low-stock alerts
- [x] `suppliers` module
- [x] `purchases` module — PO → goods receipt → stock in, weighted-average landed cost
- [ ] `transfers` module — request → approve → ship → receive (stock in transit belongs to neither branch)
- [x] Stock counts — count sheet → variance → manager approval → adjustments

## Phase 3 — POS (weeks 6–9)

- [x] Login (PIN, verified server-side), device activation flow
- [x] Product search against local FTS5, barcode scan
- [x] Cart, unit picker, discounts with floor-price enforcement
- [x] Payments: cash, card, split tender, credit
- [x] Cash register — open, movements, close with variance
- [ ] Receipt rendering: thermal 58mm, thermal 80mm (ESC/POS), A4 tax invoice
- [ ] Cash drawer kick, with reason logged
- [ ] Returns and refunds against an original sale — UI exists (`Returns.tsx`), writes nothing; see feature.md B2
- [x] **Sync engine** — push outbox (idempotent on `clientId`), pull by checkpoint, tombstones
- [x] Offline stock, decremented locally before any sync, released once acknowledged
- [x] Held carts — park, list, restore, discard
- [x] Day close and expenses — per branch, frozen at close
- [ ] Conflict handling per the table in the implementation plan
- [x] `sync` module in the API, matching `shared-types/sync.ts` exactly

## Phase 4 — WhatsApp AI (weeks 10–12)

- [ ] Meta Cloud API webhook — `X-Hub-Signature-256` verification, 200 before any AI work
- [ ] Message send/receive, media to MinIO (Meta's URLs expire in minutes)
- [ ] Template messages + 24-hour window tracking
- [ ] Conversation state, phone → customer matching
- [ ] LLM tool functions: `search_products`, `check_price`, `check_stock`,
      `create_quotation`, `confirm_order`, `get_customer_info`,
      `get_order_status`, `escalate_to_human`
- [ ] Multi-language replies (en / ar / hi / ur / bn)
- [ ] Human takeover, auto-escalation after N turns
- [ ] Per-conversation token and cost accounting

## Phase 5 — Quotation → Order (weeks 13–14)

- [ ] `quotations` module — create, PDF, send via WhatsApp, expiry
- [ ] Stock reservation on confirmation, release on expiry or cancel
- [ ] Convert quotation → order
- [ ] `orders` module — lifecycle, partial fulfilment, POS pickup
- [ ] Stock deduction on completion

## Phase 6 — Admin panel (weeks 15–18)

- [ ] Auth pages, session handling, refresh rotation
- [ ] Dashboard KPIs — sales, orders, stock alerts
- [ ] Products: CRUD, bulk import UI, bulk price update
- [ ] Inventory: per-branch view, stock movements, transfers
- [ ] Customers, credit management
- [ ] Sales history, returns, reporting (margin behind `report:financial`)
- [ ] Orders and quotations
- [ ] WhatsApp conversation viewer with takeover
- [ ] Branches, users, roles, settings
- [ ] Arabic/Urdu RTL support

---

## Online store ✅ built (D20, docs/STOREFRONT.md)

- [x] Storefront as a channel on the platform API, tenant from the hostname
- [x] Catalogue, search with typos and synonyms, product pages, content, branches
- [x] Shopper accounts, guest carts, checkout into a POS order with stock reserved
- [x] Cash on delivery, store pickup slots, per-tenant Stripe, dev payment gateway
- [x] Order desk, listings, content, promo codes, trade approvals in apps/admin
- [x] Cache revalidation from `updated_at`; per-shopper rate limiting behind the storefront
- [x] One storefront deployment for every tenant; on-demand TLS for shop domains
- [x] Shopper notifications (order confirmation, dispatch, ready for pickup, delivered, cancelled, refunded, trade quote ready, back-in-stock) by email and WhatsApp template — outbox + sweep, see STOREFRONT.md
- [x] Site types — shop / catalogue + enquiry / company site / one-page landing, per-site mode switch with API-enforced features and price hiding, section builder on every page, form builder and leads inbox, templates (see STOREFRONT.md)
- [x] Themes (D22, [THEMES_PLAN.md](THEMES_PLAN.md)) — Foundry, Atelier, Bazaar, Studio and Rail (fashion: clothing rail + shoe wall sections, Apparel & footwear template) with per-theme styles and options; draft → preview → publish with version history; visual editor in the admin; theme gallery; premium themes gated at publish
- [ ] Themes: drafts for custom pages (home page, theme and menus only today); Souq (Arabic-first) after storefront i18n / RTL
- [ ] Tax invoice download in the shopper's account
- [ ] Fixed-amount coupons (needs a line discount amount on sales)
- [x] Courier integrations, Phase 0 ([COURIERS.md](COURIERS.md)) — courier accounts, booking from the order, status by webhook + polling, delivery confirmation, returns, COD remittance; built-in test courier
- [ ] Couriers Phase 1–3: Steadfast + Aramex, then Pathao + RedX, then Paperfly, Jeebly, Quiqup, iMile (each needs a merchant account and API docs)
- [x] bKash ([BKASH.md](BKASH.md)) — full payment and cash on delivery with the delivery charge upfront; return + sweep settlement, retry, refunds; simulator. Needs a bKash merchant account for sandbox/live
- [x] SSLCommerz ([SSLCOMMERZ.md](SSLCOMMERZ.md)) — full payment and the COD advance, validation-only confirmation, sweep, high-risk hold for review, refunds incl. pending; simulator. Needs a sandbox store, then live credentials and the server IP registered
- [ ] Nagad
- [ ] A "mobile wallet" POS tender with its own day-close total (bKash is recorded as a bank transfer today)
- [ ] Tabby / Tamara
- [x] Encrypt payment credentials at rest
- [ ] Encrypt `whatsapp_accounts` credentials; drop the plaintext Stripe columns

## UAE e-invoicing (PINT AE) — see [EINVOICING.md](EINVOICING.md)

Mandatory from 1 Jan 2027 for businesses with revenue ≥ AED 50M, 1 Jul 2027 for
the rest (B2B only; B2C is outside the mandate for now).

- [x] E-invoice document queue: eligibility, frozen snapshot, PINT AE XML, hash, append-only history, immutable once sent
- [x] Validator that names the fix and where; checked against the official Schematron (opt-in suite)
- [x] ASP connector slot: sandbox + generic HTTPS gateway, signed callbacks, SSRF-guarded, credentials encrypted at rest
- [x] Admin API: settings, provider, readiness, register, XML download, retry, send-held
- [ ] A connector for a named accredited ASP (each has its own API)
- [ ] VAT computed per (category, rate) group so large invoices stay inside PINT AE's 0.02 tolerance
- [ ] B2C reporting, reverse charge, other transaction types, HS / SAC item classification
- [ ] Encrypt WhatsApp and Stripe credentials with the same `SecretBox`

## Restaurant module — see D23

Switched on per tenant; a retail business sees none of it.

- [x] Phase 1 — switch and settings, order types and per-till order numbers, modifiers (admin, sync, till picker, sale snapshot, receipt), service charge in `calculateDocument`, tips, the till using the tenant's real tax mode; the admin Sales Terminal sells dishes too (options, order type, guests, service charge, tips; no order number, which is per till)
- [x] Phase 2 — kitchen stations per branch with a network printer each (admin Kitchen Printers page), routing by category or dish, a print queue on the till that retries and shows a banner with Retry / Send to another station, void and reprint tickets. Kitchen ticket records stay on the till for now; syncing them up waits for the kitchen screen
- [x] Phase 3 — tables and open bills shared between tills: admin Floor Plan editor (areas, tables dragged on a grid), the till's Tables screen and bill screen (send, print bill, pay all or chosen items or one seat), transfer, merge, move items, voids and comps with a manager's grant, settling through `sales.create`. Bills sync between tills through the server, tested live with two tills (one taken offline)
- [x] Phase 4 — recipes: admin Recipes page (dishes and options, in each ingredient's unit, with a waste allowance and the food cost %), sales deduct ingredients and snapshot them for void and return, the line's cost is its ingredients' cost, waste written off from a made-then-voided bill item and from the admin Kitchen Waste page
- [x] Phase 5 — restaurant reports: admin Restaurant Reports page with sales by order type and by hour (in the business's time zone), by waiter with service charge and tips, voids and comps with who did and who approved them, table turnover, and food cost from recipes beside kitchen waste valued at its cost when written off

## Cross-cutting, not phase-bound

- [ ] Integration test suite proving RLS actually isolates tenants
- [ ] `@Audited()` interceptor writing `audit_log` rows
- [ ] BullMQ workers (PDF generation, WhatsApp send, nightly reconciliation)
- [ ] Nightly job: replay the inventory ledger, flag drift against `inventory`
- [ ] Backup strategy — `pg_dump` + MinIO snapshot, restore rehearsed
- [ ] CI: typecheck, test, build on every push
- [ ] Deployment to `pos.devsfleet.com`
