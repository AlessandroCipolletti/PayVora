# Preset paid-api

Pass this literal to `createPayvora`. A string from the environment stays the full client. `PAYVORA_FEATURES` must match the literal.

```ts
import { configFromEnv, createPayvora } from 'payvora/server'

const payvora = createPayvora({
  ...configFromEnv(),
  features: 'paid-api',
})
```

`paid-api` installs 3 selectable features, 21 tables, and 52 routes.

## Add a feature later

Change the literal to `paid-api,discounts`. Run `payvora features enable discounts --plan`, then `--apply`, and read that feature in [Features](../../features.md).

## Methods

Call a method only when it is in this table.

| Method | Feature |
| --- | --- |
| `accounts.addTaxId` | core |
| `accounts.deleteTaxId` | core |
| `accounts.ensure` | core |
| `accounts.get` | core |
| `accounts.listTaxIds` | core |
| `accounts.transferOwnership` | core |
| `accounts.updateCustomer` | core |
| `admin.blockAccount` | core |
| `admin.listAccounts` | core |
| `admin.listAudit` | core |
| `admin.listPayments` | core |
| `admin.prune` | core |
| `admin.refund` | core |
| `admin.unblockAccount` | core |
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
| `buyer.paymentCapabilities` | core |
| `buyer.payMpp` | agent-payments |
| `buyer.paySpt` | agent-payments |
| `buyer.quote` | guest-orders |
| `buyer.receipt` | guest-orders |
| `buyer.requestRefund` | guest-orders |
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

## Stripe events

- `checkout.session.completed`
- `payment_intent.*`
- `charge.dispute.*`
- `charge.refunded`

## Read next

- [Paid API](../../recipes/paid-api.md)
- [Direct SPT](../../guides/direct-spt.md)
- [Machine payments](../../guides/mpp.md)
- [Guest orders](../../guides/guest-orders.md)
- [Checkout](../../guides/checkout.md)
- [Host integration](../host-integration.md)
- [Configuration](../../configuration.md)
- [Webhooks](../../guides/webhooks.md)
- [Storage and migrations](../../guides/storage-and-migrations.md)
- [Refunds and tax IDs](../../guides/refunds-and-tax-ids.md)
- [Tax](../../guides/tax.md)
- [Worker and reconciliation](../../guides/worker-and-reconciliation.md)

Do not open a guide this page does not list.
