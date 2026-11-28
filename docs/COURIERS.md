# Couriers

Booking parcels with delivery companies in Bangladesh and the UAE, following
them, and settling the cash they collect. Plan and phases:
`~/.claude/plans/for-courier-apis-first-async-floyd.md` (summary at the end).

Scope today: **online-store courier orders**. POS and quotation orders come later
through the same module (it knows parcels, not orders).

## Where things are

| Piece | Path |
|---|---|
| Shared vocabulary (couriers, statuses, capabilities) | `packages/shared-types/src/couriers.ts` |
| Tables | `courier_accounts`, `courier_locations`, `courier_location_aliases` (`packages/db/src/schema/couriers.ts`); `web_shipments` + append-only `courier_shipment_events` (`storefront.ts`) |
| Module | `apps/api/src/modules/couriers/` |
| Adapter contract | `couriers/adapters/courier-adapter.ts` |
| Which couriers this build drives | `couriers/adapters/registry.ts` |
| Status rules (pure) | `couriers/shipment-policy.ts` |
| Booking, applying reports | `couriers/courier-shipments.service.ts` |
| Web-order effects | `storefront/orders/web-order-shipping.sink.ts` |
| Order desk actions | `storefront/admin/courier-desk.service.ts` |
| Admin | Settings → Couriers (`apps/admin/src/app/settings/couriers`), the order dialog's Courier panel, Online orders → COD remittance |

## The flow

1. **Connect** a courier in Settings → Couriers. Credentials are encrypted
   (SecretBox, `APP_ENCRYPTION_KEY`) and never returned. A courier with webhooks
   gets a URL `/api/v1/couriers/webhook/<token>` and a secret, shown once.
   One account per pickup point, linked to the branch it collects from.
2. **Book** from the order (placed / confirmed / packed courier orders). The
   dialog fills recipient, phone, address and weight from the order, and the
   cash to collect (the order total for unpaid COD, else 0). The shipment row
   is inserted as `booking` (a partial unique index allows one live booking per
   order), the courier is called with no transaction open, and the answer is
   recorded: `booked`, `failed` (staff see the courier's reason), or
   `booking_unknown` when the answer never came, which the sweep settles by
   looking the booking up by our reference (`<orderNumber>-<n>`).
3. **Follow.** Couriers report by webhook, and every non-final shipment is also
   polled (`courier-sweep.service.ts`: every 6 h with webhooks, 30 min–2 h
   without). Every report goes through `applyReports`: recorded once (event
   `dedupeKey`), applied only forward (`transitionFor`), guarded on the status
   it was decided from. A webhook saying delivered/returned/cancelled is only a
   hint: the shipment is re-read from the courier's API before it counts.
4. **Order effects** (the sink): booking → order `packed`; collected (or booked,
   for a courier that never reports pickup) → order `shipped` and the shopper's
   "shipped" message. Courier "delivered" does **not** deliver the order.
5. **Confirm delivery.** A delivered shipment waits (`handoverState = awaiting`,
   "Courier delivered" filter on the order list). Confirming runs the ordinary
   hand-over under the staff member: sale + tax invoice, COD recorded as a bank
   transfer with reference `<courier>:<consignment>`. A sale needs a signed-in
   staff member, so this is deliberately not automatic.
6. **Returns.** A returned parcel is flagged; "Return received" cancels the
   order (reserved stock goes back; no sale was made). Taking a parcel back
   before the courier reports it needs a note.
7. **COD remittance.** Online orders → COD remittance lists delivered parcels:
   due, collected, courier fee, net, and which payout covered them. Staff tick
   parcels and record the payout reference. A collected amount that differs
   from what was due is flagged.

## Statuses

`booking, booking_unknown, booked, picked_up, in_transit, out_for_delivery,
on_hold, delivered, partially_delivered, return_in_transit, returned, cancelled,
failed`. Final: delivered, partially_delivered, returned, cancelled, failed.

Never backwards (a late "in transit" after "out for delivery" is recorded and
ignored). A parcel in flight can go `on_hold` and come off it to "in transit" or
further. After delivery nothing moves automatically (a contradicting report is
flagged). An unknown courier status changes nothing and flags the shipment.

## Security

- Credentials and webhook secrets: SecretBox, write-only, never logged.
- Courier hosts are fixed per adapter and mode, and the HTTPS sender
  (`common/http/guarded-https.ts`) can pin them (`allowedHosts`): https only, no
  private addresses, no redirects, time and size limits.
- Webhooks: unknown token and failed proof get the same refusal; money-related
  reports are confirmed against the courier's API.
- The event log stores courier payloads with phones, names, addresses and
  tokens removed (`redact`).
- Bangladeshi couriers collect whole taka: booking refuses a COD amount with
  paisa rather than rounding someone's money.

## Adding a courier

1. Read the courier's real API docs (the community notes in the plan are not
   enough), get a sandbox account.
2. Write `adapters/<code>.adapter.ts` implementing `CourierAdapter`: map its
   statuses to the shared ones (every one, with a test), format phone and money
   at the edge, use `kindForStatus` for HTTP outcomes, take the sender from the
   constructor.
3. Register it in `registry.ts` and set `available: true` in `COURIERS`.
4. Record fixtures from the sandbox and add them to the contract tests.

## Phases

| Phase | Couriers | State |
|---|---|---|
| 0 | Core + built-in test courier | **Built** |
| 1 | Steadfast (BD), Aramex (UAE) | Needs merchant/sandbox accounts and API docs |
| 2 | Pathao, RedX (BD) — location lists, OAuth/JWT | Needs accounts |
| 3 | Paperfly (BD), Jeebly, Quiqup, iMile (UAE) | Needs accounts and docs |
| 4 | Optional: automatic hand-over, POS/quotation orders | — |

## Known gaps (Phase 0)

- Partly delivered parcels can't be confirmed in one step yet (refused with a
  message); planned with per-line hand-over.
- Courier location lists (Pathao/RedX/Paperfly) arrive with Phase 2; the tables
  exist.
- Labels are fetched from the courier each time; not stored.
- Payout statements are recorded by hand; importing them is Phase 3.
