# Guest orders

A guest buys one paid service call. The host registers the service, Payvora freezes a quote, and Checkout collects the payment. Fulfillment runs only after the webhook marks the order paid.

## Register

`registerService` stores the service id, input schema, price, and fulfillment mode.

- `pricing.type: 'fixed'` uses `amountMinor`
- `pricing.type: 'dynamic'` calls `quote(input)` once. The returned total is stored on the quote. Changing the callback later does not change that quote
- A thrown quote callback becomes `PayvoraError`
- `fulfillment.mode` is `sync` or `async`

## Quote and order

`POST /v1/quotes` or `quotes.create` checks the input and budget. Quotes expire after `quoteTtlSeconds` (default 900). An expired quote returns `QUOTE_EXPIRED`.

`POST /v1/orders` requires `Idempotency-Key`. The response includes `accessToken` once. The same key returns the order without the token. The same key with a different quote returns `IDEMPOTENCY_CONFLICT`. A second order for a quote returns `QUOTE_CONSUMED`.

Send the token as `Authorization: Bearer` on later order routes. A wrong token is `ORDER_NOT_FOUND`.

## Checkout

`POST /v1/orders/:id/pay/checkout` with `successUrl` and `cancelUrl`. Payvora stores the Checkout session id and the URL Stripe returned.

While that attempt is fresh, another pay call returns the same URL and does not create a second session. After the order is paid, further Checkout calls return `alreadyPaid`.

`payvora reconcile --apply` sets `attempting` attempts with no PaymentIntent that are still open after 15 minutes to `expired` and expires the Stripe Checkout Session, so the old URL can no longer be paid. A `processing` attempt with a PaymentIntent is retrieved from Stripe. A succeeded intent settles the order. A terminal failure releases the channel so another payment can start. A still-processing intent is reported and left in place. A dry run reports the stale attempt and leaves the session open. `POST /v1/orders/{id}/cancel` cancels an unpaid or failed order that is not processing and expires an open Checkout session. `GET /v1/orders/{id}/receipt` returns the amount, currency, channel, and provider ids. The access token stays valid, so a fulfilled result can be downloaded again. A refund accepts `amountMinor` up to the amount still collected.

## Tax

Checkout for a guest order is covered when `stripe.tax.mode` is `stripe_tax`. The quote keeps the catalog amount and returns `taxTreatment`. The order and the receipt store the Checkout breakdown after payment. An SPT or MPP payment of the same order is a final amount with no tax added. See [Tax](tax.md).

## Fulfillment

The `checkout.session.completed` webhook sets `paymentStatus` to `paid`, sets `orderStatus` to `paid`, and writes `order.paid` once. A failed handler does not remove that event. A repeated webhook does not run fulfillment again.

Sync mode runs the handler immediately. `orderStatus` becomes `fulfilled` or `failed`.

Async mode leaves `fulfillmentStatus` as `queued`. The host process that registered the handler calls `fulfillment.runOnce`, or `payvora worker run --register <module>` after that module calls `registerService`. Without `--register` the CLI does not claim jobs. The call runs only when the order is paid, and only one worker can claim the job. If the handler is not registered in that process, the job fails with `HANDLER_NOT_REGISTERED`.

`GET /v1/orders/:id/result` returns the result only when `fulfillmentStatus` is `succeeded`. Otherwise it returns `RESULT_NOT_READY`. `GET /v1/orders/:id` hides `result` until then.

## States

| When | paymentStatus | fulfillmentStatus | orderStatus |
| --- | --- | --- | --- |
| Order created | unpaid | not_started | open |
| Payment recorded, async | paid | queued | paid |
| Sync or async success | paid | succeeded | fulfilled |
| Fulfillment failed | paid | failed | failed |
| Refund | refunded | unchanged | closed |
