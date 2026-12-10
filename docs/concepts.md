# Concepts

Payvora is a library inside the host process. The host owns users, sessions, product pages, and feature gates. Payvora owns prices, credits, orders, and Stripe calls. There is no Payvora account and no hosted control plane.

## Account

`accountId` is the host's billing subject. The host `authenticate` callback returns it, plus `isOwner` and `isAdmin`. Payvora does not invent users and does not read the host session cookie.

Plans and credit packages require that account. A one-time catalog price and a `defineService` order may be bought as a guest.

## Catalog and services

A plan, a credit package, and a one-time offer are catalog rows. Each has a price per currency. `catalog.syncAll` creates a Stripe price for each synced row. The host stores `planId`, `packageId`, and `oneTimePriceId` on its own product rows. Payvora does not list host products.

A service is a paid call registered with `registerService`. Its price is fixed or quoted. Fulfillment is sync in the webhook process, or async through a worker that loads the same handlers.

The starter seed is opt-in (`catalog seed --starter` or `init --apply`). Amounts are placeholders.

## Payment channels

Checkout is the default. Shared payment tokens and MPP are off until `channels` includes them. MPP also needs a Stripe business profile id. `enabledLive` stays false until live mode, the channel, that profile where required, and `PAYVORA_LIVE_AUTHORIZED=true` all agree.

A shared payment token or MPP charge can pay a guest order, a credit package, or the first subscription period. Renewals are Stripe invoices.

One open payment at a time. A second attempt while another is open returns `CHANNEL_CONFLICT`.

## Guest access token

`orders.create` returns `accessToken` once. Later calls with the same idempotency key do not return it again. The token does not expire. Send it as `Authorization: Bearer` on order status, result, pay, cancel, receipt, and refund routes. A wrong token is `ORDER_NOT_FOUND`.

Cancel is allowed when the order is unpaid or failed and no payment is processing. A paid or processing order returns `ORDER_NOT_CANCELABLE`.

## Money and credits

Amounts are minor units. A missing currency on an offer returns `CURRENCY_NOT_AVAILABLE`. A row that exists but has no Stripe price returns `PRICE_NOT_FOUND` when a charge needs that price. A one-time Checkout grants the `creditsGranted` value on the charged currency row, and only when the quote has an `accountId`.

Included plan credits land from the paid invoice webhook. `credits.tryDebit` spends them. A host can reserve credits before a long job, capture the actual cost, or release the hold. Annual plans can release that allowance month by month. Credit debt is recorded only when `allowNegativeCreditBalance` is on. Auto top-up uses the plan's primary-currency top-up price. Seat counts and recurring add-ons stay at one seat and no add-ons unless the host sets them. The host owns who occupies a seat.

## Fulfillment and webhooks

Credits and order fulfillment run from the signed webhook, not from the browser return URL. `order.paid` is written once when a guest order is paid. Async jobs are claimed only by a process that has registered the handler.

Payvora never computes tax. Stripe Tax runs only when `stripe.tax.mode` is `stripe_tax`. Quotes keep the catalog amount and return `taxTreatment`. SPT and MPP charges, including guest orders, credit packs, and the first subscription period, are not taxed. Renewals after that first period are taxed. Managed Payments is unsupported. See [Tax](guides/tax.md).
