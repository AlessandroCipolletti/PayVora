# REST API

`createPayvoraHandler` serves these routes. The static document is `schemas/openapi.json`. `GET /openapi.json` returns the same shape at runtime.

Quotes return `taxTreatment`: `included`, `added_at_checkout`, or `none`. Quote amounts stay the catalog price. Payvora does not compute that tax. See [Tax](../guides/tax.md). Account billing state, order status, and the order receipt include `subtotalMinor`, `discountMinor`, `taxMinor`, `taxBehavior`, and `taxStatus`. Invoice list and invoice get include `subtotal`, `discount`, `tax`, `total`, and `taxStatus`. `taxStatus` is `taxed`, `untaxed`, `not_applicable`, or `unknown`.

Auth:

- `public` — no account.
- `owner` — `authenticate` returns `accountId` and `isOwner` or `isAdmin`. A body `accountId` is ignored. The callback supplies it.
- `admin` — `isAdmin`.
- `order` — `Authorization: Bearer` order access token.
- `webhook` — raw body and `stripe-signature`.

| Method | Path | Auth |
| --- | --- | --- |
| GET | `/health` | public |
| GET | `/v1/plans` | public |
| GET | `/v1/catalog/resolve` | public |
| GET | `/v1/credit-packages` | public |
| GET | `/v1/one-time-prices` | public |
| GET | `/v1/services` | public |
| GET | `/v1/services/{serviceId}` | public |
| GET | `/v1/payment-capabilities` | public |
| GET | `/llms.txt` | public |
| GET | `/openapi.json` | public |
| POST | `/v1/quotes` | public |
| POST | `/v1/orders` | public |
| POST | `/v1/discounts/validate` | public |
| GET | `/v1/orders/{orderId}` | order |
| GET | `/v1/orders/{orderId}/result` | order |
| GET | `/v1/orders/{orderId}/receipt` | order |
| POST | `/v1/orders/{orderId}/pay/checkout` | order |
| POST | `/v1/orders/{orderId}/pay/spt` | order |
| POST | `/v1/orders/{orderId}/pay/mpp` | order |
| POST | `/v1/orders/{orderId}/refund-request` | order |
| POST | `/v1/orders/{orderId}/cancel` | order |
| GET | `/v1/accounts/{accountId}` | owner |
| PATCH | `/v1/accounts/{accountId}/customer` | owner |
| POST | `/v1/accounts/{accountId}/transfer-ownership` | owner |
| PATCH | `/v1/accounts/{accountId}/settings` | owner |
| POST | `/v1/checkout/subscription` | owner |
| POST | `/v1/trials/setup-intent` | owner |
| POST | `/v1/trials/start` | owner |
| POST | `/v1/trials/replace-payment-method` | owner |
| POST | `/v1/trials/switch-plan` | owner |
| POST | `/v1/trials/convert` | owner |
| POST | `/v1/trials/cancel` | owner |
| POST | `/v1/checkout/credit-package` | owner |
| POST | `/v1/checkout/one-time` | owner |
| POST | `/v1/credits/debit` | owner |
| POST | `/v1/credits/debit-with-top-up` | owner |
| POST | `/v1/portal` | owner |
| POST | `/v1/subscriptions/change` | owner |
| POST | `/v1/subscriptions/preview-change` | owner |
| POST | `/v1/subscriptions/cancel` | owner |
| POST | `/v1/subscriptions/reactivate` | owner |
| POST | `/v1/subscriptions/pause` | owner |
| POST | `/v1/subscriptions/resume` | owner |
| POST | `/v1/subscriptions/renew-early` | owner |
| POST | `/v1/subscriptions/save-offer` | owner |
| POST | `/v1/subscriptions/cancel-scheduled-downgrade` | owner |
| POST | `/v1/subscriptions/seats` | owner |
| POST | `/v1/subscriptions/addons` | owner |
| PATCH | `/v1/subscriptions/addons/{addonId}` | owner |
| DELETE | `/v1/subscriptions/addons/{addonId}` | owner |
| GET | `/v1/accounts/{accountId}/credits/balance` | owner |
| POST | `/v1/accounts/{accountId}/credits/reservations` | owner |
| POST | `/v1/accounts/{accountId}/credits/reservations/{reservationId}/capture` | owner |
| POST | `/v1/accounts/{accountId}/credits/reservations/{reservationId}/release` | owner |
| GET | `/v1/accounts/{accountId}/credits/ledger` | owner |
| PUT | `/v1/accounts/{accountId}/spending-limit` | owner |
| GET | `/v1/accounts/{accountId}/spending-limit` | owner |
| POST | `/v1/accounts/{accountId}/purchases/credit-package/off-session` | owner |
| POST | `/v1/accounts/{accountId}/purchases/credit-package` | owner |
| GET | `/v1/admin/accounts/{accountId}/credits/ledger` | admin |
| POST | `/v1/accounts/{accountId}/purchases/subscription` | owner |
| GET | `/v1/admin/discounts` | admin |
| POST | `/v1/admin/catalogs` | admin |
| POST | `/v1/admin/catalogs/{catalogId}/entries` | admin |
| POST | `/v1/admin/catalogs/{catalogId}/publish` | admin |
| DELETE | `/v1/admin/catalogs/{catalogId}` | admin |
| POST | `/v1/accounts/{accountId}/vouchers/redeem` | owner |
| POST | `/v1/admin/vouchers/batches` | admin |
| POST | `/v1/admin/vouchers/batches/{batchId}/disable` | admin |
| POST | `/v1/admin/vouchers/batches/{batchId}/extend-expiry` | admin |
| POST | `/v1/admin/vouchers/batches/{batchId}/top-up` | admin |
| POST | `/v1/admin/vouchers/batches/{batchId}/revoke` | admin |
| POST | `/v1/admin/vouchers/codes/{codeId}/disable` | admin |
| POST | `/v1/admin/vouchers/codes/{codeId}/revoke` | admin |
| POST | `/v1/admin/discounts` | admin |
| POST | `/v1/admin/discounts/{discountId}/sync` | admin |
| POST | `/v1/admin/discounts/{discountId}/deactivate` | admin |
| GET | `/v1/admin/discounts/{discountId}/redemptions` | admin |
| GET | `/v1/admin/accounts` | admin |
| GET | `/v1/admin/payments` | admin |
| GET | `/v1/admin/audit` | admin |
| GET | `/v1/admin/outbox/dead-letters` | admin |
| POST | `/v1/admin/outbox/{id}/replay` | admin |
| POST | `/v1/admin/credits/grant` | admin |
| POST | `/v1/admin/accounts/{accountId}/custom-contract` | admin |
| POST | `/v1/admin/accounts/{accountId}/manual-plan` | admin |
| POST | `/v1/admin/accounts/{accountId}/change-plan` | admin |
| POST | `/v1/admin/accounts/{accountId}/credits/adjust` | admin |
| POST | `/v1/admin/accounts/{accountId}/credits/forgive-debt` | admin |
| POST | `/v1/admin/accounts/{accountId}/clear-past-due` | admin |
| POST | `/v1/admin/accounts/{accountId}/block` | admin |
| POST | `/v1/admin/accounts/{accountId}/unblock` | admin |
| GET | `/v1/accounts/{accountId}/invoices` | owner |
| GET | `/v1/accounts/{accountId}/invoices/{invoiceId}` | owner |
| GET | `/v1/accounts/{accountId}/tax-ids` | owner |
| POST | `/v1/accounts/{accountId}/tax-ids` | owner |
| DELETE | `/v1/accounts/{accountId}/tax-ids/{taxId}` | owner |
| POST | `/v1/admin/refunds` | admin |
| POST | `/v1/admin/maintenance/prune` | admin |
| GET | `/v1/admin/addons` | admin |
| POST | `/v1/admin/addons` | admin |
| POST | `/v1/admin/catalog/plans` | admin |
| POST | `/v1/admin/catalog/plans/{planId}/prices` | admin |
| POST | `/v1/admin/catalog/plans/{planId}/overage-prices` | admin |
| POST | `/v1/admin/catalog/plans/{planId}/sync` | admin |
| POST | `/v1/admin/catalog/plans/{planId}/deactivate` | admin |
| POST | `/v1/admin/catalog/packages` | admin |
| POST | `/v1/admin/catalog/packages/{packageId}/prices` | admin |
| POST | `/v1/admin/catalog/packages/{packageId}/sync` | admin |
| POST | `/v1/admin/catalog/packages/{packageId}/deactivate` | admin |
| POST | `/v1/admin/catalog/one-time` | admin |
| POST | `/v1/admin/catalog/one-time/{offerId}/prices` | admin |
| POST | `/v1/admin/catalog/one-time/{offerId}/sync` | admin |
| POST | `/v1/admin/catalog/one-time/{offerId}/deactivate` | admin |
| POST | `/v1/admin/catalog/sync` | admin |
| POST | `/v1/admin/catalog/seed` | admin |
| POST | `/internal/webhooks/stripe` | webhook |

Checkout subscription and credit-package responses are `{ id, url }` with status 201. Guest order creation requires `Idempotency-Key`. Errors are `{ code, message, retryable, correlation_id }`. Codes are listed in [Errors](errors.md).
