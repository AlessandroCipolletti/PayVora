# Limitations

- Payvora is not the merchant of record. The host's Stripe account charges the customer.
- Tests do not call Stripe's live or test API. `liveStripeNetwork` is `unsupported` in the capability manifest. `RealStripe` is covered with a mocked `fetch`.
- MPP here is a Stripe fiat `charge` challenge: HTTP 402, `WWW-Authenticate: Payment`, then `Authorization: Payment`. Crypto and stablecoin modes are not implemented.
- Shared payment tokens are verified by the configured Stripe port. The fake port checks amount, currency, expiry, single use, and, for MPP, challenge and profile binding. RealStripe only confirms with `payment_method_data[shared_payment_granted_token]`. Revalidate that live field before enabling SPT or MPP in production. A `processing` attempt is not auto-expired and keeps other channels blocked.
- Feature gating (which plan may invite members, and similar product rules) stays in the host.
- Payvora does not render a paywall. Hosts build that UI from `listPublicPlans()`.
- One process lock serializes credit debits per account. Run a single billing worker or accept cross-process races until you add an external lock.
- Guest order idempotency replays do not return the access token again. Persist the first response.
- `enabledLive` is false unless live mode, channel selection, and `PAYVORA_LIVE_AUTHORIZED=true` all agree. SPT can be configured without a business profile. MPP `configured` and `enabledLive` also require that profile.
