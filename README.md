# Payvora

[![CI](https://github.com/AlessandroCipolletti/Payvora/actions/workflows/ci.yml/badge.svg)](https://github.com/AlessandroCipolletti/Payvora/actions/workflows/ci.yml)
[![Stripe test mode](https://github.com/AlessandroCipolletti/Payvora/actions/workflows/stripe-test-mode.yml/badge.svg)](https://github.com/AlessandroCipolletti/Payvora/actions/workflows/stripe-test-mode.yml)

Open-source TypeScript SDK for plans, credits, Stripe Checkout, and agent-payable one-time purchases. The host app keeps its database, users, and product logic. Payvora creates its own tables, syncs prices to the merchant's Stripe account, and exposes the same rules over a typed API and HTTP.

There is no Payvora account, cloud, or fee. The merchant's Stripe account is the merchant of record.

## Contents

- [Install](#install)
- [Fit / not a fit](#fit--not-a-fit)
- [In production](#in-production)
- [Maintenance](#maintenance)
- [Compatibility](#compatibility)
- [Features](#features)
- [Smallest path](#smallest-path)
- [Install with an agent](#install-with-an-agent)
- [Commands](#commands)

## Install

```bash
pnpm add payvora
```

Node `>=22.13`, ESM. This repository is the source. The package is publish-ready; publishing is a maintainer action. Agents must not publish.

Public imports: `payvora/server`, `payvora/http`, `payvora/stripe`, `payvora/types`, `payvora/testing`, `payvora/manifest`, `payvora/buyer`, `payvora/mcp`. Express hosts call `expressMiddleware` from `payvora/http` before `express.json()`. Payvora does not publish Nest or Next packages.

### Local ports

`pnpm test` uses in-memory SQLite. Adopt tests against real databases when you set `PAYVORA_POSTGRES_URL` or `PAYVORA_MYSQL_URL`. `docker compose -f docker-compose.test.yml up -d` binds **`54451`** (Postgres) and **`13451`** (MySQL). Full workspace map: [`LOCAL_DEV_PORTS.md`](../LOCAL_DEV_PORTS.md).

## Fit / not a fit

**Install Payvora when** the host needs Stripe-backed plans or credit balances, one-time Checkout, guest quotes/orders for a paid result, or agent-payable fiat charges (Checkout URL, Shared Payment Token, or MPP) inside its own Node process and database.

**Do not install Payvora when** the need is crypto or stablecoin rails, a marketplace Connect payout product, a hosted billing SaaS or Payvora-managed account, a rendered paywall UI, or a claim that live Stripe network and live MPP eligibility are already proven by this package. The merchant's own Stripe account is the merchant of record. Payvora does not support Managed Payments, and Payvora does not compute tax. Feature gates (who may invite members, and similar) stay in the host.

Capability status, including every `unsupported` flag, is the source of truth: [docs/agents/capabilities.json](docs/agents/capabilities.json). Choose a feature set from the decision table in [Features](docs/features.md). Stop conditions and path choice: [docs/integration-decision-tree.md](docs/integration-decision-tree.md). Limits: [docs/limitations.md](docs/limitations.md).

<!-- production-usage:start -->
## In production

[Boostrad](https://boostrad.ai) is maintained by the same author, in live mode since 2026-12-20, on checkout, running Payvora 1.0.0, with catalog, credits, credit-reservations, credit-debt, subscriptions, auto-top-up, account-purchases, discounts, trials, and vouchers.

Payvora was extracted from Boostrad's billing code ([ADR 0002](adr/0002-boostrad-billing-as-reference.md)).

Features that are not listed have FakeStripe coverage and no production evidence ([capabilities](docs/agents/capabilities.json)).

Running Payvora in production? [Add your project](CONTRIBUTING.md).
<!-- production-usage:end -->

<!-- maintenance:start -->
## Maintenance

Status is pre-1.0. Scope is security fixes, bug fixes, and Stripe API updates. There is one maintainer, and the response is best effort. Payvora is maintained because it powers [Boostrad](https://boostrad.ai) in production. Updates after 1.0 focus on that scope.

The pinned Stripe API version is `2026-11-18.endive`. Node support is `>=22.13`.
<!-- maintenance:end -->

## Compatibility

| Requirement | Support |
| --- | --- |
| Node | `>=22.13`, ESM |
| Package | `payvora`. No Nest/Next framework packages |
| Metadata DB | `sqlite:` via optional `better-sqlite3`. `node:sqlite` is the fallback, and doctor warns when it is in use. File databases use WAL. `postgres:` / `postgresql:` need optional `pg`. `mysql:` / `mariadb:` need optional `mysql2` |
| Schema | One baseline per feature, including core. `payvora migrate` applies core and the configured features. `payvora migrate status` reports each feature baseline. Import does not migrate. `autoMigrate` defaults to false |
| Stripe API | Every request sends `Stripe-Version: 2026-11-18.endive`. `stripe.apiVersion` or `PAYVORA_STRIPE_API_VERSION` can replace it. The webhook endpoint should use that same version |
| Stripe modes | `fake` (tests/local), `test` (`sk_test_`), `live` |
| Live charges | Refused until `PAYVORA_LIVE_AUTHORIZED=true` |
| Channels | `checkout` by default. `spt` and `mpp` are opt-in. MPP needs a Stripe business profile id |
| Filevora | Not a dependency. A host may install both; table prefixes differ |
| Hosted control plane | Unsupported |
| Stripe test-mode suite | `stripeTestModeSuite` is `tested`. The [Stripe test-mode badge](https://github.com/AlessandroCipolletti/Payvora/actions/workflows/stripe-test-mode.yml) is the run that calls Stripe with a test key on every push to `main`: the API tier, the webhook CLI job, and the Checkout UI tier. Live mode and live MPP eligibility are not claimed. The MPP scenario stays skipped because Stripe does not document a test-mode challenge and receipt. Read `stripeTestMode` with `tested` and `productionUsage` in [capabilities.json](docs/agents/capabilities.json). Details: [Stripe test mode](docs/agents/stripe-test-mode.md) |
| Tax | Payvora never computes tax. Stripe Tax runs only when `stripe.tax.mode` is `stripe_tax`. Quotes keep the catalog amount and return `taxTreatment`. SPT and MPP charges are not taxed. Managed Payments is unsupported. See [Tax](docs/guides/tax.md) |

Required env names are listed in the capability manifest (`PAYVORA_DATABASE_URL`, Stripe keys/mode/channels, optional business profile, `PAYVORA_LIVE_AUTHORIZED`). Details: [docs/compatibility.md](docs/compatibility.md), [docs/configuration.md](docs/configuration.md).

## Features

Each area below ships in this package. Automated coverage status lives only in [docs/agents/capabilities.json](docs/agents/capabilities.json) (`tested` / `supported` / `unsupported`). Do not treat this README as a capability claim.

- **Catalog.** Recurring plans (monthly/yearly), one-time prices, credit packages, multi-currency price rows, starter seed, catalog sync (per plan or sync-all), and catalog admin HTTP. Host products store Payvora ids; Payvora does not invent host SKUs.
- **Credits.** Lots spent in rollover, plan, promo, trial, then top-up order. Rollover policy, spending limits, reservations, debt, vouchers, and annual monthly drips. `tryDebit`, grants, auto top-up, credit refunds, and row-level locking on Postgres/MySQL. SQLite uses immediate transactions, `better-sqlite3` by default, `node:sqlite` as a warned fallback, and WAL on file databases.
- **Owner billing.** Subscription Checkout, Customer Portal, discount codes, upgrades, scheduled downgrades, pause and resume, seats and add-ons, trials, metered overage, private plans and contracts, versioned catalogs, signed webhooks with replay safety, refunds, disputes, invoices, customer tax IDs, and admin audit APIs. The subscription lifecycle covers change, preview, cancel, reactivate, pause, resume, and early renewal.
- **Guest quotes and orders.** Quote → order → pay → receipt; sync or async fulfillment; stale Checkout retry; guest cancel when unpaid/failed; durable access token (returned once; does not expire). Services via `defineService` / `registerService`.
- **Agent and machine payments.** Shared Payment Token for guest orders, packs, and the first subscription period; MPP HTTP 402 charge challenges on the same order model; channel-conflict recovery. Renewals stay on Stripe invoices. Live enablement needs mode, channel, profile where required, and `PAYVORA_LIVE_AUTHORIZED`.
- **Ops.** CLI (`migrate`, `doctor`, `inspect`, `init`, `reconcile`, `manifest`, catalog seed/sync, buyer CLI, `worker run --register`, `mcp`), OpenAPI-shaped HTTP routes, discovery export, config validate, FakeStripe test scenarios, Nest/Next/Node recipes and init recipes.
- **Buyer surfaces.** Typed buyer client, MCP read/pay tools over stdio, and merchant-facing discovery for coding agents and runtime buyers. Server secrets stay out of buyer/MCP tool arguments.

Unsupported in the manifest today: `hostedControlPlane`, `payerWalletIssuance`, `cryptoPayments`. `stripeTestModeSuite` is `tested` for Stripe test mode. Live mode and live MPP eligibility are not claimed.

What a preset installs, including core:

- all installs 42 tables and 119 routes.
- credits-only installs 12 tables and 31 routes.
- saas installs 19 tables and 65 routes.
- saas-credits installs 22 tables and 73 routes.
- paid-api installs 21 tables and 52 routes.

## Smallest path

```ts
import { createPayvora } from 'payvora/server'

const payvora = createPayvora({
  storage: { databaseUrl: process.env.PAYVORA_DATABASE_URL! },
  features: process.env.PAYVORA_FEATURES ?? 'saas-credits',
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

Choose the preset before the first migrate. `all` installs 42 tables and 119 routes. Do not enable `all` unless the user asks. Monthly plans use `saas`. Prepaid credits use `credits-only` or `saas-credits`. Agent-paid APIs use `paid-api`. `payvora init` with no `--preset` or `--features` throws `FEATURES_NOT_CONFIGURED`. `payvora inspect` sets `warning` when it suggests `all` only because the host files do not name a product. That suggestion is not a set to install. The registry is [Features](docs/features.md).

1. Read [llms.txt](llms.txt) (navigation index; not a capability claim). The preset decision is the first section.
2. Read [capabilities.json](docs/agents/capabilities.json), then set `PAYVORA_FEATURES` or `features` from `payvora features list --json` and [Features](docs/features.md). Do not enable `all` unless the user asks.
3. Greenfield: [quickstart](docs/quickstart.md). Existing app with users/DB: [host integration](docs/agents/host-integration.md).
4. `payvora inspect` → `payvora init --preset <name> --recipe nest|next|node`. Show the tables and routes before migrating. On a database that already has data, show `payvora features enable <id> --plan` before `--apply`. Then `payvora migrate` and `payvora doctor`.
5. Follow a recipe under `docs/recipes/`. Later cutover: [docs/agents/cutover-checklist.md](docs/agents/cutover-checklist.md).

Payvora does not depend on Filevora; both can be installed in one project. See [docs/agents/coexistence-filevora.md](docs/agents/coexistence-filevora.md).

Maintainers publish with `pnpm release` ([docs/releasing.md](docs/releasing.md)). Agents must not publish.

## Commands

```bash
pnpm install
pnpm run ci
node packages/payvora/bin/payvora.js info --json
pnpm release:dry patch
pnpm release patch
pnpm release rc
```

`pnpm run ci` typechecks and lints. Husky pre-commit runs that script. `pnpm run verify` adds the package tests and release-script tests. `pnpm release` is the maintainer publish. Agents must not run it.
