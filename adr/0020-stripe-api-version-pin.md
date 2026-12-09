# 0020. Pin the Stripe API version

Checked on 10 December 2026. The current stable version, not a preview, is `2026-11-18.endive`.

Sources: [API versioning](https://docs.stripe.com/api-versions) and the [changelog](https://docs.stripe.com/changelog). The changelog's top entry that day was Endive, a non-breaking release of `2026-11-18.endive`. `2026-11-18.preview` exists and is rejected.

## Decision

- `STRIPE_API_VERSION` is `2026-11-18.endive`.
- Every RealStripe request, including GET, sends `Stripe-Version`.
- `stripe.apiVersion` and `PAYVORA_STRIPE_API_VERSION` may replace it. The value must be `YYYY-MM-DD.lettername`. An empty string or a `.preview` version fails `payvora config validate`.
- Shared Payment Granted Token calls use the same pinned version. The retrieve example in the API reference sends `Stripe-Version: 2026-11-18.endive`. Seller-guide samples still show `2026-09-30.preview`. Payvora does not send a preview version on those calls.
- Stripe renders a webhook with the endpoint's API version. Payvora still handles the event when `api_version` differs, and keeps the raw payload in the webhook inbox. `payvora doctor` warns with `STRIPE_WEBHOOK_VERSION_MISMATCH`. That warning does not fail the doctor report.

## Field audit against this version

- Subscription `current_period_end` is on each subscription item. Payvora still prefers a top-level value, then the first item, so older webhook payloads keep working.
- Resetting the billing cycle on a subscription update sends `billing_cycle_anchor[type]=now`. The same object is sent on an invoice preview. The response field stays a unix timestamp.
- Invoice payments are `payments` and `confirmation_secret`. Upgrade and off-session subscription calls expand those fields and still read a legacy `payment_intent` when a response has one.
- Shared Payment Granted Tokens are `GET /v1/shared_payment/granted_tokens/:id`. Amount, currency, and expiry come from `usage_limits`. A consumed, resolved, or revoked token uses `deactivated_reason`. The profile is `agent_details.network_business_profile`. Confirm sends `payment_method_data[shared_payment_granted_token]` with no card type.
- Cancel still sends `invoice_now` and `prorate`. Clearing a pause sends an empty `pause_collection`. Billing meters, meter events, subscription schedules, Customer Portal configuration, customer tax IDs, and SetupIntent `payment_method_options` match the pinned reference.

## Revalidate with live Stripe

The docs do not settle these, so they stay for a live check: invoice charge id (the pinned Invoice and Invoice Payment objects have no `charge`), SetupIntent `mandate_data` (accepted only with `confirm=true`, while Payvora leaves confirmation to the browser), and the MPP challenge receipt shape.

## Upgrade

1. Change `STRIPE_API_VERSION`.
2. Re-audit the fields above against that version's docs.
3. Set the Stripe webhook endpoint to the same version.
4. Run `pnpm run ci` and `pnpm run recipes`.
