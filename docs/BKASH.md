# bKash

Online payment for Bangladeshi shops through bKash Tokenized Checkout (v2).
Two ways to use it:

1. **Full payment by bKash.**
2. **Cash on delivery with the delivery charge paid upfront by bKash.** This
   keeps fake orders away. The order is part-paid (`partially_paid`), and the
   courier collects only the rest.

## Where things are

| Piece | Path |
|---|---|
| bKash API client (create, execute, query, refund, token) | `apps/api/src/modules/storefront/payments/bkash/bkash.client.ts` |
| Simulator for dev and tests | `payments/bkash/dev-bkash.provider.ts` |
| Accounts, encryption, shared token | `payments/payment-accounts.service.ts` |
| Checkout options, return, retry, sweep, expiry | `payments/payments.service.ts`, `payment-expiry.service.ts` |
| Advance at checkout | `storefront/checkout/checkout.service.ts` |
| Hand-over tenders, refunds | `storefront/admin/order-desk.service.ts` |
| Cash the courier collects | `storefront/admin/courier-desk.service.ts` (`codFor`) |
| Admin | Website → Payments (`apps/admin/src/app/online-store/payments/`): every gateway by country, a switch each, set-up in a dialog |
| Shopper | `/checkout/pay/return/<order>` (back from bKash), `/checkout/pay/dev-bkash` (simulator) |

## How a payment goes

1. **Checkout.** The order is created and holds its stock, as `pending_payment`.
   We create a bKash payment for what is owed online: the whole total, or the
   delivery line's gross amount for the advance. The shopper goes to bKash.
2. **The shopper approves** in bKash (wallet number, code, PIN). bKash sends
   them to `/checkout/pay/return/<tracking token>?paymentID=…&status=…`.
3. **We execute.** The page posts to `POST /storefront/payments/return/:order`.
   The API asks bKash (query), executes an approved payment, and on a timeout or
   "already completed" asks again. The order is paid only when bKash says
   `Completed` for exactly the amount we asked. The URL's `status` is only a
   hint.
4. **A shopper who never comes back** (closed the tab after the PIN): every
   2 minutes the sweep asks bKash about pending payments and executes approved
   ones while the order still waits.
5. **Expiry.** After 60 minutes an unpaid order is cancelled and its stock goes
   back, but bKash is asked one last time first. A payment is never executed for
   an order that is no longer waiting, so the shopper's money stays theirs.
6. **Cancelled or failed** at bKash: the order keeps its stock and the return
   page offers "Try bKash again" (`POST /storefront/payments/retry`). The old
   attempt is retired first, so only one attempt can take money.
7. **Hand-over.** The sale records the bKash money as a bank transfer, reference
   `bkash:<TrxID>`. The POS has no wallet tender yet, and bKash settles to the
   shop's bank. Any cash still owed is recorded with the staff member's method.
8. **Refund.** For a cancelled order, the order desk refunds each online payment
   through its own gateway (bKash `refund/payment/transaction`, by TrxID).

## Settings

- **Credentials** (app key, app secret, username, password; sandbox or live) are
  encrypted in `storefront_payment_accounts.credentials_enc` and write-only.
  Changing them clears the cached token and the test result. "Test connection"
  fetches a token.
- **Switches:**
  - `settings.checkout.bkash.enabled`: offer bKash
  - the cash-on-delivery advance is `settings.checkout.cod.advance`
    (`off` or `delivery`) with `advanceVia: "bkash"`; SSLCommerz can take it
    instead (see [SSLCOMMERZ.md](SSLCOMMERZ.md))
- **Taka only.** Real bKash is offered only when the shop's currency is BDT.
- **When bKash is unavailable:** if the account is off, cash on delivery works
  without the advance.

## The token

bKash blocks an account that calls grant or refresh more than twice an hour, so
the id token (1 h) and refresh token (30 days) are cached, encrypted, on the
account row and shared by every API instance.
- **Renewal:** the token is renewed about 10 minutes before it expires, under a
  row lock, so only one instance renews it.
- **Refused tokens:** a refused token is dropped, unless it is minutes old,
  when the credentials are the problem.

## Not confirmed yet (ask bKash at onboarding)

- The live base URL (`tokenized.pay.bka.sh` is assumed).
- How to verify the callback `signature`. It isn't needed: we never trust the
  callback.
- IPN (server push). It isn't needed: query plus the sweep cover it.
- Go-live validation, and whether callback domains or server IPs must be
  registered.

## Testing

- **Unit tests:** `payments/bkash/bkash.client.spec.ts`.
- **Simulator:** with `STOREFRONT_DEV_PAYMENTS=true`, switching bKash on in a
  shop's settings sends shoppers to the simulator, whatever the currency.
- **Real sandbox:** connect the sandbox credentials from bKash in the admin and
  test the connection.
