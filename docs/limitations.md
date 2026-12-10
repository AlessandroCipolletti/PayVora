# Limitations

- Payvora is not the merchant of record. The host's Stripe account charges the customer.
- Tests do not call Stripe's live or test API. `liveStripeNetwork` is `unsupported` in the capability manifest. `RealStripe` is covered with a mocked `fetch`.
- MPP here is a Stripe fiat `charge` challenge: HTTP 402, `WWW-Authenticate: Payment`, then `Authorization: Payment`. Crypto and stablecoin modes are not implemented.
- Shared payment tokens are verified before confirm. FakeStripe checks amount, currency, expiry, single use, and, for MPP, challenge and profile binding. RealStripe reads `GET /v1/shared_payment/granted_tokens/:id` (`usage_limits`, `deactivated_reason`, `agent_details.network_business_profile`) and confirms with `payment_method_data[shared_payment_granted_token]`. A `processing` attempt or account purchase stays blocking until Stripe reports a terminal PaymentIntent; `payvora reconcile --apply` retrieves that intent and settles or releases the channel. A repeated settle does not write a second payment log.
- Feature gating (which plan may invite members, and similar product rules) stays in the host.
- Payvora does not render a paywall. Hosts build that UI from `listPublicPlans()`.
- Credit balance updates lock the account row with `SELECT … FOR UPDATE` on Postgres and MySQL. SQLite uses `BEGIN IMMEDIATE` on one connection, so top-level transactions wait their turn. File databases use WAL. `better-sqlite3` is the default driver. `node:sqlite` is the fallback, and doctor warns while it is active.
- Guest order idempotency replays do not return the access token again. Persist the first response.
- `enabledLive` is false unless live mode, channel selection, and `PAYVORA_LIVE_AUTHORIZED=true` all agree. SPT can be configured without a business profile. MPP `configured` and `enabledLive` also require that profile.
- A shared payment token or MPP charge pays a credit package or the first subscription period. Later periods are Stripe invoices. Automatic top-up uses the plan's primary currency. Creating the Stripe subscription after that first charge must be revalidated before live mode so the first period is not collected twice.
- Guest catalog orders and `defineService` orders do not require an account. Plans and credit packages do. The order access token has no expiry. Unpaid and failed guest orders can be canceled. A processing payment cannot.
- Checkout and off-session invoices send Stripe Automatic Tax only when `stripe.tax.mode` is `stripe_tax`. `stripe.tax.onCalculationError` set to `charge_untaxed` retries without tax. Guest quotes keep the catalog amount and add `taxTreatment` instead of estimating tax. `automaticTax` and `customerTaxIds` are `tested`.
- A refund stores the tax from the Stripe refund or credit note when that object includes it. When it does not, Payvora stores a proportional estimate of the charged tax and marks that amount estimated. Invoice-backed refunds also create a credit note that references the refund. Checkout payments that have no invoice are refunded on the PaymentIntent only.
- The published package ships `capabilities.json`, `payvora.integration.json`, and `schemas/`. Those copies must match the repository files.

## Revalidate with live Stripe

Tests never call Stripe. These calls still need a live check before production: the invoice charge id (the pinned Invoice and Invoice Payment objects have no `charge` field), a SetupIntent `mandate_data` value (the pinned API accepts it only when that request also sets `confirm` to true, and Payvora creates the intent for the browser to confirm), and the MPP challenge receipt.
