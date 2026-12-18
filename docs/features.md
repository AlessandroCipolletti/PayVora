# Features

Choose one preset before the first `payvora migrate` and before `payvora init`. `payvora init` with no `--preset` or `--features` throws `FEATURES_NOT_CONFIGURED`. The first migrate creates the tables for core and that preset. Disabling a feature later never drops a table or deletes rows. A later feature is `payvora features enable <id> --plan`, then `--apply`. There is no command that removes tables.

`all` installs 18 selectable features, 42 tables, and 119 routes. Use it only when the caller asks for every feature. `payvora inspect` sets `warning` when it suggests `all` because the host files do not name a product. That suggestion is not a set to install.

Selection is runtime, and the import stays `payvora/server`. A literal `features` value passed to `createPayvora` narrows the client type to core and that selection. A string from the environment stays the full client. Core is always on and is not a selectable feature. Tax stays `stripe.tax` and is not a feature. Shared columns stay on core tables. Disabling a feature never drops a table or deletes rows. The decision is [Runtime feature selection](../adr/0022-runtime-feature-selection.md) and [Preset-typed client](../adr/0025-preset-typed-client.md).

Set `PAYVORA_FEATURES` or `features` to ids or one preset name. `payvora features list --json` prints this registry. Read that output before migrating. After the preset is chosen, read only the sections below that it includes.

## Which preset

| Need | Preset |
| --- | --- |
| Monthly plans | `saas` |
| Prepaid credits | `credits-only` or `saas-credits` |
| Agent-paid APIs | `paid-api` |
| Every selectable feature | `all` |

Monthly plans use `saas`. Prepaid credits use `credits-only` or `saas-credits`. Agent-paid APIs use `paid-api`.

`saas`, `credits-only`, and `saas-credits` do not include `agent-payments`, `credit-drips`, `credit-debt`, or `catalog-versions`. `paid-api` includes `agent-payments` and does not include `credit-drips`, `credit-debt`, or `catalog-versions`. Skip shared payment tokens, MPP, credit drips, clawback, and catalog cohorts until the preset includes that feature.

## What a preset installs

Counts include core. `GET /v1/powered-by` is included in the route count and is mounted only when `publicUsageEndpoint.enabled` is true.

| Preset | Features | Tables | Routes |
| --- | --- | --- | --- |
| `all` | 18 | 42 | 119 |
| `credits-only` | 1 | 12 | 31 |
| `saas` | 4 | 19 | 65 |
| `saas-credits` | 5 | 22 | 73 |
| `paid-api` | 3 | 21 | 52 |

## Stripe events by preset

Subscribe the Stripe destination to every event in the chosen preset. Core events are included. A feature with no Stripe events adds nothing. A feature enabled beside the preset adds the Stripe events from that feature's section below. Events that are not in the list are ignored. `payvora features list --json` prints the same events per feature. `payment_intent.*` means `payment_intent.processing`, `payment_intent.succeeded`, `payment_intent.payment_failed`, and `payment_intent.canceled`. `charge.dispute.*` means `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed`, `charge.dispute.funds_reinstated`, and `charge.dispute.funds_withdrawn`.

### `all`

- `checkout.session.completed`
- `payment_intent.*`
- `charge.dispute.*`
- `charge.refunded`
- `invoice.paid`
- `invoice.marked_uncollectible`
- `invoice.payment_failed`
- `subscription_schedule.completed`
- `subscription_schedule.released`
- `subscription_schedule.canceled`
- `setup_intent.succeeded`
- `customer.subscription.updated`
- `customer.subscription.deleted`
- `customer.subscription.trial_will_end`
- `setup_intent.setup_failed`

### `credits-only`

- `checkout.session.completed`
- `payment_intent.*`
- `charge.dispute.*`
- `charge.refunded`

### `saas`

- `checkout.session.completed`
- `payment_intent.*`
- `charge.dispute.*`
- `charge.refunded`
- `invoice.paid`
- `invoice.marked_uncollectible`
- `invoice.payment_failed`
- `subscription_schedule.completed`
- `subscription_schedule.released`
- `subscription_schedule.canceled`
- `setup_intent.succeeded`
- `customer.subscription.updated`
- `customer.subscription.deleted`

### `saas-credits`

- `checkout.session.completed`
- `payment_intent.*`
- `charge.dispute.*`
- `charge.refunded`
- `invoice.paid`
- `invoice.marked_uncollectible`
- `invoice.payment_failed`
- `subscription_schedule.completed`
- `subscription_schedule.released`
- `subscription_schedule.canceled`
- `setup_intent.succeeded`
- `customer.subscription.updated`
- `customer.subscription.deleted`

### `paid-api`

- `checkout.session.completed`
- `payment_intent.*`
- `charge.dispute.*`
- `charge.refunded`

## Enable and disable

`payvora features enable <ids> --plan` lists tables, routes, Stripe events, config keys, and activation counts. It does not change the database. `--apply` migrates, runs activation, and prints the `PAYVORA_FEATURES` line. On a database that already has data, show `--plan` before `--apply`.

`payvora features disable <id> --plan` lists live state that blocks disable. It does not drop tables.

Do not enable `all` unless the caller asks for every feature.

## catalog

Plans, plan prices, credit packages, package prices, one-time prices, and one-time amounts.

Skip it when the host does not sell plans, credit packages, or one-time prices.

Requires all: none
Requires any: none

Tables (6): payvora_plans, payvora_plan_prices, payvora_credit_packages, payvora_one_time_prices, payvora_credit_package_prices, payvora_one_time_amounts

Routes (17): GET /v1/plans, GET /v1/credit-packages, GET /v1/one-time-prices, POST /v1/admin/catalog/plans, POST /v1/admin/catalog/plans/{planId}/prices, POST /v1/admin/catalog/plans/{planId}/sync, POST /v1/admin/catalog/plans/{planId}/deactivate, POST /v1/admin/catalog/packages, POST /v1/admin/catalog/packages/{packageId}/prices, POST /v1/admin/catalog/packages/{packageId}/sync, POST /v1/admin/catalog/packages/{packageId}/deactivate, POST /v1/admin/catalog/one-time, POST /v1/admin/catalog/one-time/{offerId}/prices, POST /v1/admin/catalog/one-time/{offerId}/sync, POST /v1/admin/catalog/one-time/{offerId}/deactivate, POST /v1/admin/catalog/sync, POST /v1/admin/catalog/seed

Stripe events: none

Config: none

Env: none

Activation: none. This feature has no activation step.

Disable: Nothing blocks disable.

## credits

Credit ledger, credit lots, and credit milestones. Spending-limit columns stay on accounts.

Skip it when balances are not prepaid credits. A subscription can exist without this feature.

Requires all: none
Requires any: none

Tables (3): payvora_credit_lots, payvora_credit_milestones, payvora_credit_ledger

Routes (8): POST /v1/credits/debit, POST /v1/admin/credits/grant, POST /v1/admin/accounts/{accountId}/credits/adjust, GET /v1/accounts/{accountId}/credits/balance, GET /v1/accounts/{accountId}/credits/ledger, PUT /v1/accounts/{accountId}/spending-limit, GET /v1/accounts/{accountId}/spending-limit, GET /v1/admin/accounts/{accountId}/credits/ledger

Stripe events: none

Config: blockDebitWhenPastDue, blockDebitWhenPaused, creditThresholdPercents, creditClawback

Env: none

Activation: grant-on-next-renewal. Grants plan credits to existing subscribers at the next renewal. --grant-now grants the current period immediately.

Disable: Nothing blocks disable.

## credit-reservations

Credit reservations.

Skip it when a debit should settle immediately. This feature requires credits.

Requires all: credits
Requires any: none

Tables (1): payvora_credit_reservations

Routes (3): POST /v1/accounts/{accountId}/credits/reservations, POST /v1/accounts/{accountId}/credits/reservations/{reservationId}/capture, POST /v1/accounts/{accountId}/credits/reservations/{reservationId}/release

Stripe events: none

Config: retention.settledReservationsDays

Env: PAYVORA_RETENTION_SETTLED_RESERVATIONS_DAYS

Activation: none. This feature has no activation step.

Disable: Held reservations block disable.

## credit-debt

No table. Debt columns stay on accounts.

Skip it when a clawback must not leave the account negative. This feature requires credits.

Requires all: credits
Requires any: none

Tables (0): none

Routes (1): POST /v1/admin/accounts/{accountId}/credits/forgive-debt

Stripe events: none

Config: allowNegativeCreditBalance, blockDebitWhenInDebt

Env: none

Activation: none. This feature has no activation step.

Disable: Outstanding credit debt blocks disable.

## subscriptions

Upgrade attempts and the subscription lifecycle. Does not require credits.

Skip it when there is no recurring plan. This feature does not require credits.

Requires all: catalog
Requires any: none

Tables (1): payvora_upgrade_attempts

Routes (14): PATCH /v1/accounts/{accountId}/settings, POST /v1/checkout/subscription, POST /v1/portal, POST /v1/subscriptions/change, POST /v1/subscriptions/cancel, POST /v1/subscriptions/reactivate, POST /v1/subscriptions/pause, POST /v1/subscriptions/resume, POST /v1/subscriptions/preview-change, POST /v1/subscriptions/renew-early, POST /v1/subscriptions/save-offer, POST /v1/subscriptions/cancel-scheduled-downgrade, POST /v1/admin/accounts/{accountId}/change-plan, POST /v1/admin/accounts/{accountId}/clear-past-due

Stripe events: invoice.paid, invoice.marked_uncollectible, invoice.payment_failed, subscription_schedule.completed, subscription_schedule.released, subscription_schedule.canceled, setup_intent.succeeded, customer.subscription.updated, customer.subscription.deleted

Config: none

Env: none

Activation: none. This feature has no activation step.

Disable: Nothing blocks disable.

## auto-top-up

Plan top-up prices.

Skip it when the host does not sell an automatic pack at a low balance. This feature requires subscriptions and credits.

Requires all: subscriptions, credits
Requires any: none

Tables (1): payvora_plan_topup_prices

Routes (1): POST /v1/credits/debit-with-top-up

Stripe events: none

Config: none

Env: none

Activation: sync-configured-prices. Syncs Stripe prices only for plans already configured to use them.

Disable: Nothing blocks disable.

## metered-overage

Plan overage prices.

Skip it when usage above the included credits is not billed. This feature requires subscriptions and credits.

Requires all: subscriptions, credits
Requires any: none

Tables (1): payvora_plan_overage_prices

Routes (1): POST /v1/admin/catalog/plans/{planId}/overage-prices

Stripe events: none

Config: none

Env: none

Activation: sync-configured-prices. Syncs Stripe prices or meters only for plans already configured to use them.

Disable: Nothing blocks disable.

## account-purchases

Purchases. Does not require subscriptions or credits.

Skip it when signed-in users do not buy packs, one-time prices, or subscriptions. This feature does not require subscriptions or credits.

Requires all: catalog
Requires any: none

Tables (1): payvora_purchases

Routes (5): POST /v1/checkout/credit-package, POST /v1/checkout/one-time, POST /v1/accounts/{accountId}/purchases/credit-package/off-session, POST /v1/accounts/{accountId}/purchases/credit-package, POST /v1/accounts/{accountId}/purchases/subscription

Stripe events: none

Config: none

Env: none

Activation: none. This feature has no activation step.

Disable: Nothing blocks disable.

## discounts

Discount codes and redemptions.

Skip it when prices are never reduced by a code. This feature requires catalog.

Requires all: catalog
Requires any: none

Tables (2): payvora_discount_codes, payvora_discount_redemptions

Routes (6): POST /v1/discounts/validate, GET /v1/admin/discounts, POST /v1/admin/discounts, POST /v1/admin/discounts/{discountId}/sync, POST /v1/admin/discounts/{discountId}/deactivate, GET /v1/admin/discounts/{discountId}/redemptions

Stripe events: none

Config: none

Env: none

Activation: none. This feature has no activation step.

Disable: Nothing blocks disable.

## guest-orders

Services, quotes, orders, payment attempts, and fulfillment jobs.

Skip it when every buyer is a signed-in account. This feature requires catalog.

Requires all: catalog
Requires any: none

Tables (5): payvora_services, payvora_quotes, payvora_orders, payvora_payment_attempts, payvora_jobs

Routes (10): GET /v1/services, GET /v1/services/{serviceId}, POST /v1/quotes, POST /v1/orders, GET /v1/orders/{orderId}, GET /v1/orders/{orderId}/result, POST /v1/orders/{orderId}/pay/checkout, POST /v1/orders/{orderId}/refund-request, POST /v1/orders/{orderId}/cancel, GET /v1/orders/{orderId}/receipt

Stripe events: none

Config: quoteTtlSeconds

Env: PAYVORA_BUYER_BASE_URL, PAYVORA_ORDER_ACCESS_TOKEN

Activation: none. This feature has no activation step.

Disable: Unpaid orders block disable.

## agent-payments

Challenges. Requires catalog and at least one of guest-orders or account-purchases.

Skip it when Checkout is the only channel. This feature requires catalog and at least one of guest-orders or account-purchases.

Requires all: catalog
Requires any: guest-orders, account-purchases

Tables (1): payvora_challenges

Routes (2): POST /v1/orders/{orderId}/pay/spt, POST /v1/orders/{orderId}/pay/mpp

Stripe events: none

Config: retention.expiredChallengesDays

Env: PAYVORA_RETENTION_EXPIRED_CHALLENGES_DAYS, PAYVORA_SPT_TOKEN, PAYVORA_PAYMENT_CREDENTIAL

Activation: none. This feature has no activation step.

Disable: Nothing blocks disable.

## custom-contracts

Custom contracts. Manual-plan columns stay on accounts. Private visibility stays a catalog column.

Skip it when every subscriber uses a public plan. This feature requires subscriptions.

Requires all: subscriptions
Requires any: none

Tables (1): payvora_custom_contracts

Routes (2): POST /v1/admin/accounts/{accountId}/custom-contract, POST /v1/admin/accounts/{accountId}/manual-plan

Stripe events: none

Config: none

Env: none

Activation: none. This feature has no activation step.

Disable: Active custom contracts block disable.

## trials

Trials and trial signals. Does not require credits.

Skip it when the first charge is immediate. This feature does not require credits. It requires subscriptions.

Requires all: subscriptions
Requires any: none

Tables (2): payvora_trials, payvora_trial_signals

Routes (7): GET /v1/trials/current, POST /v1/trials/setup-intent, POST /v1/trials/start, POST /v1/trials/replace-payment-method, POST /v1/trials/switch-plan, POST /v1/trials/convert, POST /v1/trials/cancel

Stripe events: customer.subscription.trial_will_end, setup_intent.setup_failed

Config: beforeStartTrial, trialFailedCardCap

Env: none

Activation: none. This feature has no activation step.

Disable: Open trials block disable.

## catalog-versions

Catalogs and catalog entries.

Skip it when every subscriber should see the current price. This feature requires catalog and subscriptions.

Requires all: catalog, subscriptions
Requires any: none

Tables (2): payvora_catalogs, payvora_catalog_entries

Routes (5): GET /v1/catalog/resolve, POST /v1/admin/catalogs, POST /v1/admin/catalogs/{catalogId}/entries, POST /v1/admin/catalogs/{catalogId}/publish, DELETE /v1/admin/catalogs/{catalogId}

Stripe events: none

Config: none

Env: none

Activation: publish-current-catalog. Publishes one default catalog from the current prices and binds existing subscribers to their current entries.

Disable: Nothing blocks disable.

## vouchers

Voucher batches, vouchers, and voucher redemptions.

Skip it when credits are not granted by a code. This feature requires credits.

Requires all: credits
Requires any: none

Tables (3): payvora_voucher_batches, payvora_vouchers, payvora_voucher_redemptions

Routes (8): POST /v1/accounts/{accountId}/vouchers/redeem, POST /v1/admin/vouchers/batches, POST /v1/admin/vouchers/batches/{batchId}/disable, POST /v1/admin/vouchers/batches/{batchId}/extend-expiry, POST /v1/admin/vouchers/batches/{batchId}/top-up, POST /v1/admin/vouchers/batches/{batchId}/revoke, POST /v1/admin/vouchers/codes/{codeId}/disable, POST /v1/admin/vouchers/codes/{codeId}/revoke

Stripe events: none

Config: none

Env: none

Activation: none. This feature has no activation step.

Disable: Unexpired voucher grants block disable.

## credit-drips

Credit drips.

Skip it when an annual grant is paid upfront. This feature requires credits and subscriptions. It is not part of credits-only.

Requires all: credits, subscriptions
Requires any: none

Tables (1): payvora_credit_drips

Routes (0): none

Stripe events: none

Config: none

Env: none

Activation: none. This feature has no activation step.

Disable: Active credit drips block disable.

## addons

Add-ons and account add-ons. Does not require credits. A positive creditsPerPeriod is rejected when credits is off.

Skip it when the subscription has no extra recurring items. This feature requires subscriptions. A positive creditsPerPeriod also requires credits.

Requires all: subscriptions
Requires any: none

Tables (2): payvora_addons, payvora_account_addons

Routes (5): POST /v1/subscriptions/addons, PATCH /v1/subscriptions/addons/{addonId}, DELETE /v1/subscriptions/addons/{addonId}, GET /v1/admin/addons, POST /v1/admin/addons

Stripe events: none

Config: none

Env: none

Activation: none. This feature has no activation step.

Disable: Attached add-ons block disable.

## seats

No table. seat_quantity stays on accounts.

Skip it when the quantity stays 1. This feature requires subscriptions. Scaling a credit grant by seats also requires credits.

Requires all: subscriptions
Requires any: none

Tables (0): none

Routes (1): POST /v1/subscriptions/seats

Stripe events: none

Config: none

Env: none

Activation: none. This feature has no activation step.

Disable: A seat quantity above 1 blocks disable.
