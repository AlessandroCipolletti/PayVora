# Stripe test-mode suite

The suite calls Stripe with a test key and runs the same scenarios on FakeStripe. It is not part of `pnpm test` or `pnpm run ci`. `stripeTestModeSuite` is `tested`. `stripeTestMode` is generated from the scenario catalog, not from one run. Live mode and live MPP eligibility are not claimed. `hostedControlPlane` stays `unsupported`.

## Sandbox

Use a dedicated Stripe sandbox. The key must start with `sk_test_` or `rk_test_`. A live key is refused before any request. The sandbox default API version is `2026-11-18.endive`. The suite address is 100 Town Square Place, Jersey City, NJ 07310, US. The suite does not create the Stripe account or store the key. A host can point the same command at its own sandbox. See [Stripe test mode](../docs/agents/stripe-test-mode.md).

## Test clocks

Both backends start at 2026-06-01T00:00:00.000Z. `RealStripe` sends `test_clock` only when `testMode.customerTestClock` is set and the key is a test key. That option is not a host configuration field and it is not part of `StripePort`. The fake clock stands in for it. Time moves forward only. After Stripe accepts an advance, the suite polls the clock until its status is `ready`, for up to two minutes. It then delivers pending events, drains the outbox, runs the worker once, and reconciles.

## Poll and CLI

The default delivers events by polling the sandbox. `--events cli` uses `stripe listen` for the scenarios that need a signed delivery: webhook ingestion, subscription renewal, disputes, and card trials. The workflow runs those four with the CLI and runs the rest by polling. A webhook whose `api_version` is not the pinned version is rejected.

## FakeStripe parity

A scenario runs on both backends unless `backendsReason` says why it is Stripe-only. Hosted Checkout is Stripe-only because the page is Stripe's. A mismatch is a product or FakeStripe fix, with a regression in `packages/payvora/test/` when the product changes. The report lists a scenario that passed on one backend and failed on the other first.

## Coverage

A public `RealStripe` method, a registry feature, a registry webhook, and each former live-Stripe revalidation item must be named by a scenario that is not skipped, or listed with a reason. A scenario that names an unknown capability, feature, or method fails the catalog test. Webhook owners are fixed: `checkout.session.completed` by the Checkout scenarios and guest fulfillment; `payment_intent.*` by reconcile and shared payment token charges; disputes, refunds, renewal, dunning, downgrade, pause, cancel, native trial, and trial failure own the events named in the catalog test. When the shared payment token probe has no access, that skip reason covers `verifySpt`, `confirmSptPayment`, and `createSubscriptionFromCharge`. The feature and method matrices in the guide must match the catalog.

## Safety

The suite stays within three customers and three subscriptions on one clock. It refuses a fourth customer or subscription create before the request is sent. The API tier runs eight scenarios at once. Each scenario has its own clock, database, and webhook server, and the suite paces Stripe requests to 20 per second so the sandbox stays under its limit of 25. Reports contain no request bodies and no key. Screenshots are skipped when the page contains the key. Cleanup deletes the objects it created. A missing key prints `skipped: PAYVORA_STRIPE_TEST_KEY is not set` and exits 0.

## Unverified

The MPP challenge receipt stays unverified. Stripe does not document a test-mode MPP challenge and receipt, so that scenario is skipped. Live mode is not part of this suite.
