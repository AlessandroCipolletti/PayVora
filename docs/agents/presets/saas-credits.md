# Preset saas-credits

Pass this literal to `createPayvora`. A string from the environment stays the full client. `PAYVORA_FEATURES` must match the literal.

```ts
import { configFromEnv, createPayvora } from 'payvora/server'

const payvora = createPayvora({
  ...configFromEnv(),
  features: 'saas-credits',
})
```

`saas-credits` installs 5 selectable features, 22 tables, and 73 routes.

## Add a feature later

Change the literal to `saas-credits,trials`. Run `payvora features enable trials --plan`, then `--apply`, and read that feature in [Features](../../features.md).

## Methods

Call a method only when it is in this table.

| Method | Feature |
| --- | --- |
| `accounts.addTaxId` | core |
| `accounts.deleteTaxId` | core |
| `accounts.ensure` | core |
| `accounts.get` | core |
| `accounts.getSpendingLimitUsage` | credits |
| `accounts.listTaxIds` | core |
| `accounts.setSpendingLimit` | credits |
| `accounts.transferOwnership` | core |
| `accounts.updateCustomer` | core |
| `accounts.updateSettings` | subscriptions |
| `admin.adjustCredits` | credits |
| `admin.blockAccount` | core |
| `admin.changePlan` | subscriptions |
| `admin.clearPastDue` | subscriptions |
| `admin.grantCredits` | credits |
| `admin.listAccounts` | core |
| `admin.listAudit` | core |
| `admin.listPayments` | core |
| `admin.prune` | core |
| `admin.refund` | core |
| `admin.unblockAccount` | core |
| `buyer.getAccount` | core |
| `buyer.listCreditPackages` | catalog |
| `buyer.listOneTimePrices` | catalog |
| `buyer.listPlans` | catalog |
| `buyer.payCreditPackage` | account-purchases |
| `buyer.paymentCapabilities` | core |
| `buyer.paySubscription` | account-purchases |
| `catalog.deactivateCreditPackage` | catalog |
| `catalog.deactivateOneTime` | catalog |
| `catalog.deactivatePlan` | catalog |
| `catalog.getPlan` | catalog |
| `catalog.listCreditPackagePrices` | catalog |
| `catalog.listCreditPackages` | catalog |
| `catalog.listOneTimePrices` | catalog |
| `catalog.listPlanPrices` | catalog |
| `catalog.listPlans` | catalog |
| `catalog.listPublicPlans` | catalog |
| `catalog.syncAll` | catalog |
| `catalog.syncCreditPackage` | catalog |
| `catalog.syncOneTimePrice` | catalog |
| `catalog.syncPlan` | catalog |
| `catalog.upsertCreditPackage` | catalog |
| `catalog.upsertCreditPackagePrice` | catalog |
| `catalog.upsertOneTimeCurrency` | catalog |
| `catalog.upsertOneTimePrice` | catalog |
| `catalog.upsertPlan` | catalog |
| `catalog.upsertPlanPrice` | catalog |
| `catalogs.metadataFor` | core |
| `catalogs.perPeriodCredits` | core |
| `catalogs.termsFor` | core |
| `checkout.createCreditPackage` | account-purchases |
| `checkout.createOneTime` | account-purchases |
| `checkout.createSubscription` | subscriptions |
| `credits.expireDueLots` | credits |
| `credits.getBalance` | credits |
| `credits.grant` | credits |
| `credits.listLedger` | credits |
| `credits.refund` | credits |
| `credits.rollPlanLots` | credits |
| `credits.tryDebit` | credits |
| `discounts.deactivate` | discounts |
| `discounts.list` | discounts |
| `discounts.listRedemptions` | discounts |
| `discounts.resolveBestOffer` | discounts |
| `discounts.sync` | discounts |
| `discounts.upsert` | discounts |
| `discounts.validate` | discounts |
| `discovery.merchantLlms` | core |
| `discovery.openapi` | core |
| `discovery.paymentCapabilities` | core |
| `events.off` | core |
| `events.on` | core |
| `http.createPayvoraHandler` | core |
| `http.expressMiddleware` | core |
| `invoices.get` | core |
| `invoices.list` | core |
| `maintenance.prune` | core |
| `manifest.readManifest` | core |
| `outbox.listDeadLetters` | core |
| `outbox.processBatch` | core |
| `outbox.replay` | core |
| `payvora.close` | core |
| `payvora.doctor` | core |
| `payvora.fromEnv` | core |
| `payvora.migrate` | core |
| `payvora.readyPromise` | core |
| `payvora.reconcile` | core |
| `payvora.recordEvent` | core |
| `payvora.redactedConfig` | core |
| `payvora.withEvents` | core |
| `portal.createSession` | subscriptions |
| `purchases.buyCreditPackageOffSession` | account-purchases |
| `purchases.payCreditPackage` | account-purchases |
| `purchases.paySubscription` | account-purchases |
| `server.configFromEnv` | core |
| `server.createPayvora` | core |
| `server.getDiagnostics` | core |
| `server.HTTP_ROUTES` | core |
| `server.inspectProject` | core |
| `server.Payvora` | core |
| `server.planIntegration` | core |
| `server.REQUIRED_SCHEMA_VERSION` | core |
| `server.seedStarterCatalog` | catalog |
| `server.validateIntegration` | core |
| `stripe.FakeStripe` | core |
| `stripe.parseStripeEvent` | core |
| `stripe.RealStripe` | core |
| `stripe.signStripeHeader` | core |
| `stripe.STRIPE_API_VERSION` | core |
| `stripe.verifyStripeSignature` | core |
| `subscriptions.applyDueDowngrades` | subscriptions |
| `subscriptions.cancel` | subscriptions |
| `subscriptions.cancelScheduledDowngrade` | subscriptions |
| `subscriptions.change` | subscriptions |
| `subscriptions.grantSaveOffer` | subscriptions |
| `subscriptions.pause` | subscriptions |
| `subscriptions.previewChange` | subscriptions |
| `subscriptions.reactivate` | subscriptions |
| `subscriptions.renewEarly` | subscriptions |
| `subscriptions.resume` | subscriptions |
| `testing.createTestPayvora` | core |
| `testing.FakeStripe` | core |
| `testing.signStripeHeader` | core |
| `webhooks.handleEvent` | core |
| `webhooks.handleRaw` | core |

## Routes

- `GET /health`
- `GET /v1/powered-by`
- `GET /v1/accounts/{accountId}`
- `PATCH /v1/accounts/{accountId}/customer`
- `POST /v1/accounts/{accountId}/transfer-ownership`
- `GET /v1/admin/accounts`
- `GET /v1/admin/payments`
- `GET /v1/admin/audit`
- `GET /v1/admin/outbox/dead-letters`
- `POST /v1/admin/outbox/{id}/replay`
- `POST /v1/admin/accounts/{accountId}/block`
- `POST /v1/admin/accounts/{accountId}/unblock`
- `POST /internal/webhooks/stripe`
- `GET /v1/payment-capabilities`
- `GET /v1/accounts/{accountId}/invoices`
- `GET /v1/accounts/{accountId}/invoices/{invoiceId}`
- `GET /v1/accounts/{accountId}/tax-ids`
- `POST /v1/accounts/{accountId}/tax-ids`
- `DELETE /v1/accounts/{accountId}/tax-ids/{taxId}`
- `POST /v1/admin/refunds`
- `POST /v1/admin/maintenance/prune`
- `GET /llms.txt`
- `GET /openapi.json`
- `GET /v1/plans`
- `GET /v1/credit-packages`
- `GET /v1/one-time-prices`
- `POST /v1/admin/catalog/plans`
- `POST /v1/admin/catalog/plans/{planId}/prices`
- `POST /v1/admin/catalog/plans/{planId}/sync`
- `POST /v1/admin/catalog/plans/{planId}/deactivate`
- `POST /v1/admin/catalog/packages`
- `POST /v1/admin/catalog/packages/{packageId}/prices`
- `POST /v1/admin/catalog/packages/{packageId}/sync`
- `POST /v1/admin/catalog/packages/{packageId}/deactivate`
- `POST /v1/admin/catalog/one-time`
- `POST /v1/admin/catalog/one-time/{offerId}/prices`
- `POST /v1/admin/catalog/one-time/{offerId}/sync`
- `POST /v1/admin/catalog/one-time/{offerId}/deactivate`
- `POST /v1/admin/catalog/sync`
- `POST /v1/admin/catalog/seed`
- `POST /v1/credits/debit`
- `POST /v1/admin/credits/grant`
- `POST /v1/admin/accounts/{accountId}/credits/adjust`
- `GET /v1/accounts/{accountId}/credits/balance`
- `GET /v1/accounts/{accountId}/credits/ledger`
- `PUT /v1/accounts/{accountId}/spending-limit`
- `GET /v1/accounts/{accountId}/spending-limit`
- `GET /v1/admin/accounts/{accountId}/credits/ledger`
- `PATCH /v1/accounts/{accountId}/settings`
- `POST /v1/checkout/subscription`
- `POST /v1/portal`
- `POST /v1/subscriptions/change`
- `POST /v1/subscriptions/cancel`
- `POST /v1/subscriptions/reactivate`
- `POST /v1/subscriptions/pause`
- `POST /v1/subscriptions/resume`
- `POST /v1/subscriptions/preview-change`
- `POST /v1/subscriptions/renew-early`
- `POST /v1/subscriptions/save-offer`
- `POST /v1/subscriptions/cancel-scheduled-downgrade`
- `POST /v1/admin/accounts/{accountId}/change-plan`
- `POST /v1/admin/accounts/{accountId}/clear-past-due`
- `POST /v1/checkout/credit-package`
- `POST /v1/checkout/one-time`
- `POST /v1/accounts/{accountId}/purchases/credit-package/off-session`
- `POST /v1/accounts/{accountId}/purchases/credit-package`
- `POST /v1/accounts/{accountId}/purchases/subscription`
- `POST /v1/discounts/validate`
- `GET /v1/admin/discounts`
- `POST /v1/admin/discounts`
- `POST /v1/admin/discounts/{discountId}/sync`
- `POST /v1/admin/discounts/{discountId}/deactivate`
- `GET /v1/admin/discounts/{discountId}/redemptions`

## Stripe events

- `checkout.session.completed`
- `payment_intent.*`
- `charge.dispute.*`
- `charge.refunded`
- `invoice.paid`
- `invoice.marked_uncollectible`
- `invoice.payment_failed`
- `subscription_schedule.completed`
- `subscription_schedule.released`
- `subscription_schedule.canceled`
- `setup_intent.succeeded`
- `customer.subscription.updated`
- `customer.subscription.deleted`

## Read next

- [Owner billing](../../recipes/owner-billing.md)
- [Credits](../../guides/credits.md)
- [Subscription lifecycle](../../guides/subscription-lifecycle.md)
- [Discounts and portal](../../guides/discounts-portal.md)
- [Checkout](../../guides/checkout.md)
- [Host integration](../host-integration.md)
- [Configuration](../../configuration.md)
- [Webhooks](../../guides/webhooks.md)
- [Storage and migrations](../../guides/storage-and-migrations.md)
- [Refunds and tax IDs](../../guides/refunds-and-tax-ids.md)
- [Tax](../../guides/tax.md)
- [Worker and reconciliation](../../guides/worker-and-reconciliation.md)

Do not open a guide this page does not list.
