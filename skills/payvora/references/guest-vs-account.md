# Guest vs account

`accountId` comes from the host `authenticate` callback. Payvora does not create users.

| Product | Who can buy |
| --- | --- |
| Plan | Account. `GUEST_NOT_ALLOWED` / `ACCOUNT_REQUIRED` otherwise |
| Credit package | Account with an active renewing subscription |
| One-time catalog price | Guest, or an account when the host sets `accountId` on the quote |
| `defineService` | Guest |

A guest order returns `accessToken` once. The token has no TTL and can download the result again. Persist the first response. A replay of the same idempotency key does not return the token.

Cancel is allowed for `unpaid` or `failed` when no payment is processing. Paid and processing orders return `ORDER_NOT_CANCELABLE`.

Account pack and subscription purchases call `purchases.payCreditPackage` and `purchases.paySubscription`. One open purchase per account is allowed. A second open purchase returns `CHANNEL_CONFLICT`. Checkout, SPT, and MPP can pay the first period. Stripe invoices renewals. Do not send a new shared payment token for a renewal.

Catalog credits on a one-time price are granted only when the quote has an `accountId` and that currency row's `creditsGranted` is greater than zero.
