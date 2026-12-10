# Errors

`PayvoraError` has `code`, `httpStatus`, `retryable`, `message`, and `details`. HTTP responses use `code`, `message`, `retryable`, and `correlation_id`. `TAX_LOCATION_MISSING` and `TAX_CALCULATION_FAILED` are explained in [Tax](../guides/tax.md).

| Code | HTTP | Retry | Meaning |
| --- | --- | --- | --- |
| `MIGRATION_REQUIRED` | 503 | yes | A configured feature is not migrated. Run `payvora migrate` |
| `FEATURES_NOT_CONFIGURED` | 422 | no | Neither `PAYVORA_FEATURES` nor `features` is set |
| `FEATURES_MISMATCH` | 422 | no | Code and `PAYVORA_FEATURES` resolve to different sets |
| `FEATURE_DEPENDENCY_MISSING` | 422 | no | A selected feature is missing a required feature |
| `UNKNOWN_FEATURE` | 422 | no | The feature id is not in the registry |
| `FEATURE_HAS_ACTIVE_STATE` | 409 | no | A migrated feature that is not configured still has active data |
| `ACTIVATION_INCOMPLETE` | 503 | yes | Feature activation did not finish. Run `payvora features enable` for that id with `--apply` |
| `UNSUPPORTED_DATABASE` | 400 | no | URL scheme is not sqlite, postgres, or mysql |
| `STORAGE_DRIVER_MISSING` | 500 | no | `pg` or `mysql2` is not installed |
| `INVALID_AMOUNT` | 422 | no | Amount is not a positive safe integer |
| `INVALID_INPUT` | 422 | no | Validation failed |
| `INVALID_CONFIG` | 422 | no | Configuration is invalid, including retired `stripe.automaticTax` keys |
| `TAX_LOCATION_MISSING` | 422 | no | The customer has no recognized tax location. The host needs an address before an off-session charge |
| `TAX_CALCULATION_FAILED` | 502 | no | Stripe could not calculate tax. The details carry the Stripe error type and code |
| `PLAN_NOT_FOUND` | 404 | no | Plan id or slug is missing |
| `CATALOG_NOT_FOUND` | 404 | no | Catalog id is missing |
| `VOUCHER_NOT_FOUND` | 404 | no | Voucher code or batch is missing |
| `VOUCHER_EXPIRED` | 422 | no | Voucher expiry has passed |
| `VOUCHER_DISABLED` | 422 | no | Voucher is disabled |
| `VOUCHER_REVOKED` | 422 | no | Voucher was revoked |
| `VOUCHER_EXHAUSTED` | 422 | no | Voucher has no redemptions left |
| `VOUCHER_RECIPIENT_MISMATCH` | 403 | no | Voucher recipient does not match |
| `VOUCHER_ALREADY_REDEEMED` | 409 | no | This account already redeemed that batch |
| `ADDON_NOT_FOUND` | 404 | no | Add-on id or slug is missing |
| `PRICE_NOT_FOUND` | 404 | no | Price is missing or not synced |
| `PACKAGE_NOT_FOUND` | 404 | no | Credit package is missing |
| `ACCOUNT_NOT_FOUND` | 404 | no | No billing account for that `accountId` |
| `ACCOUNT_BLOCKED` | 403 | no | Billing account is blocked |
| `ACCOUNT_REQUIRED` | 401 | no | Plans and credit packages need an account |
| `GUEST_NOT_ALLOWED` | 403 | no | A guest cannot buy this product |
| `PURCHASE_KIND_INVALID` | 422 | no | Purchase kind is not one Payvora accepts |
| `PURCHASE_NOT_FOUND` | 404 | no | Purchase id is missing |
| `STRIPE_NOT_CONFIGURED` | 503 | no | Stripe mode or secrets are missing |
| `STRIPE_ERROR` | 502 | yes | The Stripe port failed |
| `LIVE_MODE_NOT_AUTHORIZED` | 403 | no | Live mode needs `PAYVORA_LIVE_AUTHORIZED=true` |
| `INSUFFICIENT_CREDITS` | 402 | no | Balance is too low |
| `SPENDING_LIMIT_REACHED` | 403 | no | The account spending limit has been reached |
| `CREDIT_DEBT_OUTSTANDING` | 402 | no | The account owes credits and cannot spend |
| `RESERVATION_NOT_FOUND` | 404 | no | Credit reservation id is missing |
| `RESERVATION_SETTLED` | 409 | no | Credit reservation is already captured, released, or expired |
| `INSUFFICIENT_CREDITS_RECOVERABLE` | 402 | yes | Top-up did not finish |
| `TOP_UP_NOT_CONFIGURED` | 409 | no | The plan has no synced top-up price |
| `AUTO_TOP_UP_NOT_ALLOWED` | 409 | no | Subscription is set to cancel |
| `CREDIT_PACK_PURCHASE_NOT_ALLOWED` | 409 | no | Packs need an active renewing subscription |
| `CURRENCY_NOT_AVAILABLE` | 409 | no | That currency is not priced on the offer |
| `WEBHOOK_SIGNATURE_INVALID` | 400 | no | `stripe-signature` does not match |
| `WEBHOOK_SECRET_MISSING` | 500 | no | Webhook secret is unset |
| `DISCOUNT_NOT_FOUND` | 404 | no | Code is missing |
| `DISCOUNT_INACTIVE` | 409 | no | Code is inactive |
| `DISCOUNT_EXPIRED` | 409 | no | Code is expired |
| `DISCOUNT_ALREADY_USED` | 409 | no | Code was already redeemed |
| `DISCOUNT_CODE_NOT_APPLICABLE` | 409 | no | Code does not apply to this purchase |
| `INVALID_SUBSCRIPTION_CHANGE` | 409 | no | Upgrade or downgrade does not match plan order |
| `SUBSCRIPTION_PAST_DUE` | 409 | no | Credits cannot be spent while the subscription is past due |
| `SUBSCRIPTION_PAUSED` | 409 | no | Credits cannot be spent while the subscription is paused |
| `PAUSE_NOT_ALLOWED` | 409 | no | A pause is not available for this subscription yet |
| `SAVE_OFFER_COOLDOWN` | 409 | no | A save offer was already granted during the cooldown |
| `CURRENCY_MISMATCH` | 409 | no | The discount currency does not match the charge |
| `TRIAL_NOT_ALLOWED` | 403 | no | This card cannot start a trial |
| `CARD_DECLINED` | 402 | no | The card was declined |
| `NO_SCHEDULED_DOWNGRADE` | 409 | no | Nothing is scheduled |
| `ADMIN_REQUIRED` | 403 | no | `isAdmin` is required |
| `NOT_OWNER` | 403 | no | Caller is not the billing owner |
| `UNAUTHORIZED` | 401 | no | Authentication is required |
| `QUOTE_NOT_FOUND` | 404 | no | Quote id is missing |
| `QUOTE_EXPIRED` | 410 | no | Quote TTL elapsed. Create another |
| `QUOTE_CONSUMED` | 409 | no | Quote already created an order |
| `BUDGET_EXCEEDED` | 409 | no | Total is over `maxTotalMinor` |
| `ORDER_NOT_FOUND` | 404 | no | Order id is missing or the access token is wrong |
| `ORDER_NOT_CANCELABLE` | 409 | no | Paid or processing. Unpaid and failed orders can be canceled |
| `CHANNEL_CONFLICT` | 409 | yes | Another attempt or purchase is still open |
| `CHANNEL_UNAVAILABLE` | 409 | no | Channel is not in config |
| `PAYMENT_PENDING` | 202 | yes | Outcome is not final |
| `ACTION_REQUIRED` | 402 | yes | The payer must complete Stripe's next action |
| `TOKEN_EXPIRED` | 409 | no | Shared payment token or challenge expired |
| `TOKEN_INVALID` | 422 | no | Credential failed verification |
| `SPT_AMOUNT_EXCEEDED` | 422 | no | Token cap is below the charge |
| `IDEMPOTENCY_CONFLICT` | 409 | no | Same key, different request |
| `SERVICE_NOT_FOUND` | 404 | no | Service id is missing |
| `HANDLER_NOT_REGISTERED` | 409 | yes | This process has not registered the handler |
| `RESULT_NOT_READY` | 409 | yes | Fulfillment has not succeeded |
| `REFUND_EXCEEDS_PAYMENT` | 409 | no | `amountMinor` is above the remainder |
| `DISPUTE_OPEN` | 409 | no | Refunds wait until the dispute closes |
| `CHALLENGE_NOT_FOUND` | 404 | no | MPP challenge id is missing |
| `FEATURE_NOT_AVAILABLE` | 501 | no | The surface refuses this operation. MCP pay is Checkout-only |
| `FEATURE_NOT_ENABLED` | 422 | no | The feature is not in the enabled set. The message names the id and the `PAYVORA_FEATURES` line |
