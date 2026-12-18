# SDK API

Import the server from `payvora/server`. Import the HTTP adapter from `payvora/http`. Do not call Stripe from the host when a Payvora method already does.

```ts
import { createPayvora, defineService, seedStarterCatalog, inspectProject, planIntegration, validateIntegration, getDiagnostics } from 'payvora/server'
import { createPayvoraHandler, expressMiddleware } from 'payvora/http'
```

A literal `features` value narrows `createPayvora` to that preset. Read `docs/agents/presets/<name>.md` and call only the methods it lists. This page is the full surface, for `features: 'all'` and for a string taken from the environment.

`expressMiddleware(handler)` is the Express and `node:http` mount. Call it before `express.json()`. It forwards the raw body, including `POST /internal/webhooks/stripe`.

`createPayvora(config)` does not migrate. Call `payvora.migrate()` or `payvora migrate` once per deploy. `seedStarterCatalog(payvora)` writes the placeholder catalog. Credit packs, top-ups, and the sample service are written only when those features are on. It ignores only a missing Stripe config or a refused live mode.

`inspectProject`, `planIntegration`, `validateIntegration`, and `getDiagnostics` wrap the CLI checks. `planIntegration` is a dry run of `init` and needs `preset` or `features`. `inspectProject` sets `warning` when the suggested preset is `all` only because the host files do not name a product.

## Catalog

`upsertPlan`, `upsertPlanPrice`, `upsertPlanOveragePrice`, `listPlanPrices`, `upsertPlanTopUp`, `syncPlan`, `deactivatePlan`, `listPlans`, `getPlan`, `listPublicPlans`. A plan can set `overageMode` to `metered` and a billing threshold. `accounts.updateSettings` can set `overageEnabled`.

`upsertCreditPackage`, `upsertCreditPackagePrice`, `listCreditPackagePrices`, `syncCreditPackage`, `deactivateCreditPackage`, `listCreditPackages`.

`upsertOneTimePrice` creates the offer. `upsertOneTimeCurrency` sets another currency, including `creditsGranted`. `listOneTimePrices`, `syncOneTimePrice`, `deactivateOneTime`.

`syncAll` syncs every active plan, package, and one-time offer. Public lists omit rows that have no Stripe price.

## Accounts, credits, checkout

`accounts.ensure`, `accounts.get`, `accounts.updateSettings`.

`credits.grant`, `credits.tryDebit`, `credits.tryDebitWithAutoTopUp`, `credits.refund`. Debit and grant are idempotent on `idempotencyKey`.

`checkout.createSubscription`, `checkout.createCreditPackage`, `checkout.createOneTime` return `{ id, url }`. Treat the browser return as untrusted. Grants run from the webhook.

## Quotes and orders

`quotes.create` takes `serviceId` or `oneTimePriceId`, not both. An optional `accountId` is set by the host, not by a guest body.

`orders.create` returns `OrderCreateResult` and includes `accessToken` once. A replay of the same idempotency key returns that result without the token. Then `get`, `payCheckout`, `paySpt`, `payMpp`, `cancel`, `receipt`, `requestRefund`. `get` returns `OrderRow`. `cancel` returns `PublicOrder`. `requestRefund` accepts `amountMinor` up to the amount still collected. The row types are in [Typed results](../agents/types.md).

`purchases.payCreditPackage` and `purchases.paySubscription` take `channel: 'checkout' | 'spt' | 'mpp'` and an `accountId`. A pack requires an active renewing subscription. HTTP owner routes call these after `authenticate` supplies `accountId`. A JSON `accountId` does not replace that principal.

## Other namespaces

`discounts.upsert`, `list`, `sync`, `deactivate`, `validate`, `listRedemptions`.

`portal.createSession` accepts `returnUrl` plus `configurationId` or `features` (`allowCancel`, `allowPlanSwitch`, `allowPaymentMethodUpdate`, `allowInvoiceHistory`, `allowCustomerUpdate`). `subscriptions.change`, `previewChange`, `cancel`, `reactivate`, `pause`, `resume`, `renewEarly`, `grantSaveOffer`, `cancelScheduledDowngrade`, `applyDueDowngrades`. `change` accepts `currency` and `prorationMode` (`none`, `stripe_proration`, `unspent_credit_coupon`). `subscriptions.updateSeats` changes the base item quantity. `subscriptions.attachAddon`, `updateAddonQuantity`, and `detachAddon` manage recurring add-on items. Checkout accepts `quantity` and `addons`. A plan with `creditsScaleWithSeats` multiplies its credit grant by the seat count. Add-on credits are added at checkout and renewal. A same-plan month/year switch is allowed. `maintenance.prune` deletes handled webhook inbox rows, published outbox rows, expired challenges, and settled reservations older than the retention window. A dry run returns the same counts and deletes nothing. Pending and dead-letter outbox rows, failed webhooks, active holds, and the ledger, payments, orders, purchases, and audit log stay. The worker runs it only when `retention.autoPruneInWorker` is true. `payvora prune` does the same, and `--dry-run` counts without deleting. An upgrade that needs 3DS returns `requires_action` and does not mark the account past due.

`credits.tryDebit`, `grant`, and `refund` keep their existing arguments. `refund` accepts `originalDebitKey` to put credits back on the lots that were spent. `getBalance` returns available, reserved, debt, net available, frozen, and per-bucket totals. When `allowNegativeCreditBalance` is on, a clawback that cannot recover spent credits records that shortfall as debt, and the next credit grant repays it before minting a lot. `blockDebitWhenInDebt` refuses debits and new holds while debt remains. `credits.reserve`, `capture`, and `release` hold credits for a job and settle or return them. `expireDueReservations` returns holds whose time limit has passed. `listLedger` pages the history. `expireDueLots` closes lots whose expiry has passed. A plan `rolloverPolicy` decides how unused plan credits carry into the next renewal, upgrade, downgrade, early renewal, or monthly drip. `annualCreditReleaseMode` defaults to `upfront`. Set it to `monthly_drip` on a plan or catalog entry so an annual subscription grants one twelfth per calendar month. `credits.processDueDrips` issues the drips that are due, and `reconcile --apply` does the same. `accounts.setSpendingLimit` and `getSpendingLimitUsage` cap debits for a UTC day, week, or month. `purchases.buyCreditPackageOffSession` charges the saved card and falls back to Checkout. Account status includes the credit breakdown.

`checkout.createSubscription` accepts optional `trialPeriodDays` for a Stripe-native trial. `trials.createSetupIntent`, `start`, `replacePaymentMethod`, `switchTargetPlan`, `convertNow`, `cancel`, and `processDue` run a card-required trial. `trials.createSetupIntent` and `stripe.createSetupIntent` accept optional `allowedPaymentMethodTypes`. Omit it to follow the payment methods enabled in the Stripe Dashboard. Pass Stripe type ids such as `['card']` to restrict the SetupIntent. See [Trials](../guides/trials.md). `trials.getForAccount` returns the open trial as an `AccountTrialView`, or `null`. `trials.listForAccount` returns `AccountTrialView` rows for that account, newest first, including converted, canceled, and failed rows. `accounts.get` includes `activeTrial` as an `ActiveTrialSummary`, or `null` when no trial is open or the `trials` feature is disabled. Both types are exported from `payvora/types`. A `converting` trial stays open until the charge finishes. During an active SetupIntent trial the account `status` is `trialing` and `stripeSubscriptionId` is `null` until conversion. `beforeStartTrial` lets the host refuse a card. A failed-card cap cancels further SetupIntents.

`catalogs.createDraft`, `upsertEntry`, `deleteDraft`, and `publish` version a catalog. `catalogs.resolveForAccount` picks a cohort, an active overlay, the account's bound catalog, or the published default. Checkout and subscription updates stamp the catalog id, entry id, and config hash on the Stripe subscription.

`admin.vouchers.createBatch` creates a shared code or up to 1,000 personal codes. `disableBatch`, `disableCode`, `extendExpiry`, `topUpBatch`, `revokeBatch`, and `revokeCode` manage the batch. `vouchers.redeem` grants a promo credit lot. `vouchers.expireDue` ends grants whose batch expiry has passed. Payvora emits the events and does not email the codes.

`admin.listAccounts`, `listPayments`, `listAudit`, `grantCredits`, `refund`, `createCustomContract`, `assignManualPlan`, `updateManualPlanExpiry`, `changePlan`, `adjustCredits`, `forgiveCreditDebt`, `clearPastDue`, `blockAccount`, `unblockAccount`. `listPayments` returns `Page<PaymentRow>`. `listAudit` returns `Page<AuditRow>`. Import both row types from `payvora/types`. The field list is [Typed results](../agents/types.md). `refund` accepts an order, purchase, payment log, Stripe invoice, or payment intent, and an optional credit clawback of `none`, `unspent_bonus_only`, or `unspent_full`. `invoices.list` and `invoices.get` read Stripe invoices for the account. `accounts.listTaxIds`, `addTaxId`, and `deleteTaxId` manage customer tax IDs. Set `stripe.tax.mode` to `stripe_tax` to send Stripe Automatic Tax on Checkout and off-session invoices, and `stripe.tax.onCalculationError` to `charge_untaxed` to retry without tax when calculation fails. `stripe_tax` requires `stripe.tax.defaultTaxBehavior`. `reportingCurrency` plus `fxRateProvider` fills reporting totals on payment logs. `discounts` accepts repeating, forever, and one-time rules, several plans, and `resolveBestOffer` for a single best code. Checkout accepts `allowPromotionCodes` when no code is already applied.

`registerService` / `defineService`. `services.list` returns `ServiceRow[]`. `services.get` returns `ServiceRow` or `null`. `fulfillment.runOnce` claims one async job in the current process. The CLI worker loads handlers from `--register` before it claims.

`webhooks.handleRaw` verifies `stripe-signature`. `webhooks.handleEvent` is for a trusted event, including FakeStripe. `discovery.paymentCapabilities`, `discovery.merchantLlms`, `discovery.openapi`. `reconcile({ dryRun, enableTaxOnExistingSubscriptions })`. The tax flag is the only call that enables automatic tax on a subscription that does not already have it. The result `tax.notice` says that exclusive prices can change what existing customers pay. `dryRun: false` replaces unspecified prices and does not enable that tax.

`events.on(type | '*', handler)` and `events.off` register post-commit listeners. `outbox.processBatch`, `outbox.listDeadLetters`, and `outbox.replay` deliver the durable outbox. `listDeadLetters` returns `Page<OutboxRow>`. See [Events](events.md) and [Typed results](../agents/types.md).

Buyer and MCP are separate entrypoints. See [Buyer](../agents/buyer.md) and [MCP](../agents/mcp.md).

`catalog.listAddons`, `syncAddon`, and `upsertAddon` manage recurring add-ons. `accounts.updateCustomer` updates the Stripe customer. `accounts.transferOwnership` replaces that customer. `accounts.expireDueManualPlans` ends manual grants past their expiry. `credits.rollPlanLots` applies the rollover policy. `trials.completeFromSubscription`, `noteSetupFailed`, and `noteTrialEnding` record Stripe trial outcomes. `catalogs.termsFor`, `metadataFor`, and `perPeriodCredits` read a published catalog entry.

`recordEvent` writes one domain event. `withEvents` runs a function and flushes the events it records. `readyPromise` resolves after open. `doctor` reports schema, driver, and Stripe version checks. `redactedConfig` returns the config without secrets. `Payvora.fromEnv` builds a client from `PAYVORA_*`.

Public functions and classes: `createPayvora`, `defineService`, `seedStarterCatalog`, `inspectProject`, `planIntegration`, `validateIntegration`, `getDiagnostics`, `configFromEnv`, `createPayvoraHandler`, `expressMiddleware`, `createBuyer`, `createMcpServer`, `serveMcp`, `createTestPayvora`, `readManifest`, `FakeStripe`, `RealStripe`, `parseStripeEvent`, `signStripeHeader`, `verifyStripeSignature`. `STRIPE_API_VERSION` is `2026-11-18.endive`. `HTTP_ROUTES` lists the always-on handler paths. `GET /v1/powered-by` is served only when `publicUsageEndpoint.enabled` is true. `REQUIRED_SCHEMA_VERSION` is the previous global schema that adoption recognizes. `payvora migrate status` reports each feature baseline.

`createBuyer` returns `listServices`, `getService`, `getResult`, `requestRefund`, `paymentCapabilities`, `quote`, `listPlans`, `listCreditPackages`, `listOneTimePrices`, `cancel`, `receipt`, `getAccount`, `payCreditPackage`, `paySubscription`, `createOrder`, `getOrder`, `payCheckout`, `paySpt`, and `payMpp`.

## Method features

The feature is the registry owner. `core` is always on.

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
