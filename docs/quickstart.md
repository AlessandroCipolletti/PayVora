# Quickstart

Feature set: all

This is the shortest path from an empty database to a plan, a credit package, and a one-time price. It uses `all` because the starter seed writes a plan, a pack, a one-time price, a top-up price, and a service. An integrating agent chooses a smaller preset from [Features](features.md) before the first migrate and does not copy `PAYVORA_FEATURES=all` from this page. Use `fake` until a human turns on live mode. Replace the starter amounts before any live charge.

## 1. Environment

Node `>=22.13`.

```bash
pnpm add payvora
```

```bash
export PAYVORA_FEATURES=all
export PAYVORA_DATABASE_URL=sqlite:./payvora.sqlite
export PAYVORA_STRIPE_SECRET_KEY=sk_test_replace_me
export PAYVORA_STRIPE_WEBHOOK_SECRET=whsec_replace_me
export PAYVORA_STRIPE_MODE=fake
```

Postgres needs the optional `pg` package. MySQL or MariaDB needs the optional `mysql2` package. Leave `PAYVORA_LIVE_AUTHORIZED` unset.

## 2. Migrate and seed

```bash
payvora migrate
payvora catalog seed --starter
payvora doctor --json
```

`payvora init --preset all --apply` writes a host example and seeds the same catalog. Without `--preset` or `--features`, init throws `FEATURES_NOT_CONFIGURED`. The seed creates a placeholder plan, credit package, one-time price, and example service. It does not run on import or on migrate alone.

## 3. Mount

```ts
import { createPayvora, seedStarterCatalog } from 'payvora/server'
import { createPayvoraHandler } from 'payvora/http'

const payvora = createPayvora({
  storage: { databaseUrl: process.env.PAYVORA_DATABASE_URL! },
  features: process.env.PAYVORA_FEATURES ?? 'all',
  stripe: {
    mode: 'fake',
    secretKey: process.env.PAYVORA_STRIPE_SECRET_KEY,
    webhookSecret: process.env.PAYVORA_STRIPE_WEBHOOK_SECRET,
    channels: ['checkout'],
  },
})
await payvora.migrate()
await seedStarterCatalog(payvora)

const handler = createPayvoraHandler({
  payvora,
  authenticate: async (request) => {
    const accountId = request.headers.get('x-account-id')
    if (!accountId) return null
    return { accountId, isOwner: true, isAdmin: request.headers.get('x-admin') === '1' }
  },
})
```

Keep `POST /internal/webhooks/stripe` on the raw body. On Express, mount `expressMiddleware` from `payvora/http` before `express.json()`. Point Stripe at that path before test or live mode.

## 4. Three buyer paths

**Human, signed in.** Send the host session so `authenticate` returns `accountId` and `isOwner`. `POST /v1/checkout/subscription` uses that principal. A JSON `accountId` does not replace it. Credits land when `checkout.session.completed` is handled. A credit package Checkout is allowed after that plan is active and renewing.

**Guest.** `POST /v1/quotes` with `oneTimePriceId` or `serviceId`, and no `Authorization` header, then `POST /v1/orders`. Save `accessToken` from the first order response. It has no expiry. Pay with `POST /v1/orders/{orderId}/pay/checkout`. Read the result with the same token after fulfillment succeeds. An `Authorization` header on the quote attaches the owner `accountId`, and a paid one-time price can then grant that currency's credits.

**Account purchase.** `POST /v1/accounts/{accountId}/purchases/subscription` and `.../purchases/credit-package` use the same authenticated owner. Checkout is the default. After the host adds `spt` or `mpp`, those routes can charge the first period. Stripe invoices later periods. Agents do not send a new shared payment token for a renewal.

MCP `pay_order` returns a Checkout URL only. It does not accept a shared payment token or a Payment credential.

Async `defineService` jobs stay queued until `payvora worker run --register ./payvora.services.js` loads the handlers. Without `--register` the worker does not claim jobs.

See [Minimal setup](guides/minimal-setup.md), [Guest vs account](../skills/payvora/references/guest-vs-account.md), and [Decision tree](integration-decision-tree.md).
