# Stripe test mode

This suite calls Stripe with a test key. It is not part of `pnpm test` or `pnpm run ci`. It does not publish a package. The agent does not create the Stripe account or store the key.

## Run

Put `PAYVORA_STRIPE_TEST_KEY` in the environment, or in a gitignored `.env` at the repository root. The command does not print the key.

```bash
pnpm run test:stripe
```

Without that variable the command prints `skipped: PAYVORA_STRIPE_TEST_KEY is not set` and exits 0. A key that does not start with `sk_test_` or `rk_test_` is refused.

Filters:

- `--scenario <id>` and `--feature <id>` can be repeated
- `--tier api|checkout-ui|all` defaults to `api`
- `--backend fake|stripe|both` defaults to `stripe`. Continuous integration for the later workflow passes `--backend both`
- `--events poll|cli` defaults to `poll`
- `--keep` leaves the Stripe objects and the test clock in the sandbox
- `--report <path>` writes a JSON report and a Markdown summary beside it

An API scenario stops after 5 minutes. A checkout UI scenario stops after 8 minutes. The suite stops after 150 minutes for `api`, 40 minutes for `--events cli`, and 70 minutes for `--tier checkout-ui`. Scenarios run one at a time. `pnpm run test:stripe-test` runs this same suite so the current placeholder job stays green.

## Report

Each entry is one scenario on one backend: `passed`, `failed`, or `skipped`, plus the reason, duration, features, capabilities, RealStripe methods, revalidate items, and the Stripe request ids of failures. The report has no request bodies and no key. The Markdown summary lists parity first: a scenario that passed on `stripe` and failed on `fake`, or the reverse.

## Add a scenario

Add a file under `packages/payvora/test-stripe/scenarios/` and register it in `packages/payvora/test-stripe/catalog.ts`. A scenario declares `id`, a one-line description, `features`, `capabilities`, `realStripeMethods`, `revalidates`, `requires`, `tier` (`api` or `checkout-ui`), and `backends`. Use both backends unless `backendsReason` says why it is `stripe` only. The run function receives `payvora`, `http`, `stripeBackend`, `clock`, `events`, `cards`, `assert`, and `runId`.

The same helpers exist on both backends: `advanceClock`, `waitForEvent`, `deliverPendingEvents`, `drainOutbox`, `runWorkerOnce`, and `runReconcile`. `now` is the clock's frozen time, including drips, trials, vouchers, reservations, manual plans, downgrades, reconcile, the worker, and the outbox. Put the run id in Payvora ids, slugs, lookup keys, meter event names, and idempotency keys through `ids`.

Assert the public SDK and HTTP state, the domain events, the payment rows (subtotal, discount, tax, total, and `taxStatus`), and the error code on failure. On the Stripe backend, also check the Stripe fields the scenario names.

## Clock

`RealStripe` accepts `testMode.customerTestClock` only when the key starts with `sk_test_` or `rk_test_`. `createCustomer` then sends `test_clock`. This option is test-only. It is not a host configuration field and it is not part of `StripePort`. `FakeStripe` accepts the option and ignores it. A simulated clock stands in for it on the fake backend.

Stripe allows 3 customers on a clock, 3 subscriptions for a customer, and an advance of at most two intervals of the shortest subscription. With no subscription the advance is at most two years. The suite polls until `status` is `ready`, then delivers events and runs sweeps. Deleting the clock deletes its customers and subscriptions.

## Cleanup and the janitor

Every Stripe write is tagged `payvora_test_run=<runId>`. Unless `--keep` is set, the suite deletes that scenario's test clock, expires open Checkout Sessions, deactivates prices, archives products, deactivates promotion codes, deletes coupons, deactivates Billing Meters, deletes customers that are not on a clock, and cancels open SetupIntents. At the start of a Stripe run, the janitor pages through tagged objects older than 24 hours and removes them. Those reads and writes use the same retry as `RealStripe`: a GET, or a call that already sends an idempotency key, retries on 429, 5xx, and network errors.

## Safety

The key comes only from `PAYVORA_STRIPE_TEST_KEY`. Every Stripe fetch in the suite, including the janitor, goes through one wrapper. If a response object has `livemode` and it is not `false`, the process stops. The key is removed from error text. Failed requests keep their `Request-Id`. Bodies are not logged.

`poll` reads `GET /v1/events` since the step, keeps this run's objects, signs the raw body with a run-local secret, and posts it to the real webhook route. `cli` runs `stripe listen --forward-to` that route with `--api-key` from the environment and `--print-secret`, and lets Stripe sign. The workflow that installs the CLI comes later.

## Maintainer setup

1. Use a dedicated sandbox that no production project uses.
2. Set the sandbox default API version to `2026-11-18.endive`. The first delivered event must use that version, or the run stops and names this step.
3. Turn on Stripe Tax in test mode with a head office and at least one registration. The suite address below must sit inside that jurisdiction. Stripe's tax testing notes suggest a state with fewer product exemptions, such as New Jersey.
4. Enable the payment methods the scenarios need, including cards and bank transfers or `customer_balance`, and Customer Portal defaults when Payvora does not create its own configuration.
5. Check whether the sandbox has shared payment token and machine payment access. The `spt-access` probe calls the granted-token read and records the exact error when the preview is closed. `mpp-access` stays skipped because Stripe does not document a test-mode MPP challenge and receipt.
6. Prefer an `rk_test_` key and otherwise use `sk_test_`. Store it as `PAYVORA_STRIPE_TEST_KEY` in the GitHub Environment `stripe-test`, restricted to `main`, and locally in `.env`.
7. The Stripe CLI is optional locally. The later workflow installs it.

A restricted key needs customers, products, prices, subscriptions, invoices, credit notes, Checkout, Billing Portal, tax, coupons, promotion codes, subscription schedules, SetupIntents, PaymentMethods, PaymentIntents, refunds, meters, webhook endpoints, and test clocks. Fall back to `sk_test_` when a restricted key cannot grant one of them.

## Suite address

Copy this address into the sandbox registration. A later scenario writes it with a Stripe call after Payvora creates the customer, because a Payvora customer update sends email and name only, plus `account_id` on create.

- line 1: `100 Town Square Place`
- city: `Jersey City`
- state: `NJ`
- postal code: `07310`
- country: `US`

## Checkout selectors

The checkout UI tier drives hosted Checkout with headless Chromium. The browser opens only an `https://checkout.stripe.com` URL. The selectors live in `packages/payvora/test-stripe/checkout-selectors.ts`. When Stripe changes the page, edit that file. Each field lists the page CSS first, then the card iframe Stripe uses when the input is not on the page, then the accessible label. A missing field fails with the field name from that file. A promotion code must show as applied before pay, and the tax id type is one of those fields. Run:

```bash
pnpm exec playwright install chromium
pnpm run test:stripe --tier checkout-ui
```

A checkout UI scenario retries once. A failure saves a screenshot under the suite build output, and skips that screenshot when the page contains the test key. `pnpm run ci` and `pnpm run recipes` do not install or launch a browser.

## Cards

`packages/payvora/test-stripe/cards.ts` pins the documented test instruments: success, 3D Secure, attach-then-decline, insufficient funds, generic decline, dispute, prepaid, a second fingerprint, the cash-balance funding helper, and winning and losing dispute evidence. Each value cites the Stripe page it came from.
