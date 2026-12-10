# Limitations

- Payvora is not the merchant of record. The host's Stripe account charges the customer.
- `GET /v1/powered-by` stays off unless `publicUsageEndpoint.enabled` is true. The response is the library name and, by default, only the major version. Publishing the exact version helps an attacker find installs with a known issue, which is why `major` is the default.
- The Stripe test-mode suite exercises FakeStripe and Stripe test mode. `stripeTestModeSuite` is `tested`. Live mode and live MPP eligibility are not claimed. Production use is `productionUsage` in [capabilities.json](agents/capabilities.json). Read `stripeTestMode` with `tested` and `productionUsage`. `RealStripe` is also covered with a mocked `fetch`. It retries idempotent calls on 429, 5xx, and network errors, and does not retry other client errors.
- MPP here is a Stripe fiat `charge` challenge: HTTP 402, `WWW-Authenticate: Payment`, then `Authorization: Payment`. Crypto and stablecoin modes are not implemented.
- Shared payment tokens are verified before confirm. FakeStripe checks amount, currency, expiry, single use, and, for MPP, challenge and profile binding. RealStripe reads `GET /v1/shared_payment/granted_tokens/:id` (`usage_limits`, `deactivated_reason`, `agent_details.network_business_profile`) and confirms with `payment_method_data[shared_payment_granted_token]`. A `processing` attempt or account purchase stays blocking until Stripe reports a terminal PaymentIntent; `payvora reconcile --apply` retrieves that intent and settles or releases the channel. A repeated settle does not write a second payment log.
- Feature gating (which plan may invite members, and similar product rules) stays in the host.
- Payvora does not render a paywall. Hosts build that UI from `listPublicPlans()`.
- Credit balance updates lock the account row with `SELECT … FOR UPDATE` on Postgres and MySQL. SQLite uses `BEGIN IMMEDIATE` on one connection, so top-level transactions wait their turn. File databases use WAL. `better-sqlite3` is the default driver. `node:sqlite` is the fallback, and doctor warns while it is active.
- Guest order idempotency replays do not return the access token again. Persist the first response.
- `enabledLive` is false unless live mode, channel selection, and `PAYVORA_LIVE_AUTHORIZED=true` all agree. SPT can be configured without a business profile. MPP `configured` and `enabledLive` also require that profile.
- A shared payment token or MPP charge pays a credit package or the first subscription period. Later periods are Stripe invoices. Automatic top-up uses the plan's primary currency. Creating the Stripe subscription after that first charge must be revalidated before live mode so the first period is not collected twice.
- Guest catalog orders and `defineService` orders do not require an account. Plans and credit packages do. The order access token has no expiry. Unpaid and failed guest orders can be canceled. A processing payment cannot.
- Payvora never computes tax. Stripe Tax runs only when `stripe.tax.mode` is `stripe_tax`. Guest quotes keep the catalog amount and add `taxTreatment` instead of estimating tax. `automaticTax` and `customerTaxIds` are `tested`. `computesTax` and `managedPayments` are `unsupported`.
- A refund stores the tax from the Stripe refund or credit note when that object includes it. When it does not, Payvora stores a proportional estimate of the charged tax and marks that amount estimated. Invoice-backed refunds also create a credit note that references the refund. Checkout payments that have no invoice are refunded on the PaymentIntent only.
- The published package ships `capabilities.json`, `payvora.integration.json`, and `schemas/`. Those copies must match the repository files.

## Tax

Payvora never computes tax and does not support Managed Payments. Stripe Tax covers Checkout for subscriptions, packs, one-time prices, and guest orders, plus renewals, upgrades, scheduled downgrades, off-session packs, auto top-up, trial conversion, custom contracts, and metered overage. Off-session charges need a known customer location. SPT and MPP charges are not taxed, including guest orders, credit packs, and the first subscription period. Renewals after that first period are taxed. A host that needs tax on an agent or machine payment uses Checkout, or prices and collects tax outside Payvora.

`fail` does not charge when tax calculation fails. `charge_untaxed` retries without tax only for the three location and inactive-tax codes, then emits `tax.charged_untaxed`. `TAX_LOCATION_MISSING` stops an off-session charge when the location is unrecognized and the fallback is off. Refunded tax is the Stripe amount when present, otherwise a proportional estimate marked estimated. Invoice refunds add a credit note. Checkout payments with no invoice refund the PaymentIntent only.

`payvora reconcile --apply` replaces prices whose Stripe `tax_behavior` is `unspecified`. It does not enable tax on an existing subscription. `--enable-tax-on-existing-subscriptions` is the only path that does, and exclusive prices can change what existing customers pay. Details: [Tax](guides/tax.md).

## Verified in Stripe test mode

These calls are covered by a scenario that is not skipped. The catalog is [Stripe test mode](agents/stripe-test-mode.md).

- SPT verification (`GET /v1/shared_payment/granted_tokens/:id`) is `spt-charges`. When the sandbox has no shared payment token access, that scenario's skip reason is the listed reason for `verifySpt`, `confirmSptPayment`, and `createSubscriptionFromCharge`.
- The invoice charge id is `invoice-charge-id`.
- SetupIntent `mandate_data` is `card-trial`.
- `GET /v1/tax/settings` (`status`, `head_office.address`) is `doctor`.
- `GET /v1/tax/registrations` is `doctor`.
- A Price `tax_behavior` of `unspecified` is `tax-fields-on-prices`.
- `POST /v1/subscriptions/:id` with `automatic_tax[enabled]=true` on a subscription that did not already have automatic tax is `tax-enable-existing`.

## Still unverified

The MPP challenge receipt stays unverified. `mpp` is skipped because Stripe does not document a test-mode MPP challenge and receipt. Live mode and live MPP eligibility are not claimed.
