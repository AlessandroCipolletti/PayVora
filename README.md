# Payvora

Open-source TypeScript SDK for plans, credits, Stripe Checkout, and agent-payable one-time purchases. The host app keeps its database, users, and product logic. Payvora creates its own tables, syncs prices to the merchant's Stripe account, and exposes the same rules over a typed API and HTTP.

There is no Payvora account, cloud, or fee.

## Install

```bash
pnpm add payvora
```

Node `>=22.13`. This repository is the source. The package is publish-ready; publishing is a maintainer action.

## What it covers

- Recurring plans with monthly and yearly prices, plus one-time prices
- Included credits, extra credit packages, auto top-up, debit, and credit refunds
- Stripe product/price sync, Checkout, Customer Portal, and signed webhooks
- Discount codes, upgrades, and scheduled downgrades
- Guest quotes and orders for a paid result, with sync or async fulfillment
- Shared Payment Token and Machine Payments Protocol charge challenges on the same order
- CLI, buyer client, and MCP tools for coding agents and runtime buyers

Live Stripe network behavior and live MPP eligibility are not claimed until a merchant verifies them. Tests use an in-memory Stripe double. See [docs/agents/capabilities.json](docs/agents/capabilities.json).

## Smallest path

```ts
import { createPayvora } from 'payvora/server'

const payvora = createPayvora({
  storage: { databaseUrl: process.env.PAYVORA_DATABASE_URL! },
  stripe: {
    mode: 'fake',
    secretKey: 'sk_test_replace_me',
    webhookSecret: process.env.PAYVORA_STRIPE_WEBHOOK_SECRET,
    channels: ['checkout'],
  },
})

await payvora.migrate()
const plan = await payvora.catalog.upsertPlan({
  slug: 'starter',
  name: 'Starter',
  creditsPerPeriod: 1000,
  fullMonthlyListAmountCents: 3900,
  discountedMonthlyAmountCents: 2900,
  annualDisplayMonthlyAmountCents: 1900,
})
await payvora.catalog.syncPlan(plan.id)
await payvora.credits.tryDebit({
  accountId: 'acct_123',
  amount: 10,
  reason: 'generation',
  idempotencyKey: 'gen_123',
})
```

Debit throws `ACCOUNT_NOT_FOUND` until a subscription checkout has created the account, or until `credits.grant` / `admin.grantCredits` seeds one.

Read [docs/quickstart.md](docs/quickstart.md) for env, migrate, seed, and the three buyer paths. Read [docs/agents/host-integration.md](docs/agents/host-integration.md) before wiring this into an existing app. Coding agents should start at [llms.txt](llms.txt) and [skills/payvora/SKILL.md](skills/payvora/SKILL.md). Reference pages are under [docs/reference](docs/reference/sdk-api.md).

## Install with an agent

`llms.txt` → [quickstart](docs/quickstart.md) → `payvora inspect` → `payvora init --recipe nest|next|node` → `payvora migrate` → `payvora doctor` → a recipe under `docs/recipes/`. A later host cutover is described in [docs/agents/cutover-checklist.md](docs/agents/cutover-checklist.md). Payvora does not depend on Filevora; both can be installed in one project. See [docs/agents/coexistence-filevora.md](docs/agents/coexistence-filevora.md).

Publishing steps for maintainers are in [docs/releasing.md](docs/releasing.md). Agents must not publish.

## Commands

```bash
pnpm install
pnpm run ci
node packages/payvora/bin/payvora.js info --json
```

`pnpm run ci` typechecks, lints, and runs the package tests. Agents must not publish the package.
