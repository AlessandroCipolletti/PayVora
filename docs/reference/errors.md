The Feature column is the registry owner. `core` is always on.

# Errors

`PayvoraError` has `code`, `httpStatus`, `retryable`, `message`, and `details`. HTTP responses use `code`, `message`, `retryable`, and `correlation_id`, and validation details sit beside them. `TAX_LOCATION_MISSING` and `TAX_CALCULATION_FAILED` are explained in [Tax](../guides/tax.md).

A bad public input is `INVALID_INPUT` (422). A public result that does not match its type is `INVALID_OUTPUT` (500), which is a bug on Payvora's side of the boundary. Both use the same details: `field`, `expected`, `receivedType`, and `received`. Secret and payment-token values are omitted. A missing field, an unknown field, and a wrong enum use that same shape. Example: `amount must be an integer, received a string ("10")`.

| Code | HTTP | Retry | Meaning | Feature |
| --- | --- | --- | --- | --- |
| `MIGRATION_REQUIRED` | 503 | yes | A configured feature is not migrated. Run `payvora migrate` | core |
| `FEATURES_NOT_CONFIGURED` | 422 | no | Neither `PAYVORA_FEATURES` nor `features` is set | core |
| `FEATURES_MISMATCH` | 422 | no | Code and `PAYVORA_FEATURES` resolve to different sets | core |
| `FEATURE_DEPENDENCY_MISSING` | 422 | no | A selected feature is missing a required feature | core |
| `UNKNOWN_FEATURE` | 422 | no | The feature id is not in the registry | core |
| `FEATURE_HAS_ACTIVE_STATE` | 409 | no | A migrated feature that is not configured still has active data | core |
| `ACTIVATION_INCOMPLETE` | 503 | yes | Feature activation did not finish. Run `payvora features enable` for that id with `--apply` | core |
| `UNSUPPORTED_DATABASE` | 400 | no | URL scheme is not sqlite, postgres, or mysql | core |
| `STORAGE_DRIVER_MISSING` | 500 | no | `pg` or `mysql2` is not installed | core |
| `INVALID_AMOUNT` | 422 | no | Amount is not a positive safe integer | core |
| `INVALID_INPUT` | 422 | no | Validation failed | core |
| `INVALID_OUTPUT` | 500 | no | A public result did not match its type | core |
| `INVALID_CONFIG` | 422 | no | Configuration is invalid, including retired `stripe.automaticTax` keys | core |
| `TAX_LOCATION_MISSING` | 422 | no | The customer has no recognized tax location. The host needs an address before an off-session charge | core |
| `TAX_CALCULATION_FAILED` | 502 | no | Stripe could not calculate tax. The details carry the Stripe error type and code | core |
| `PLAN_NOT_FOUND` | 404 | no | Plan id or slug is missing | catalog |
| `CATALOG_NOT_FOUND` | 404 | no | Catalog id is missing | catalog-versions |
| `VOUCHER_NOT_FOUND` | 404 | no | Voucher code or batch is missing | vouchers |
| `VOUCHER_EXPIRED` | 422 | no | Voucher expiry has passed | vouchers |
| `VOUCHER_DISABLED` | 422 | no | Voucher is disabled | vouchers |
| `VOUCHER_REVOKED` | 422 | no | Voucher was revoked | vouchers |
| `VOUCHER_EXHAUSTED` | 422 | no | Voucher has no redemptions left | vouchers |
| `VOUCHER_RECIPIENT_MISMATCH` | 403 | no | Voucher recipient does not match | vouchers |
| `VOUCHER_ALREADY_REDEEMED` | 409 | no | This account already redeemed that batch | vouchers |
| `ADDON_NOT_FOUND` | 404 | no | Add-on id or slug is missing | addons |
| `PRICE_NOT_FOUND` | 404 | no | Price is missing or not synced | catalog |
| `PACKAGE_NOT_FOUND` | 404 | no | Credit package is missing | catalog |
| `ACCOUNT_NOT_FOUND` | 404 | no | No billing account for that `accountId` | core |
| `ACCOUNT_BLOCKED` | 403 | no | Billing account is blocked | core |
| `ACCOUNT_REQUIRED` | 401 | no | Plans and credit packages need an account | core |
| `GUEST_NOT_ALLOWED` | 403 | no | A guest cannot buy this product | catalog |
| `PURCHASE_KIND_INVALID` | 422 | no | Purchase kind is not one Payvora accepts | account-purchases |
| `PURCHASE_NOT_FOUND` | 404 | no | Purchase id is missing | account-purchases |
| `STRIPE_NOT_CONFIGURED` | 503 | no | Stripe mode or secrets are missing | core |
| `STRIPE_ERROR` | 502 | yes | The Stripe port failed | core |
| `LIVE_MODE_NOT_AUTHORIZED` | 403 | no | Live mode needs `PAYVORA_LIVE_AUTHORIZED=true` | core |
| `INSUFFICIENT_CREDITS` | 402 | no | Balance is too low | credits |
| `SPENDING_LIMIT_REACHED` | 403 | no | The account spending limit has been reached | credits |
| `CREDIT_DEBT_OUTSTANDING` | 402 | no | The account owes credits and cannot spend | credit-debt |
| `RESERVATION_NOT_FOUND` | 404 | no | Credit reservation id is missing | credit-reservations |
| `RESERVATION_SETTLED` | 409 | no | Credit reservation is already captured, released, or expired | credit-reservations |
| `INSUFFICIENT_CREDITS_RECOVERABLE` | 402 | yes | Top-up did not finish | auto-top-up |
| `TOP_UP_NOT_CONFIGURED` | 409 | no | The plan has no synced top-up price | auto-top-up |
| `AUTO_TOP_UP_NOT_ALLOWED` | 409 | no | Subscription is set to cancel | auto-top-up |
| `CREDIT_PACK_PURCHASE_NOT_ALLOWED` | 409 | no | Packs need an active renewing subscription | account-purchases |
| `CURRENCY_NOT_AVAILABLE` | 409 | no | That currency is not priced on the offer | catalog |
| `WEBHOOK_SIGNATURE_INVALID` | 400 | no | `stripe-signature` does not match | core |
| `WEBHOOK_SECRET_MISSING` | 500 | no | Webhook secret is unset | core |
| `DISCOUNT_NOT_FOUND` | 404 | no | Code is missing | discounts |
| `DISCOUNT_INACTIVE` | 409 | no | Code is inactive | discounts |
| `DISCOUNT_EXPIRED` | 409 | no | Code is expired | discounts |
| `DISCOUNT_ALREADY_USED` | 409 | no | Code was already redeemed | discounts |
| `DISCOUNT_CODE_NOT_APPLICABLE` | 409 | no | Code does not apply to this purchase | discounts |
| `INVALID_SUBSCRIPTION_CHANGE` | 409 | no | Upgrade or downgrade does not match plan order | subscriptions |
| `SUBSCRIPTION_PAST_DUE` | 409 | no | Credits cannot be spent while the subscription is past due | credits |
| `SUBSCRIPTION_PAUSED` | 409 | no | Credits cannot be spent while the subscription is paused | credits |
| `PAUSE_NOT_ALLOWED` | 409 | no | A pause is not available for this subscription yet | subscriptions |
| `SAVE_OFFER_COOLDOWN` | 409 | no | A save offer was already granted during the cooldown | subscriptions |
| `CURRENCY_MISMATCH` | 409 | no | The discount currency does not match the charge | discounts |
| `TRIAL_NOT_ALLOWED` | 403 | no | This card cannot start a trial | trials |
| `CARD_DECLINED` | 402 | no | The card was declined | core |
| `NO_SCHEDULED_DOWNGRADE` | 409 | no | Nothing is scheduled | subscriptions |
| `ADMIN_REQUIRED` | 403 | no | `isAdmin` is required | core |
| `NOT_OWNER` | 403 | no | Caller is not the billing owner | core |
| `UNAUTHORIZED` | 401 | no | Authentication is required | core |
| `QUOTE_NOT_FOUND` | 404 | no | Quote id is missing | guest-orders |
| `QUOTE_EXPIRED` | 410 | no | Quote TTL elapsed. Create another | guest-orders |
| `QUOTE_CONSUMED` | 409 | no | Quote already created an order | guest-orders |
| `BUDGET_EXCEEDED` | 409 | no | Total is over `maxTotalMinor` | guest-orders |
| `ORDER_NOT_FOUND` | 404 | no | Order id is missing or the access token is wrong | guest-orders |
| `ORDER_NOT_CANCELABLE` | 409 | no | Paid or processing. Unpaid and failed orders can be canceled | guest-orders |
| `CHANNEL_CONFLICT` | 409 | yes | Another attempt or purchase is still open | guest-orders |
| `CHANNEL_UNAVAILABLE` | 409 | no | Channel is not in config | core |
| `PAYMENT_PENDING` | 202 | yes | Outcome is not final | core |
| `ACTION_REQUIRED` | 402 | yes | The payer must complete Stripe's next action | core |
| `TOKEN_EXPIRED` | 409 | no | Shared payment token or challenge expired | agent-payments |
| `TOKEN_INVALID` | 422 | no | Credential failed verification | agent-payments |
| `SPT_AMOUNT_EXCEEDED` | 422 | no | Token cap is below the charge | agent-payments |
| `IDEMPOTENCY_CONFLICT` | 409 | no | Same key, different request | core |
| `SERVICE_NOT_FOUND` | 404 | no | Service id is missing | guest-orders |
| `HANDLER_NOT_REGISTERED` | 409 | yes | This process has not registered the handler | guest-orders |
| `RESULT_NOT_READY` | 409 | yes | Fulfillment has not succeeded | guest-orders |
| `REFUND_EXCEEDS_PAYMENT` | 409 | no | `amountMinor` is above the remainder | core |
| `DISPUTE_OPEN` | 409 | no | Refunds wait until the dispute closes | core |
| `CHALLENGE_NOT_FOUND` | 404 | no | MPP challenge id is missing | agent-payments |
| `FEATURE_NOT_AVAILABLE` | 501 | no | The surface refuses this operation. MCP pay is Checkout-only | core |
| `FEATURE_NOT_ENABLED` | 422 | no | The feature is not in the enabled set. The message names the id and the `PAYVORA_FEATURES` line | core |
