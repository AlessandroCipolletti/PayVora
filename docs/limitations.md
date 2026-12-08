# Limitations

- Payvora is not the merchant of record. The host's Stripe account charges the customer.
- Tests do not call Stripe's live or test API. `liveStripeNetwork` is `unsupported` in the capability manifest. `RealStripe` is covered with a mocked `fetch`.
- MPP here is a Stripe fiat `charge` challenge: HTTP 402, `WWW-Authenticate: Payment`, then `Authorization: Payment`. Crypto and stablecoin modes are not implemented.
- Shared payment tokens are verified before confirm. FakeStripe checks amount, currency, expiry, single use, and, for MPP, challenge and profile binding. RealStripe reads `GET /v1/shared_payment_granted_tokens/:id` and then confirms with `payment_method_data[shared_payment_granted_token]`. Revalidate both before enabling SPT or MPP in production. A `processing` attempt stays blocking until Stripe reports a terminal PaymentIntent; `payvora reconcile --apply` retrieves that intent and settles or releases the channel.
- Feature gating (which plan may invite members, and similar product rules) stays in the host.
- Payvora does not render a paywall. Hosts build that UI from `listPublicPlans()`.
- Credit balance updates lock the account row with `SELECT … FOR UPDATE` on Postgres and MySQL. SQLite uses `BEGIN IMMEDIATE`, which serializes writers in one database file.
- Guest order idempotency replays do not return the access token again. Persist the first response.
- `enabledLive` is false unless live mode, channel selection, and `PAYVORA_LIVE_AUTHORIZED=true` all agree. SPT can be configured without a business profile. MPP `configured` and `enabledLive` also require that profile.
