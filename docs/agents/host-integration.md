# Host integration

Choose the preset in [Features](../features.md), then read `docs/agents/presets/<name>.md` before this page and before the first migrate. Pass that preset as a literal `features` value to `createPayvora`. This page walks the full surface. Its sample must use the preset the user needs. Do not default `features` to `all` unless the user asked for every feature. `all` installs 18 selectable features, 42 tables, and 119 routes. Disabling a feature later never drops a table. Skip sections the chosen preset does not include. Shared payment tokens, MPP, credit drips, clawback, and catalog cohorts are not in `saas`, `credits-only`, or `saas-credits`. `paid-api` includes the agent payment channels and does not include drips, clawback, or cohorts. Show `payvora features enable <id> --plan` before `--apply` when the database already has data.

Payvora runs inside an existing Node application. The host owns accounts, authentication, and product behavior. Payvora owns prices, subscriptions, credits, orders, and Stripe calls.

## 1. Database

Set `PAYVORA_DATABASE_URL` to the host database, or pass `storage.databaseUrl` to `createPayvora`. Supported schemes:

- `sqlite:./payvora.sqlite` or `sqlite::memory:` for tests
- `postgres://` or `postgresql://` when the optional `pg` package is installed
- `mysql://` or `mariadb://` when the optional `mysql2` package is installed

Call `payvora.migrate()` or `payvora migrate` once per deploy. Importing the package does not change schema. Tables are prefixed `payvora_`. Keep host tables separate. Store `planId`, `packageId`, and `oneTimePriceId` on the host product row and join them to `payvora_payment_logs`. Payvora does not list host products. `payvora catalog seed --starter` and `POST /v1/admin/catalog/...` manage Payvora prices only. The full-surface demo is [Quickstart](../quickstart.md). Follow it only when the preset is `all`. Express uses `expressMiddleware` from `payvora/http` before any JSON parser. Nest and Next mounts are in [Express and Nest](../guides/express-nest.md) and [Next.js App Router](../guides/next-app-router.md). Copy `host.snippet.ts` from the matching example. The `run.ts`, `server.ts`, and `main.ts` files are in-repo runners. Join host products to `payvora_payment_logs` as described in [Cutover](cutover-checklist.md).

## 2. Stripe

Pass the merchant's secret key and webhook signing secret. Use `mode: 'fake'` in tests and local demos. Use `mode: 'test'` with `sk_test_` keys for Stripe test mode. Live mode throws `LIVE_MODE_NOT_AUTHORIZED` until `liveAuthorized: true` or `PAYVORA_LIVE_AUTHORIZED=true`.

Channels default to Checkout. Add `spt` when the host wants direct shared payment tokens. Add `mpp` only after the Stripe account has a business profile id (`profile_...`, not `acct_...`).

A trial SetupIntent follows the payment methods enabled in the Stripe Dashboard unless the host passes `allowedPaymentMethodTypes` to `trials.createSetupIntent` or `stripe.createSetupIntent`. Pass `['card']` to keep that form on cards, or a wider list such as `['card', 'sepa_debit']` when the product should offer those methods. The host owns that choice. Payvora does not hard-code a method list. See [Trials](../guides/trials.md).

Mount `POST /internal/webhooks/stripe` with the raw request body. On Express, `expressMiddleware` reads that body before `express.json()`. The HTTP adapter reads `stripe-signature` and verifies it before any credit grant.

## 3. Process API

```ts
import { createPayvora } from 'payvora/server'
import { createPayvoraHandler } from 'payvora/http'

const payvora = createPayvora({
  storage: { databaseUrl: process.env.PAYVORA_DATABASE_URL! },
  features: process.env.PAYVORA_FEATURES!,
  stripe: {
    secretKey: process.env.PAYVORA_STRIPE_SECRET_KEY,
    webhookSecret: process.env.PAYVORA_STRIPE_WEBHOOK_SECRET,
    mode: 'test',
    channels: ['checkout'],
  },
})
await payvora.migrate()

const handler = createPayvoraHandler({
  payvora,
  authenticate: async (request) => {
    const accountId = await hostAccountId(request)
    return accountId ? { accountId, isOwner: true } : null
  },
})
```

Owner routes (checkout, debit, portal, subscription changes) require `isOwner` or `isAdmin`. Members can be denied. Payvora does not read your session cookie format.

When the host decides a user action spent credits, call:

```ts
await payvora.credits.tryDebit({
  accountId,
  amount: 40,
  reason: 'image.generate',
  idempotencyKey: jobId,
})
```

Use `tryDebitWithAutoTopUp` when a shortfall should buy whole top-up packs from the active plan. Both calls are idempotent on `idempotencyKey`.

Payment, audit, discount, service, and order results are named types from `payvora/types`. Read [Typed results](types.md) before annotating those calls. Do not query `payvora_*` tables for the same rows.

## 4. Catalog

Admin code in the host calls `catalog.upsertPlan`, `catalog.upsertPlanPrice`, `catalog.upsertCreditPackage`, `catalog.upsertCreditPackagePrice`, `catalog.upsertOneTimePrice`, `catalog.upsertOneTimeCurrency`, and `catalog.syncAll`. Public clients should read `catalog.listPublicPlans()`, which returns only active plans whose monthly and yearly Stripe prices exist.

The plan's primary currency stores three amounts:

- full monthly list
- discounted monthly charge
- annual per-month display (the yearly Stripe price is that figure times 12)

Another currency is a child row from `upsertPlanPrice`, `upsertCreditPackagePrice`, or `upsertOneTimeCurrency`. One-time `creditsGranted` is the value on the charged currency. A missing currency returns `CURRENCY_NOT_AVAILABLE`. `syncAll` creates one Stripe price per active row. Public lists omit a row that has no Stripe price.

`creditsPerPeriod` is the monthly credit grant. Yearly checkout grants `creditsPerPeriod * 12`. Automatic top-up charges the primary-currency top-up price.

## 5. Discounts, portal, and subscription changes

Admin calls (`isAdmin`) manage discount codes: upsert, sync to a Stripe coupon and promotion code, deactivate, and list redemptions. Public `POST /v1/discounts/validate` checks a code before Checkout. Subscription Checkout always asks Stripe to collect a payment method, including a 100% first invoice.

Owners open the Customer Portal with `POST /v1/portal`. `subscriptions.change` upgrades immediately (no proration, cycle restarts, full credit grant on the paid invoice) or schedules a downgrade with a Stripe subscription schedule. Entitlements stay on the current plan until the period ends. `payvora reconcile --apply` applies due downgrades. Cancel with `subscriptions.cancelScheduledDowngrade` when one is pending. If the account has no Stripe subscription, `change` returns a Checkout URL instead.

`GET /v1/accounts/:id` includes `pendingDowngradePlanId` and `pendingDowngradePlanName`.

Admin list routes (`/v1/admin/accounts`, `/payments`, `/audit`, `/discounts`) support `q`, `cursor`, and `limit`. `POST /v1/admin/credits/grant` adds credits and writes an audit row.

## 6. Guest and agent buyers

`registerService` publishes a paid capability. `quotes.create` takes `serviceId` or `oneTimePriceId`, not both. It freezes `amountTotalMinor` for the quote TTL (`quoteTtlSeconds`, default 15 minutes). A later price change does not change an existing quote. Expired quotes return `QUOTE_EXPIRED`. A second order for the same quote returns `QUOTE_CONSUMED`.

The HTTP adapter attaches `accountId` to a quote only when the request has an `Authorization` header and `authenticate` returns an owner or admin. A guest catalog quote omits that header. With an account, a paid one-time price grants that currency's `creditsGranted`.

`orders.create` returns an access token once. The token has no expiry. The same idempotency key does not return the token again. A reused key with a different quote returns `IDEMPOTENCY_CONFLICT`. `POST /v1/orders/{id}/cancel` cancels an unpaid or failed order that is not processing.

Pay with Checkout. The session URL stored on the attempt is the URL Stripe returned. The same idempotency key, or another key while that attempt is still fresh, returns that URL and does not open a second session. `payvora reconcile --apply` expires an `attempting` Checkout attempt with no PaymentIntent after 15 minutes and expires the Stripe Checkout Session, so that URL can no longer be paid. A new idempotency key can then start another Checkout session. A paid order ignores further Checkout calls.

`order.paid` is written when payment is recorded. Sync fulfillment then succeeds or fails. Async fulfillment stays queued until the host calls `fulfillment.runOnce` in a process that registered the handler, or `payvora worker run --register <module>`. Without `--register` the CLI does not claim jobs. The guest result is available only after fulfillment succeeds. See [Guest orders](../guides/guest-orders.md).

Account plans and credit packages use `purchases.paySubscription` and `purchases.payCreditPackage`, or `POST /v1/accounts/{accountId}/purchases/subscription` and `.../credit-package`. The path `accountId` must match the authenticated owner. Checkout is the default channel. SPT and MPP pay the first period only after the host adds those channels. Stripe invoices renewals.

`payvora/buyer` is an HTTP client for that merchant API, including `paySpt` and `payMpp`. `payvora/mcp` exposes read and checkout tools. It does not accept card numbers, shared payment tokens, or Payment credentials as tool arguments. `pay_order` returns a Checkout URL.

Direct SPT confirms one PaymentIntent under the order lock. A pending outcome stays on that attempt until a retry succeeds or fails. MPP returns HTTP 402 and `WWW-Authenticate: Payment` until the buyer sends `Authorization: Payment`. One open challenge is reused. An expired challenge is replaced on the next request that has no credential. See [Direct SPT](../guides/direct-spt.md) and [MPP](../guides/mpp.md).

## 7. Checks

`payvora doctor --json` reports migration, Stripe config, the pinned API version, webhook secret, the live-mode gate, configured channels, the SQLite driver, and a redacted config summary. A stored webhook from another API version is a warning. `node:sqlite` is a warning. MPP without a business profile is a warning. File databases use WAL. `payvora init --preset <name> --json` prints a plan and writes nothing. Without `--preset` or `--features` it throws `FEATURES_NOT_CONFIGURED`. `payvora init --preset <name> --apply` writes example files when they are absent, then seeds the starter catalog. `--force` overwrites the files. `payvora reconcile --apply` applies downgrades whose period has ended, expires `attempting` payment attempts older than 15 minutes that have no PaymentIntent, and expires those Stripe Checkout Sessions. A `processing` attempt with a PaymentIntent is retrieved from Stripe: a succeeded intent settles the order, a terminal failure releases the channel, and a still-processing intent is reported. A processing account pack or subscription purchase is settled or released the same way.

`payvora buy` calls the merchant guest API. `payvora mcp` serves Checkout-only pay tools on stdio. See [Buyer](buyer.md), [MCP](mcp.md), and [recipes](../recipes/owner-billing.md).

## 8. Customer terms

Payvora does not ship terms of service. The host is the seller. Example topics for each enabled feature, including an explicit statement that the examples are not legal advice and that Payvora accepts no legal responsibility for them, are in [Example terms by feature](../guides/terms-examples/README.md). Copy only the files for features the host actually enables. A lawyer must review the host's terms before they go live.

## 9. Another host, including one that also uses Filevora

A future Boostrad or Paddle cutover is a separate project. Follow [cutover checklist](cutover-checklist.md). Payvora does not depend on Filevora. The same process may install both; see [coexistence](coexistence-filevora.md).
