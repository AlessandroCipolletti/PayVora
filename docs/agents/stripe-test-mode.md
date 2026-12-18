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
- `--backend fake|stripe|both` defaults to `stripe`. The workflow API job passes `--backend both`
- `--events poll|cli` defaults to `poll`
- `--keep` leaves the Stripe objects and the test clock in the sandbox
- `--report <path>` writes a JSON report and a Markdown summary beside it
- `--concurrency <n>` sets how many Stripe scenarios run at once

An API scenario stops after 5 minutes. A checkout UI scenario stops after 8 minutes. The suite stops after 150 minutes for `api`, 40 minutes for `--events cli`, and 70 minutes for `--tier checkout-ui`. The API tier runs 8 Stripe scenarios at once. Each one has its own database, test clock, and local webhook server. Stripe traffic is paced to 20 requests per second, under the sandbox limit of 25. Checkout UI uses 2 workers. `--events cli` uses 4, with one Stripe CLI listener per scenario. `--concurrency` overrides that count. FakeStripe scenarios run beside the Stripe ones and do not take those slots. `pnpm run test:stripe-test` runs this same suite. The workflow in `.github/workflows/stripe-test-mode.yml` runs it on a push to `main`, once a month, and on manual dispatch. It does not run on pull requests.

## Report

Each entry is one scenario on one backend: `passed`, `failed`, or `skipped`, plus the reason, duration, features, capabilities, RealStripe methods, revalidate items, and the Stripe request ids of failures. The report has no request bodies and no key. The Markdown summary lists parity first: a scenario that passed on `stripe` and failed on `fake`, or the reverse. The workflow writes that summary into the GitHub job summary and uploads the JSON and the Markdown. A summary that contains a key shape is left out of the job summary.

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
7. The Stripe CLI is optional locally. The workflow installs it.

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

A checkout UI scenario retries once. A failure saves a screenshot under the suite build output, and skips that screenshot when the page contains the test key. The Checkout job uploads those screenshots when the scenario fails. `pnpm run ci` and `pnpm run recipes` do not install or launch a browser.

## Cards

`packages/payvora/test-stripe/cards.ts` pins the documented test instruments: success, 3D Secure, attach-then-decline, insufficient funds, generic decline, dispute, prepaid, a second fingerprint, the cash-balance funding helper, and winning and losing dispute evidence. Each value cites the Stripe page it came from.

## Host sandbox

A host can run this suite against its own Stripe sandbox. Clone this repository, set `PAYVORA_STRIPE_TEST_KEY` to that sandbox's test key, and run `pnpm run test:stripe`. Use a dedicated sandbox. The pinned API version, the suite address, and the maintainer setup in this guide still apply. The suite does not create the Stripe account or store the key, and it is not part of the host application's tests. Host tests keep using FakeStripe. Payvora's own suite is what compares FakeStripe with Stripe test mode. The matrices below are that catalog.

## Coverage

These matrices come from the scenario catalog. A scenario with a skip reason does not count as coverage. `stripeTestMode` in `capabilities.json` is the same catalog: `tested` when a scenario that is not skipped names the capability, otherwise `skipped` with the reason. Live mode and live MPP eligibility are not claimed.

<!-- stripe-matrix:features:start -->
| Feature | Scenarios |
| --- | --- |
| account-purchases | account-blocks, account-subscription-spt, credit-grants, discount-restrictions, dispute-correlation-and-refunds, disputes, off-session-checkout-fallback, off-session-one-time, off-session-pack, refunds, spt-charges, tax-inclusive-exclusive, tax-location-missing, tax-off-session, tax-untaxed-fallback |
| addons | addons, seat-addon-interval |
| agent-payments | account-subscription-spt, guest-fulfillment, spt-charges, spt-safety |
| auto-top-up | auto-top-up-failure, auto-top-up-paid |
| catalog | account-blocks, account-subscription-spt, addons, auto-top-up-activation, auto-top-up-failure, auto-top-up-paid, cancel-reactivate, card-trial, catalog-price-sync, contract-bank-transfer, contract-card-switches-collection, contract-interval-and-end, contract-invoice-fields, contract-replaces-subscription, credit-debt, credit-drips, credit-grants, credit-reservations, discount-durations, discount-restrictions, discount-sync, dispute-correlation-and-refunds, disputes, drip-past-due, dunning, feature-disable-blocked, feature-enable-apply, guest-buyer-http, guest-catalog-cancel-receipt, guest-fulfillment, guest-quote-order, guest-stale-checkout, idempotency, interval-switch-early-renewal, invoice-charge-id, invoices-tax-ids, manual-plan-expiry, mcp-checkout-url, meter-negative-adjustment, meter-price-create, meter-usage-invoice, metered-overage-activation, multi-currency, native-trial, off-session-checkout-fallback, off-session-one-time, off-session-pack, one-active-subscription, pause-resume, portal, price-reuse-and-deactivation, private-plans, processing-recovery, publish-reuses-prices, reconcile, refund-clawback, refunds, save-offer, seat-addon-interval, seats, spending-limits, spt-charges, spt-safety, subscribers-stay-on-entry, subscription-create, subscription-downgrade, subscription-renewal, subscription-upgrade, tax-enable-existing, tax-fields-on-prices, tax-guest-quote, tax-inclusive-exclusive, tax-location-missing, tax-off-session, tax-refund, tax-subscription-renewal, tax-untaxed-fallback, tax-upgrade-preview, trial-failures, trial-refusals, ui-3ds, ui-credit-pack, ui-guest-order, ui-one-time, ui-subscription-promo, ui-subscription-tax, ui-subscription-trial, vouchers-with-purchase, webhooks-and-outbox |
| catalog-versions | publish-reuses-prices, subscribers-stay-on-entry |
| core | api-version, customer-sync, doctor, webhook-ingestion |
| credit-debt | credit-debt, disputes |
| credit-drips | credit-drips, drip-past-due |
| credit-reservations | credit-reservations, spending-limits |
| credits | account-blocks, account-subscription-spt, addons, auto-top-up-activation, auto-top-up-failure, auto-top-up-paid, cancel-reactivate, card-trial, catalog-price-sync, contract-bank-transfer, contract-card-switches-collection, contract-interval-and-end, contract-invoice-fields, contract-replaces-subscription, credit-debt, credit-drips, credit-grants, credit-reservations, dispute-correlation-and-refunds, disputes, drip-past-due, dunning, interval-switch-early-renewal, invoice-charge-id, manual-plan-expiry, meter-negative-adjustment, meter-price-create, meter-usage-invoice, metered-overage-activation, native-trial, off-session-checkout-fallback, off-session-one-time, off-session-pack, pause-resume, refund-clawback, save-offer, seat-addon-interval, seats, spending-limits, spt-charges, subscribers-stay-on-entry, subscription-create, subscription-renewal, subscription-upgrade, tax-inclusive-exclusive, tax-location-missing, tax-off-session, tax-untaxed-fallback, trial-failures, trial-refusals, ui-credit-pack, ui-one-time, ui-subscription-trial, vouchers-with-purchase, webhooks-and-outbox |
| custom-contracts | contract-bank-transfer, contract-card-switches-collection, contract-interval-and-end, contract-invoice-fields, contract-replaces-subscription, credit-grants, feature-disable-blocked, invoice-charge-id, manual-plan-expiry |
| discounts | discount-durations, discount-restrictions, discount-sync, subscription-create, ui-subscription-promo |
| guest-orders | dispute-correlation-and-refunds, guest-buyer-http, guest-catalog-cancel-receipt, guest-fulfillment, guest-quote-order, guest-stale-checkout, idempotency, mcp-checkout-url, processing-recovery, reconcile, spt-charges, spt-safety, tax-guest-quote, ui-guest-order |
| metered-overage | meter-negative-adjustment, meter-price-create, meter-usage-invoice, subscription-create |
| seats | seat-addon-interval, seats |
| subscriptions | account-blocks, account-subscription-spt, addons, auto-top-up-activation, auto-top-up-failure, auto-top-up-paid, cancel-reactivate, card-trial, contract-bank-transfer, contract-card-switches-collection, contract-interval-and-end, contract-invoice-fields, contract-replaces-subscription, credit-debt, credit-drips, credit-grants, credit-reservations, discount-durations, discount-restrictions, dispute-correlation-and-refunds, drip-past-due, dunning, feature-disable-blocked, feature-enable-apply, interval-switch-early-renewal, invoice-charge-id, invoices-tax-ids, manual-plan-expiry, meter-negative-adjustment, meter-price-create, meter-usage-invoice, metered-overage-activation, multi-currency, native-trial, off-session-checkout-fallback, off-session-one-time, off-session-pack, one-active-subscription, pause-resume, portal, private-plans, publish-reuses-prices, refund-clawback, refunds, save-offer, seat-addon-interval, seats, spending-limits, spt-charges, subscribers-stay-on-entry, subscription-create, subscription-downgrade, subscription-renewal, subscription-upgrade, tax-enable-existing, tax-inclusive-exclusive, tax-location-missing, tax-off-session, tax-refund, tax-subscription-renewal, tax-untaxed-fallback, tax-upgrade-preview, trial-failures, trial-refusals, ui-3ds, ui-credit-pack, ui-subscription-promo, ui-subscription-tax, ui-subscription-trial, vouchers-with-purchase, webhooks-and-outbox |
| trials | card-trial, feature-disable-blocked, native-trial, subscription-create, trial-failures, trial-refusals, ui-subscription-trial |
| vouchers | vouchers-with-purchase |
<!-- stripe-matrix:features:end -->

<!-- stripe-matrix:methods:start -->
| Method | Scenarios |
| --- | --- |
| addSubscriptionItem | addons |
| cancelSetupIntent | trial-failures |
| cancelSubscription | cancel-reactivate, contract-replaces-subscription, credit-drips, meter-negative-adjustment |
| chargeSubscriptionAutomatically | contract-card-switches-collection |
| confirmSptPayment | account-subscription-spt, guest-fulfillment, spt-charges, spt-safety |
| createCheckoutSession | credit-grants, discount-durations, dispute-correlation-and-refunds, feature-enable-apply, guest-buyer-http, guest-catalog-cancel-receipt, guest-quote-order, idempotency, mcp-checkout-url, native-trial, off-session-checkout-fallback, off-session-one-time, private-plans, processing-recovery, spending-limits, subscribers-stay-on-entry, subscription-create, subscription-renewal, tax-guest-quote, ui-3ds, ui-credit-pack, ui-guest-order, ui-one-time, ui-subscription-promo, ui-subscription-tax, ui-subscription-trial, vouchers-with-purchase, webhooks-and-outbox |
| createCoupon | discount-durations, discount-restrictions, discount-sync, subscription-upgrade, ui-subscription-promo |
| createCreditNote | dispute-correlation-and-refunds, refund-clawback, refunds, tax-refund |
| createCustomer | api-version, customer-sync, feature-disable-blocked, feature-enable-apply |
| createPortalSession | portal |
| createPromotionCode | discount-durations, discount-restrictions, discount-sync, ui-subscription-promo |
| createSendInvoiceSubscription | contract-bank-transfer, contract-card-switches-collection, contract-interval-and-end, contract-invoice-fields, contract-replaces-subscription, credit-grants, feature-disable-blocked, invoice-charge-id |
| createSetupIntent | card-trial, feature-disable-blocked |
| createSubscriptionFromCharge | account-subscription-spt, spt-charges |
| createSubscriptionOffSession | subscription-create |
| createSubscriptionSchedule | subscription-downgrade, tax-subscription-renewal |
| createTaxId | invoices-tax-ids |
| deactivatePrice | price-reuse-and-deactivation, publish-reuses-prices |
| deactivatePromotionCode | discount-restrictions |
| deleteSubscriptionItem | addons |
| deleteTaxId | invoices-tax-ids |
| enableSubscriptionAutomaticTax | tax-enable-existing |
| ensureMeter | meter-price-create, metered-overage-activation |
| ensureMeteredRecurringPrice | meter-price-create, metered-overage-activation |
| ensureOneTimePrice | auto-top-up-activation, catalog-price-sync, credit-grants, guest-catalog-cancel-receipt, idempotency, off-session-one-time, processing-recovery |
| ensureProduct | catalog-price-sync, guest-catalog-cancel-receipt, idempotency, processing-recovery, tax-fields-on-prices |
| ensureRecurringPrice | catalog-price-sync, price-reuse-and-deactivation, publish-reuses-prices, tax-fields-on-prices |
| expireCheckoutSession | guest-catalog-cancel-receipt, guest-stale-checkout, reconcile |
| listActiveSubscriptions | one-active-subscription |
| listInvoices | invoices-tax-ids |
| listOpenCheckoutSessions | one-active-subscription |
| listPastDueSubscriptions | dunning |
| listTaxIds | invoices-tax-ids, ui-subscription-tax |
| listTaxRegistrations | doctor |
| listWebhookEndpoints | doctor |
| payLatestOpenInvoice | dunning |
| payOffSession | auto-top-up-failure, auto-top-up-paid, credit-grants, off-session-checkout-fallback, off-session-pack, tax-inclusive-exclusive, tax-location-missing, tax-off-session, tax-untaxed-fallback |
| previewUpcomingInvoice | subscription-upgrade, tax-upgrade-preview |
| recordMeterEvent | meter-usage-invoice |
| refundPayment | dispute-correlation-and-refunds, refund-clawback, refunds, tax-refund |
| releaseSubscriptionSchedule | subscription-downgrade |
| retrieveCheckoutSession | guest-catalog-cancel-receipt, reconcile, subscription-create |
| retrieveCustomerTax | tax-location-missing, tax-untaxed-fallback |
| retrieveInvoice | dispute-correlation-and-refunds, invoice-charge-id, invoices-tax-ids, tax-inclusive-exclusive, tax-off-session, tax-refund, tax-subscription-renewal |
| retrievePaymentIntent | processing-recovery, reconcile |
| retrievePaymentMethod | feature-disable-blocked, trial-refusals |
| retrievePrice | tax-fields-on-prices |
| retrieveSetupIntent | card-trial, feature-disable-blocked |
| retrieveSubscription | account-subscription-spt, drip-past-due, dunning, multi-currency, seat-addon-interval, subscription-upgrade, tax-enable-existing, webhooks-and-outbox |
| retrieveTaxSettings | doctor |
| updateCustomer | customer-sync |
| updateSubscription | cancel-reactivate, interval-switch-early-renewal, meter-negative-adjustment, multi-currency, pause-resume, seat-addon-interval, seats, subscription-upgrade |
| updateSubscriptionItem | addons |
| verifySpt | account-subscription-spt, spt-charges, spt-safety |
| voidOpenInvoices | auto-top-up-failure, pause-resume |
<!-- stripe-matrix:methods:end -->

<!-- stripe-matrix:skipped:start -->
| Scenario | Reason |
| --- | --- |
| mpp | Stripe does not document a test-mode MPP challenge and receipt |
<!-- stripe-matrix:skipped:end -->
