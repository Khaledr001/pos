# SSLCommerz

Online payment for Bangladeshi shops through SSLCommerz (v4). One store
account takes cards, mobile banking (bKash, Nagad, Rocket) and net banking on
SSLCommerz's own page. It sits next to direct bKash ([BKASH.md](BKASH.md));
the shop switches each one on separately.

It is used three ways:
1. **Full payment** ("Card, mobile banking & net banking" at checkout).
2. **Cash-on-delivery advance:** the delivery charge is paid upfront through
   SSLCommerz when the shop picks it as the advance gateway (Payments → Cash
   on delivery).
3. **"Try paying again"** after a failed or cancelled attempt, while the order
   still holds its stock.

## Where things are

| Piece | Path |
|---|---|
| Client (session, validation, query, refund, refund status, IPN signature) | `apps/api/src/modules/storefront/payments/sslcommerz/sslcommerz.client.ts` |
| Simulator | `payments/sslcommerz/dev-sslcommerz.provider.ts` + storefront `/checkout/pay/dev-sslcommerz` |
| Return and IPN routes | `payments/payments.controller.ts` (`SslcommerzCallbackController`) |
| Settle, sweep, refunds | `payments/payments.service.ts` |
| Account and credentials | `payments/payment-accounts.service.ts` |
| Hold for review | `admin/order-desk.service.ts`, `admin/courier-desk.service.ts` |
| Admin | Website → Payments (SSLCommerz card), Online orders (Held for review) |

## How a payment goes

1. **Checkout.** The order is created as `pending_payment` and holds its stock.
   - We open a session for what is owed online.
   - `tran_id` is `<orderNumber>-<attempt><4 hex>`: at most 30 characters,
     unique across the whole platform.
   - The success, fail, cancel and IPN URLs point at
     `<API_PUBLIC_URL>/api/v1/storefront/payments/sslcommerz/<accountId>/…`.
2. **The shopper pays** on SSLCommerz's page. SSLCommerz posts a form back to
   `…/return/success|fail|cancel`, and its server posts the IPN to `…/ipn`.
3. **We validate.** Neither post is believed. The payment counts only when the
   Validation API (asked with the posted `val_id`) says VALID or VALIDATED, and:
   - the `tran_id` is ours
   - the payment is in taka
   - the amount is exactly what we asked

   Then the API 303-redirects the browser to the shop's success page, or to
   `/checkout/pay/return/<token>?gateway=sslcommerz&state=…&message=…`.
4. **A lost return or IPN:** every 2 minutes the sweep queries pending
   payments by `tran_id` (transaction query → validate).
5. **Expiry.** An unpaid order is cancelled after 60 minutes, after one last
   query. SSLCommerz pages stay payable until they expire, so money can arrive
   after the order was cancelled, or after a second attempt was paid. Such
   money is still validated and recorded, and the order is marked "refund
   required".
6. **High risk.** A validated payment with `risk_level = 1` is recorded, and
   the order is **held for review**.
   - Packing, shipping and courier booking are refused until staff release
     it with a note of what they checked.
   - Cancel and refund always work.
   - The order list has a "Held for review" filter.
7. **Hand-over** records the money as a bank transfer, with reference
   `sslcommerz:<bank_tran_id>`.
8. **Refund.** The refund API is keyed by `bank_tran_id`.
   - A refund that is still `processing` leaves the payment `refund_pending`.
   - The sweep polls its status: once refunded, the order becomes refunded and
     the shopper is told; if turned down, the payment is back to paid, for
     staff to retry.

## Settings

- **Credentials:** store ID and store password (sandbox or live), encrypted in
  `storefront_payment_accounts.credentials_enc` and write-only. "Test
  connection" runs a transaction query for a payment that can't exist.
- **Switch:** `settings.checkout.sslcommerz.enabled`.
- **The COD advance** lives in `settings.checkout.cod`:
  - `advance`: `off` or `delivery`
  - `advanceVia`: `bkash` or `sslcommerz`

  Saved settings with the old `bkash.codAdvance` are read as `advanceVia: bkash`.
- **Limits:**
  - Taka only.
  - Not offered below ৳10, SSLCommerz's minimum.
  - Needs **`API_PUBLIC_URL`** (the address SSLCommerz sends shoppers back
    to). Outside production it defaults to localhost; in production, unset
    means SSLCommerz is not offered.

## Not confirmed yet (settle in the sandbox)

- Whether returns are browser form POSTs (assumed). The routes take POST.
- The v4 `verify_sign` steps. The IPN signature is checked and logged, not
  enforced; the Validation API decides either way.
- Exact field names of the transaction-query and refund answers.
- Whether `cus_postcode` "0000" is accepted. Checkout has no postcode field yet.
- IPN retry behaviour.
- Go-live:
  - live credentials come through SSLCommerz's managers
  - **the server's public IP must be registered for refunds**
  - set the IPN URL (shown in the admin) in My Stores → IPN Settings
  - TLS 1.2+; callbacks on port 443

## Testing

- **Unit tests:** `payments/sslcommerz/sslcommerz.client.spec.ts`;
  `packages/shared-types/src/storefront-settings.test.ts` for the settings
  migration.
- **Simulator:** with `STOREFRONT_DEV_PAYMENTS=true`, switching SSLCommerz on
  sends shoppers to the simulator page, whatever the currency. Its buttons are
  Pay by card, Pay (high risk), Payment fails and Cancel. It posts a real form
  back to the API.
- **Sandbox:** register at developer.sslcommerz.com/registration, or use the
  public `testbox`/`qwerty` store. Test card 4111 1111 1111 1111, 12/26, CVV
  111. IPNs need a public URL, so use a tunnel, or let the sweep pick payments
  up.
