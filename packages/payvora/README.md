# payvora

[![CI](https://github.com/AlessandroCipolletti/Payvora/actions/workflows/ci.yml/badge.svg)](https://github.com/AlessandroCipolletti/Payvora/actions/workflows/ci.yml)
[![Stripe test mode](https://github.com/AlessandroCipolletti/Payvora/actions/workflows/stripe-test-mode.yml/badge.svg)](https://github.com/AlessandroCipolletti/Payvora/actions/workflows/stripe-test-mode.yml)

Payment SDK for plans, credits, Stripe Checkout, and agent-payable orders. No Payvora account.

<!-- production-usage:start -->
## In production

[Boostrad](https://boostrad.ai) is maintained by the same author, in live mode since 2026-12-20, on checkout, running Payvora 1.0.0, with catalog, credits, credit-reservations, credit-debt, subscriptions, auto-top-up, account-purchases, discounts, trials, and vouchers.

Payvora was extracted from Boostrad's billing code ([ADR 0002](https://github.com/AlessandroCipolletti/Payvora/blob/main/adr/0002-boostrad-billing-as-reference.md)).

Features that are not listed have FakeStripe coverage and no production evidence ([capabilities](https://github.com/AlessandroCipolletti/Payvora/blob/main/docs/agents/capabilities.json)).

Running Payvora in production? [Add your project](https://github.com/AlessandroCipolletti/Payvora/blob/main/CONTRIBUTING.md).
<!-- production-usage:end -->

<!-- maintenance:start -->
## Maintenance

Status is pre-1.0. Scope is security fixes, bug fixes, and Stripe API updates. There is one maintainer, and the response is best effort. Payvora is maintained because it powers [Boostrad](https://boostrad.ai) in production. Updates after 1.0 focus on that scope.

The pinned Stripe API version is `2026-11-18.endive`. Node support is `>=22.13`.
<!-- maintenance:end -->

See the repository [README](https://github.com/AlessandroCipolletti/Payvora#readme), [quickstart](https://github.com/AlessandroCipolletti/Payvora/blob/main/docs/quickstart.md), and [host integration guide](https://github.com/AlessandroCipolletti/Payvora/blob/main/docs/agents/host-integration.md).

Express hosts call `expressMiddleware` from `payvora/http` before `express.json()`. Payvora does not publish Nest or Next packages.

The published package includes `capabilities.json`, `payvora.integration.json`, and `schemas/`. Agents start at `llms.txt` and `skills/payvora/SKILL.md`, choose a preset before the first migrate, then `payvora init --preset <name> --recipe nest|next|node`, `payvora migrate`, and `payvora doctor`, then the recipe for that preset under `docs/recipes/`. `payvora init` with no `--preset` or `--features` throws `FEATURES_NOT_CONFIGURED`. `stripeTestModeSuite` is `tested` for Stripe test mode. The Stripe test-mode badge is the run that calls Stripe with a test key on every push to `main`. Live mode and live MPP eligibility are not claimed. The MPP scenario stays skipped because Stripe does not document a test-mode challenge and receipt. Read `stripeTestMode` with `tested` and `productionUsage`. Details are in `docs/agents/stripe-test-mode.md`. Publishing is a maintainer action (`pnpm release` from the repository).
