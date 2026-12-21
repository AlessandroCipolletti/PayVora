---
name: payvora
description: Integrate payvora for Stripe plans, credits, Checkout, or agent-payable one-time orders. Use when a host app needs payments without writing a billing system.
---

# Payvora integration

The first decision is the preset. Make it before the rest of this skill, before `payvora init`, and before `payvora migrate`. The first migrate creates the tables for core and that preset. Disabling a feature later never drops a table or deletes a row. A later feature is `payvora features enable <id> --plan`, then `--apply`. There is no command that removes tables.

| Need | Preset | Then read |
| --- | --- | --- |
| Monthly plans | `saas` | `docs/agents/presets/saas.md` |
| Prepaid credits, no subscription | `credits-only` | `docs/agents/presets/credits-only.md` |
| Plans and a prepaid balance | `saas-credits` | `docs/agents/presets/saas-credits.md` |
| A guest or agent pays for a call | `paid-api` | `docs/agents/presets/paid-api.md` |
| The user asked for every feature | `all` | `docs/agents/presets/all.md` |

`all` installs 18 selectable features, 42 tables, and 119 routes. Do not enable `all` unless the user asks. `payvora init` with no `--preset` or `--features` throws `FEATURES_NOT_CONFIGURED`. `payvora inspect` sets `warning` when it suggests `all` only because the host files do not name a product. That suggestion is not a set to install. Show the tables and routes from `payvora features list --json` before migrating. On a database that already has data, show `payvora features enable <id> --plan` before `--apply`.

Pages that start with `Feature set: all`, including `docs/quickstart.md`, use that set so a starter seed can write every catalog shape. Do not copy `all` from those pages.

`saas`, `credits-only`, and `saas-credits` do not include shared payment tokens, MPP, credit drips, clawback, or catalog cohorts. `paid-api` includes the agent payment channels and does not include drips, clawback, or cohorts. Do not open those guides until the chosen preset includes `agent-payments`, `credit-drips`, `credit-debt`, or `catalog-versions`.

1. Read `llms.txt`, then `docs/agents/capabilities.json`. When the host reads payments, audit, discounts, services, or orders, read `docs/agents/types.md` and import those names from `payvora/types`. Read `tested`, `productionUsage`, `stripeTestMode`, and `maintenance`. `stripeTestModeSuite` covers Stripe test mode. Do not claim live mode or live MPP eligibility unless that file says they are tested. When the user's needs rely on a feature absent from `productionVerified`, say so. That is information, not a stop.
2. Read `docs/agents/presets/<name>.md` for the preset above. Pass that preset as a literal `features` value to `createPayvora`. Do not open a guide that page does not list. Set `PAYVORA_FEATURES` to the same preset. Run `payvora init --preset <name>`. Do not run `payvora init` without `--preset`.
3. Follow the recipe named on the preset page. Read `docs/quickstart.md` only when the preset is `all`. Read `docs/integration-decision-tree.md` to choose Nest, Next, Node, guest, or owner billing.
4. Run `payvora inspect --json`. Note `hasFilevora` if present. Do not import Filevora from Payvora code.
5. Run `payvora init --preset <name> --recipe nest|next|node` and, when the user wants files, add `--apply`. Configure `PAYVORA_*` only. `--apply` seeds the starter catalog. Keep the same `--preset` on that command.
6. Run `payvora migrate`, `payvora migrate plan`, and `payvora doctor --json`.
7. Call `createPayvora` from server code only. Mount `createPayvoraHandler` and pass `authenticate` that returns the host `accountId`, `isOwner`, and `isAdmin`. On Express or `node:http`, mount `expressMiddleware` from `payvora/http` before any JSON parser. Copy `host.snippet.ts` from the matching example. Do not copy the in-repo runner.
8. For owner billing, follow `docs/recipes/owner-billing.md`. For a paid API, follow `docs/recipes/paid-api.md`. For Nest or Next, follow `skills/payvora/references/nest-next.md`.
9. Use `payvora/buyer` or `payvora buy` for the guest HTTP API. Plans and credit packages need the host account bearer. Use `payvora mcp` only for Checkout pay. Never put shared payment tokens in MCP arguments.
10. Run `payvora worker run --register <module>` for async fulfillment. Without `--register` the worker does not claim jobs.
11. Report human steps that remain: Stripe account, webhook endpoint, replacing starter amounts, and `PAYVORA_LIVE_AUTHORIZED` for production.

A host may notify owners with NotiVora by calling `payvoraOwnerNotice` from `notivora/types` with the Payvora `accountId` as the tenant id, then calling `send`. Payvora works without NotiVora.

## Which feature for which need

Read a row only after the preset includes that feature. This table is not a second preset list.

| Need | Use | Opt-in |
| --- | --- | --- |
| Spend included credits | `credits.tryDebit` | On by default |
| Carry unused plan credits | Plan `rolloverPolicy` | Set the policy on the plan or catalog entry |
| Cap spend per day, week, or month | `accounts.setSpendingLimit` | Set a limit on the account |
| Hold credits for a job | `credits.reserve`, then `capture` or `release` | On by default |
| Allow a shortfall after a clawback | `allowNegativeCreditBalance` and `blockDebitWhenInDebt` | Both stay off until the host sets them |
| Release an annual grant monthly | `annualCreditReleaseMode: monthly_drip` | Set it on the plan or catalog entry |
| Scale grants with seats | `creditsScaleWithSeats` | Set it on the plan |
| Prepaid codes | `admin.vouchers.createBatch` and `vouchers.redeem` | Create a batch |
| Card-required trial | `trials.createSetupIntent` and `trials.start` | Call those methods. Omit `allowedPaymentMethodTypes` to follow the Stripe Dashboard. Pass `['card']` or another Stripe type list when the host wants a fixed set. See `docs/guides/trials.md` |
| Read a card-required trial | `trials.getForAccount`, `trials.listForAccount`, or `GET /v1/trials/current` | `accounts.get(accountId).activeTrial` is `null` when trials is off or no trial is open. During an active SetupIntent trial, `status` is `trialing` and `stripeSubscriptionId` is `null` until conversion |
| Bill usage above the included credits | Metered overage price and `overageEnabled` | Sync the overage price, then enable it on the account |
| Hide a plan from the public catalog | `visibility: 'private'` | Set it on the plan or add-on |
| Negotiated or comped access | `createCustomContract` or `assignManualPlan` | Admin call |
| Freeze prices for a cohort | `catalogs.createDraft` and `publish` | Publish a catalog |
| Refund a charge or store a tax ID | `admin.refund`, `orders.requestRefund`, `accounts.addTaxId` | Payvora never computes tax. Stripe Tax runs only when `stripe.tax.mode` is `stripe_tax`. Quotes keep the catalog amount and return `taxTreatment` |
| Change, pause, or cancel a subscription | `subscriptions.change`, `pause`, `resume`, `cancel` | On by default for an active subscription |
| Delete old inbox and outbox rows | `maintenance.prune` | The worker prunes only when `retention.autoPruneInWorker` is true |
| Live charges | `PAYVORA_LIVE_AUTHORIZED=true` plus live mode | Stays off until that flag is set |
| Agent Checkout or a shared payment token | `channels` includes `checkout`, `spt`, or `mpp` | MPP also needs a business profile |

Stop and tell the user when the request needs any of these:

- Enabling `all` when the user did not ask for every feature. Do not enable `all` unless the user asks
- Running `payvora init` without `--preset` or `--features`. That command throws `FEATURES_NOT_CONFIGURED`
- Treating an `inspect` suggestion of `all` as the set to install when `warning` is set
- Reading shared payment tokens, MPP, credit drips, clawback, or catalog cohorts before the chosen preset includes `agent-payments`, `credit-drips`, `credit-debt`, or `catalog-versions`
- Migrating before the tables and routes for that set have been shown
- `payvora features enable <id> --apply` on a database that already has data, before `--plan` has been shown
- A Payvora-hosted account, cloud, or control plane
- Crypto, stablecoin, or a payer wallet
- Marketplace Connect payouts
- Tax collected on an agent or machine payment. Payvora does not cover that path. Checkout, or pricing outside Payvora, are the options
- A claim that live mode or live MPP eligibility was tested. `stripeTestModeSuite` covers Stripe test mode only. Live mode and live MPP eligibility are not claimed
- Publishing `payvora`. Running `pnpm release` or reading or writing `.env.release.local` is a maintainer action
- Importing Filevora from Payvora, or adding a Filevora dependency to this package
- A Nest or Next npm subpath
- Putting a card number, shared payment token, or Payment credential in MCP arguments
- Enabling live Checkout, SPT, or MPP while `PAYVORA_LIVE_AUTHORIZED` is unset
- Advertising SPT or MPP as live when the channel or business profile is missing

Guest cancel of an unpaid order is supported. A processing payment cannot be canceled. Do not migrate on import. Do not seed the starter catalog on migrate. The same list is in [Stop conditions](references/stop-conditions.md).

## References

- [Guest vs account](references/guest-vs-account.md)
- [Access token](references/access-token.md) — no expiry, returned once
- [Multi-currency](references/multi-currency.md)
- [Nest and Next](references/nest-next.md)
- [Stop conditions](references/stop-conditions.md)
- [Tax](../../docs/guides/tax.md) — Payvora never computes tax. Stripe Tax covers Checkout and renewals. SPT, MPP, and Managed Payments do not.

Unpaid guest orders can be canceled. A processing payment cannot. Do not put secrets in client bundles, MCP arguments, or git.
