# Preset all

Pass this literal to `createPayvora`. A string from the environment stays the full client. `PAYVORA_FEATURES` must match the literal.

```ts
import { configFromEnv, createPayvora } from 'payvora/server'

const payvora = createPayvora({
  ...configFromEnv(),
  features: 'all',
})
```

`all` installs 18 selectable features, 42 tables, and 119 routes.

## Add a feature later

Every selectable feature is already in this literal.

## Methods

Call a method only when it is in this table.

| Method | Feature |
| --- | --- |
| `accounts.addTaxId` | core |
| `accounts.deleteTaxId` | core |
| `accounts.ensure` | core |
| `accounts.expireDueManualPlans` | custom-contracts |
| `accounts.get` | core |
| `accounts.getSpendingLimitUsage` | credits |
| `accounts.listTaxIds` | core |
| `accounts.setSpendingLimit` | credits |
| `accounts.transferOwnership` | core |
| `accounts.updateCustomer` | core |
| `accounts.updateSettings` | subscriptions |
| `admin.adjustCredits` | credits |
| `admin.assignManualPlan` | custom-contracts |
| `admin.blockAccount` | core |
| `admin.changePlan` | subscriptions |
| `admin.clearPastDue` | subscriptions |
| `admin.createCustomContract` | custom-contracts |
| `admin.forgiveCreditDebt` | credit-debt |
| `admin.grantCredits` | credits |
| `admin.listAccounts` | core |
| `admin.listAudit` | core |
| `admin.listPayments` | core |
| `admin.prune` | core |
| `admin.refund` | core |
| `admin.unblockAccount` | core |
| `admin.updateManualPlanExpiry` | custom-contracts |
| `buyer.cancel` | guest-orders |
| `buyer.createBuyer` | guest-orders |
| `buyer.createOrder` | guest-orders |
| `buyer.getAccount` | core |
| `buyer.getOrder` | guest-orders |
| `buyer.getResult` | guest-orders |
| `buyer.getService` | guest-orders |
| `buyer.listCreditPackages` | catalog |
| `buyer.listOneTimePrices` | catalog |
| `buyer.listPlans` | catalog |
| `buyer.listServices` | guest-orders |
| `buyer.payCheckout` | guest-orders |
| `buyer.payCreditPackage` | account-purchases |
| `buyer.paymentCapabilities` | core |
| `buyer.payMpp` | agent-payments |
| `buyer.paySpt` | agent-payments |
| `buyer.paySubscription` | account-purchases |
| `buyer.quote` | guest-orders |
| `buyer.receipt` | guest-orders |
| `buyer.requestRefund` | guest-orders |
| `catalog.deactivateCreditPackage` | catalog |
| `catalog.deactivateOneTime` | catalog |
| `catalog.deactivatePlan` | catalog |
| `catalog.getPlan` | catalog |
| `catalog.listAddons` | addons |
| `catalog.listCreditPackagePrices` | catalog |
| `catalog.listCreditPackages` | catalog |
| `catalog.listOneTimePrices` | catalog |
| `catalog.listPlanPrices` | catalog |
| `catalog.listPlans` | catalog |
| `catalog.listPublicPlans` | catalog |
| `catalog.syncAddon` | addons |
| `catalog.syncAll` | catalog |
| `catalog.syncCreditPackage` | catalog |
| `catalog.syncOneTimePrice` | catalog |
| `catalog.syncPlan` | catalog |
| `catalog.upsertAddon` | addons |
| `catalog.upsertCreditPackage` | catalog |
| `catalog.upsertCreditPackagePrice` | catalog |
| `catalog.upsertOneTimeCurrency` | catalog |
| `catalog.upsertOneTimePrice` | catalog |
| `catalog.upsertPlan` | catalog |
| `catalog.upsertPlanOveragePrice` | metered-overage |
| `catalog.upsertPlanPrice` | catalog |
| `catalog.upsertPlanTopUp` | auto-top-up |
| `catalogs.createDraft` | catalog-versions |
| `catalogs.deleteDraft` | catalog-versions |
| `catalogs.metadataFor` | core |
| `catalogs.perPeriodCredits` | core |
| `catalogs.publish` | catalog-versions |
| `catalogs.resolveForAccount` | catalog-versions |
| `catalogs.termsFor` | core |
| `catalogs.upsertEntry` | catalog-versions |
| `checkout.createCreditPackage` | account-purchases |
| `checkout.createOneTime` | account-purchases |
| `checkout.createSubscription` | subscriptions |
| `credits.capture` | credit-reservations |
| `credits.expireDueLots` | credits |
| `credits.expireDueReservations` | credit-reservations |
| `credits.getBalance` | credits |
| `credits.grant` | credits |
| `credits.listLedger` | credits |
| `credits.processDueDrips` | credit-drips |
| `credits.refund` | credits |
| `credits.release` | credit-reservations |
| `credits.reserve` | credit-reservations |
| `credits.rollPlanLots` | credits |
| `credits.tryDebit` | credits |
| `credits.tryDebitWithAutoTopUp` | auto-top-up |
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
| `fulfillment.runOnce` | guest-orders |
| `http.createPayvoraHandler` | core |
| `http.expressMiddleware` | core |
| `invoices.get` | core |
| `invoices.list` | core |
| `maintenance.prune` | core |
| `manifest.readManifest` | core |
| `mcp.createMcpServer` | guest-orders |
| `mcp.serveMcp` | guest-orders |
| `orders.cancel` | guest-orders |
| `orders.create` | guest-orders |
| `orders.get` | guest-orders |
| `orders.payCheckout` | guest-orders |
| `orders.payMpp` | agent-payments |
| `orders.paySpt` | agent-payments |
| `orders.receipt` | guest-orders |
| `orders.requestRefund` | guest-orders |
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
| `payvora.registerService` | guest-orders |
| `payvora.withEvents` | core |
| `portal.createSession` | subscriptions |
| `purchases.buyCreditPackageOffSession` | account-purchases |
| `purchases.payCreditPackage` | account-purchases |
| `purchases.paySubscription` | account-purchases |
| `quotes.create` | guest-orders |
| `server.configFromEnv` | core |
| `server.createPayvora` | core |
| `server.defineService` | guest-orders |
| `server.getDiagnostics` | core |
| `server.HTTP_ROUTES` | core |
| `server.inspectProject` | core |
| `server.Payvora` | core |
| `server.planIntegration` | core |
| `server.REQUIRED_SCHEMA_VERSION` | core |
| `server.seedStarterCatalog` | catalog |
| `server.validateIntegration` | core |
| `services.get` | guest-orders |
| `services.list` | guest-orders |
| `stripe.FakeStripe` | core |
| `stripe.parseStripeEvent` | core |
| `stripe.RealStripe` | core |
| `stripe.signStripeHeader` | core |
| `stripe.STRIPE_API_VERSION` | core |
| `stripe.verifyStripeSignature` | core |
| `subscriptions.applyDueDowngrades` | subscriptions |
| `subscriptions.attachAddon` | addons |
| `subscriptions.cancel` | subscriptions |
| `subscriptions.cancelScheduledDowngrade` | subscriptions |
| `subscriptions.change` | subscriptions |
| `subscriptions.detachAddon` | addons |
| `subscriptions.grantSaveOffer` | subscriptions |
| `subscriptions.pause` | subscriptions |
| `subscriptions.previewChange` | subscriptions |
| `subscriptions.reactivate` | subscriptions |
| `subscriptions.renewEarly` | subscriptions |
| `subscriptions.resume` | subscriptions |
| `subscriptions.updateAddonQuantity` | addons |
| `subscriptions.updateSeats` | seats |
| `testing.createTestPayvora` | core |
| `testing.FakeStripe` | core |
| `testing.signStripeHeader` | core |
| `trials.cancel` | trials |
| `trials.completeFromSubscription` | trials |
| `trials.convertNow` | trials |
| `trials.createSetupIntent` | trials |
| `trials.getForAccount` | trials |
| `trials.listForAccount` | trials |
| `trials.noteSetupFailed` | trials |
| `trials.noteTrialEnding` | trials |
| `trials.processDue` | trials |
| `trials.replacePaymentMethod` | trials |
| `trials.start` | trials |
| `trials.switchTargetPlan` | trials |
| `vouchers.createBatch` | vouchers |
| `vouchers.disableBatch` | vouchers |
| `vouchers.disableCode` | vouchers |
| `vouchers.expireDue` | vouchers |
| `vouchers.extendExpiry` | vouchers |
| `vouchers.redeem` | vouchers |
| `vouchers.revokeBatch` | vouchers |
| `vouchers.revokeCode` | vouchers |
| `vouchers.topUpBatch` | vouchers |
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
- `POST /v1/accounts/{accountId}/credits/reservations`
- `POST /v1/accounts/{accountId}/credits/reservations/{reservationId}/capture`
- `POST /v1/accounts/{accountId}/credits/reservations/{reservationId}/release`
- `POST /v1/admin/accounts/{accountId}/credits/forgive-debt`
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
- `POST /v1/credits/debit-with-top-up`
- `POST /v1/admin/catalog/plans/{planId}/overage-prices`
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
- `GET /v1/services`
- `GET /v1/services/{serviceId}`
- `POST /v1/quotes`
- `POST /v1/orders`
- `GET /v1/orders/{orderId}`
- `GET /v1/orders/{orderId}/result`
- `POST /v1/orders/{orderId}/pay/checkout`
- `POST /v1/orders/{orderId}/refund-request`
- `POST /v1/orders/{orderId}/cancel`
- `GET /v1/orders/{orderId}/receipt`
- `POST /v1/orders/{orderId}/pay/spt`
- `POST /v1/orders/{orderId}/pay/mpp`
- `POST /v1/admin/accounts/{accountId}/custom-contract`
- `POST /v1/admin/accounts/{accountId}/manual-plan`
- `GET /v1/trials/current`
- `POST /v1/trials/setup-intent`
- `POST /v1/trials/start`
- `POST /v1/trials/replace-payment-method`
- `POST /v1/trials/switch-plan`
- `POST /v1/trials/convert`
- `POST /v1/trials/cancel`
- `GET /v1/catalog/resolve`
- `POST /v1/admin/catalogs`
- `POST /v1/admin/catalogs/{catalogId}/entries`
- `POST /v1/admin/catalogs/{catalogId}/publish`
- `DELETE /v1/admin/catalogs/{catalogId}`
- `POST /v1/accounts/{accountId}/vouchers/redeem`
- `POST /v1/admin/vouchers/batches`
- `POST /v1/admin/vouchers/batches/{batchId}/disable`
- `POST /v1/admin/vouchers/batches/{batchId}/extend-expiry`
- `POST /v1/admin/vouchers/batches/{batchId}/top-up`
- `POST /v1/admin/vouchers/batches/{batchId}/revoke`
- `POST /v1/admin/vouchers/codes/{codeId}/disable`
- `POST /v1/admin/vouchers/codes/{codeId}/revoke`
- `POST /v1/subscriptions/addons`
- `PATCH /v1/subscriptions/addons/{addonId}`
- `DELETE /v1/subscriptions/addons/{addonId}`
- `GET /v1/admin/addons`
- `POST /v1/admin/addons`
- `POST /v1/subscriptions/seats`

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
- `customer.subscription.trial_will_end`
- `setup_intent.setup_failed`

## Read next

- [SDK API](../../reference/sdk-api.md)
- [Features](../../features.md)
- [Credits](../../guides/credits.md)
- [Vouchers](../../guides/vouchers.md)
- [Trials](../../guides/trials.md)
- [Metered overage](../../guides/metered-overage.md)
- [Private plans and contracts](../../guides/private-plans-and-contracts.md)
- [Versioned catalogs](../../guides/versioned-catalogs.md)
- [Direct SPT](../../guides/direct-spt.md)
- [Machine payments](../../guides/mpp.md)
- [Guest orders](../../guides/guest-orders.md)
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
