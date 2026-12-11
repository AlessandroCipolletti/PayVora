The Feature column is the registry owner. `core` is always on.

# REST API

`createPayvoraHandler` serves these routes. The static document is `schemas/openapi.json`. `GET /openapi.json` returns the same shape at runtime, plus `GET /v1/powered-by` when `publicUsageEndpoint.enabled` is true. That route stays off by default. Its body is the library name and, by default, only the major version. `exact` publishes the full package version, which helps an attacker find installs with a known issue.

Quotes return `taxTreatment`: `included`, `added_at_checkout`, or `none`. Quote amounts stay the catalog price. Payvora does not compute that tax. See [Tax](../guides/tax.md). Account billing state, order status, and the order receipt include `subtotalMinor`, `discountMinor`, `taxMinor`, `taxBehavior`, and `taxStatus`. Account billing state also includes `activeTrial`. It is `null` when no card-required trial is open or the `trials` feature is disabled. `GET /v1/trials/current` returns that open trial for the owner as `{ trial }`, or `{ trial: null }`. Invoice list and invoice get include `subtotal`, `discount`, `tax`, `total`, and `taxStatus`. `taxStatus` is `taxed`, `untaxed`, `not_applicable`, or `unknown`.

Auth:

- `public` — no account.
- `owner` — `authenticate` returns `accountId` and `isOwner` or `isAdmin`. A body `accountId` is ignored. The callback supplies it.
- `admin` — `isAdmin`.
- `order` — `Authorization: Bearer` order access token.
- `webhook` — raw body and `stripe-signature`.

| Method | Path | Auth | Feature |
| --- | --- | --- | --- |
| GET | `/health` | public | core |
| GET | `/v1/powered-by` | public | core |
| GET | `/v1/plans` | public | catalog |
| GET | `/v1/catalog/resolve` | public | catalog-versions |
| GET | `/v1/credit-packages` | public | catalog |
| GET | `/v1/one-time-prices` | public | catalog |
| GET | `/v1/services` | public | guest-orders |
| GET | `/v1/services/{serviceId}` | public | guest-orders |
| GET | `/v1/payment-capabilities` | public | core |
| GET | `/llms.txt` | public | core |
| GET | `/openapi.json` | public | core |
| POST | `/v1/quotes` | public | guest-orders |
| POST | `/v1/orders` | public | guest-orders |
| POST | `/v1/discounts/validate` | public | discounts |
| GET | `/v1/orders/{orderId}` | order | guest-orders |
| GET | `/v1/orders/{orderId}/result` | order | guest-orders |
| GET | `/v1/orders/{orderId}/receipt` | order | guest-orders |
| POST | `/v1/orders/{orderId}/pay/checkout` | order | guest-orders |
| POST | `/v1/orders/{orderId}/pay/spt` | order | agent-payments |
| POST | `/v1/orders/{orderId}/pay/mpp` | order | agent-payments |
| POST | `/v1/orders/{orderId}/refund-request` | order | guest-orders |
| POST | `/v1/orders/{orderId}/cancel` | order | guest-orders |
| GET | `/v1/accounts/{accountId}` | owner | core |
| PATCH | `/v1/accounts/{accountId}/customer` | owner | core |
| POST | `/v1/accounts/{accountId}/transfer-ownership` | owner | core |
| PATCH | `/v1/accounts/{accountId}/settings` | owner | subscriptions |
| POST | `/v1/checkout/subscription` | owner | subscriptions |
| GET | `/v1/trials/current` | owner | trials |
| POST | `/v1/trials/setup-intent` | owner | trials |
| POST | `/v1/trials/start` | owner | trials |
| POST | `/v1/trials/replace-payment-method` | owner | trials |
| POST | `/v1/trials/switch-plan` | owner | trials |
| POST | `/v1/trials/convert` | owner | trials |
| POST | `/v1/trials/cancel` | owner | trials |
| POST | `/v1/checkout/credit-package` | owner | account-purchases |
| POST | `/v1/checkout/one-time` | owner | account-purchases |
| POST | `/v1/credits/debit` | owner | credits |
| POST | `/v1/credits/debit-with-top-up` | owner | auto-top-up |
| POST | `/v1/portal` | owner | subscriptions |
| POST | `/v1/subscriptions/change` | owner | subscriptions |
| POST | `/v1/subscriptions/preview-change` | owner | subscriptions |
| POST | `/v1/subscriptions/cancel` | owner | subscriptions |
| POST | `/v1/subscriptions/reactivate` | owner | subscriptions |
| POST | `/v1/subscriptions/pause` | owner | subscriptions |
| POST | `/v1/subscriptions/resume` | owner | subscriptions |
| POST | `/v1/subscriptions/renew-early` | owner | subscriptions |
| POST | `/v1/subscriptions/save-offer` | owner | subscriptions |
| POST | `/v1/subscriptions/cancel-scheduled-downgrade` | owner | subscriptions |
| POST | `/v1/subscriptions/seats` | owner | seats |
| POST | `/v1/subscriptions/addons` | owner | addons |
| PATCH | `/v1/subscriptions/addons/{addonId}` | owner | addons |
| DELETE | `/v1/subscriptions/addons/{addonId}` | owner | addons |
| GET | `/v1/accounts/{accountId}/credits/balance` | owner | credits |
| POST | `/v1/accounts/{accountId}/credits/reservations` | owner | credit-reservations |
| POST | `/v1/accounts/{accountId}/credits/reservations/{reservationId}/capture` | owner | credit-reservations |
| POST | `/v1/accounts/{accountId}/credits/reservations/{reservationId}/release` | owner | credit-reservations |
| GET | `/v1/accounts/{accountId}/credits/ledger` | owner | credits |
| PUT | `/v1/accounts/{accountId}/spending-limit` | owner | credits |
| GET | `/v1/accounts/{accountId}/spending-limit` | owner | credits |
| POST | `/v1/accounts/{accountId}/purchases/credit-package/off-session` | owner | account-purchases |
| POST | `/v1/accounts/{accountId}/purchases/credit-package` | owner | account-purchases |
| GET | `/v1/admin/accounts/{accountId}/credits/ledger` | admin | credits |
| POST | `/v1/accounts/{accountId}/purchases/subscription` | owner | account-purchases |
| GET | `/v1/admin/discounts` | admin | discounts |
| POST | `/v1/admin/catalogs` | admin | catalog-versions |
| POST | `/v1/admin/catalogs/{catalogId}/entries` | admin | catalog-versions |
| POST | `/v1/admin/catalogs/{catalogId}/publish` | admin | catalog-versions |
| DELETE | `/v1/admin/catalogs/{catalogId}` | admin | catalog-versions |
| POST | `/v1/accounts/{accountId}/vouchers/redeem` | owner | vouchers |
| POST | `/v1/admin/vouchers/batches` | admin | vouchers |
| POST | `/v1/admin/vouchers/batches/{batchId}/disable` | admin | vouchers |
| POST | `/v1/admin/vouchers/batches/{batchId}/extend-expiry` | admin | vouchers |
| POST | `/v1/admin/vouchers/batches/{batchId}/top-up` | admin | vouchers |
| POST | `/v1/admin/vouchers/batches/{batchId}/revoke` | admin | vouchers |
| POST | `/v1/admin/vouchers/codes/{codeId}/disable` | admin | vouchers |
| POST | `/v1/admin/vouchers/codes/{codeId}/revoke` | admin | vouchers |
| POST | `/v1/admin/discounts` | admin | discounts |
| POST | `/v1/admin/discounts/{discountId}/sync` | admin | discounts |
| POST | `/v1/admin/discounts/{discountId}/deactivate` | admin | discounts |
| GET | `/v1/admin/discounts/{discountId}/redemptions` | admin | discounts |
| GET | `/v1/admin/accounts` | admin | core |
| GET | `/v1/admin/payments` | admin | core |
| GET | `/v1/admin/audit` | admin | core |
| GET | `/v1/admin/outbox/dead-letters` | admin | core |
| POST | `/v1/admin/outbox/{id}/replay` | admin | core |
| POST | `/v1/admin/credits/grant` | admin | credits |
| POST | `/v1/admin/accounts/{accountId}/custom-contract` | admin | custom-contracts |
| POST | `/v1/admin/accounts/{accountId}/manual-plan` | admin | custom-contracts |
| POST | `/v1/admin/accounts/{accountId}/change-plan` | admin | subscriptions |
| POST | `/v1/admin/accounts/{accountId}/credits/adjust` | admin | credits |
| POST | `/v1/admin/accounts/{accountId}/credits/forgive-debt` | admin | credit-debt |
| POST | `/v1/admin/accounts/{accountId}/clear-past-due` | admin | subscriptions |
| POST | `/v1/admin/accounts/{accountId}/block` | admin | core |
| POST | `/v1/admin/accounts/{accountId}/unblock` | admin | core |
| GET | `/v1/accounts/{accountId}/invoices` | owner | core |
| GET | `/v1/accounts/{accountId}/invoices/{invoiceId}` | owner | core |
| GET | `/v1/accounts/{accountId}/tax-ids` | owner | core |
| POST | `/v1/accounts/{accountId}/tax-ids` | owner | core |
| DELETE | `/v1/accounts/{accountId}/tax-ids/{taxId}` | owner | core |
| POST | `/v1/admin/refunds` | admin | core |
| POST | `/v1/admin/maintenance/prune` | admin | core |
| GET | `/v1/admin/addons` | admin | addons |
| POST | `/v1/admin/addons` | admin | addons |
| POST | `/v1/admin/catalog/plans` | admin | catalog |
| POST | `/v1/admin/catalog/plans/{planId}/prices` | admin | catalog |
| POST | `/v1/admin/catalog/plans/{planId}/overage-prices` | admin | metered-overage |
| POST | `/v1/admin/catalog/plans/{planId}/sync` | admin | catalog |
| POST | `/v1/admin/catalog/plans/{planId}/deactivate` | admin | catalog |
| POST | `/v1/admin/catalog/packages` | admin | catalog |
| POST | `/v1/admin/catalog/packages/{packageId}/prices` | admin | catalog |
| POST | `/v1/admin/catalog/packages/{packageId}/sync` | admin | catalog |
| POST | `/v1/admin/catalog/packages/{packageId}/deactivate` | admin | catalog |
| POST | `/v1/admin/catalog/one-time` | admin | catalog |
| POST | `/v1/admin/catalog/one-time/{offerId}/prices` | admin | catalog |
| POST | `/v1/admin/catalog/one-time/{offerId}/sync` | admin | catalog |
| POST | `/v1/admin/catalog/one-time/{offerId}/deactivate` | admin | catalog |
| POST | `/v1/admin/catalog/sync` | admin | catalog |
| POST | `/v1/admin/catalog/seed` | admin | catalog |
| POST | `/internal/webhooks/stripe` | webhook | core |

Checkout subscription and credit-package responses are `{ id, url }` with status 201. Guest order creation requires `Idempotency-Key`. Errors are `{ code, message, retryable, correlation_id }`. Codes are listed in [Errors](errors.md).
