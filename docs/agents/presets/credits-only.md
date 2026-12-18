# Preset credits-only

Pass this literal to `createPayvora`. A string from the environment stays the full client. `PAYVORA_FEATURES` must match the literal.

```ts
import { configFromEnv, createPayvora } from 'payvora/server'

const payvora = createPayvora({
  ...configFromEnv(),
  features: 'credits-only',
})
```

`credits-only` installs 1 selectable features, 12 tables, and 31 routes.

## Add a feature later

Change the literal to `credits-only,vouchers`. Run `payvora features enable vouchers --plan`, then `--apply`, and read that feature in [Features](../../features.md).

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
| `admin.adjustCredits` | credits |
| `admin.blockAccount` | core |
| `admin.grantCredits` | credits |
| `admin.listAccounts` | core |
| `admin.listAudit` | core |
| `admin.listPayments` | core |
| `admin.prune` | core |
| `admin.refund` | core |
| `admin.unblockAccount` | core |
| `buyer.getAccount` | core |
| `buyer.paymentCapabilities` | core |
| `catalogs.metadataFor` | core |
| `catalogs.perPeriodCredits` | core |
| `catalogs.termsFor` | core |
| `credits.expireDueLots` | credits |
| `credits.getBalance` | credits |
| `credits.grant` | credits |
| `credits.listLedger` | credits |
| `credits.refund` | credits |
| `credits.rollPlanLots` | credits |
| `credits.tryDebit` | credits |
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
| `server.configFromEnv` | core |
| `server.createPayvora` | core |
| `server.getDiagnostics` | core |
| `server.HTTP_ROUTES` | core |
| `server.inspectProject` | core |
| `server.Payvora` | core |
| `server.planIntegration` | core |
| `server.REQUIRED_SCHEMA_VERSION` | core |
| `server.validateIntegration` | core |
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
- `POST /v1/credits/debit`
- `POST /v1/admin/credits/grant`
- `POST /v1/admin/accounts/{accountId}/credits/adjust`
- `GET /v1/accounts/{accountId}/credits/balance`
- `GET /v1/accounts/{accountId}/credits/ledger`
- `PUT /v1/accounts/{accountId}/spending-limit`
- `GET /v1/accounts/{accountId}/spending-limit`
- `GET /v1/admin/accounts/{accountId}/credits/ledger`

## Stripe events

- `checkout.session.completed`
- `payment_intent.*`
- `charge.dispute.*`
- `charge.refunded`

## Read next

- [Credits](../../guides/credits.md)
- [Host integration](../host-integration.md)
- [Configuration](../../configuration.md)
- [Webhooks](../../guides/webhooks.md)
- [Storage and migrations](../../guides/storage-and-migrations.md)
- [Refunds and tax IDs](../../guides/refunds-and-tax-ids.md)
- [Tax](../../guides/tax.md)
- [Worker and reconciliation](../../guides/worker-and-reconciliation.md)

Do not open a guide this page does not list.
