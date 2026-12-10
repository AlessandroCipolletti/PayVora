# SDK API

Import the server from `payvora/server`. Import the HTTP adapter from `payvora/http`. Do not call Stripe from the host when a Payvora method already does.

```ts
import { createPayvora, defineService, seedStarterCatalog, inspectProject, planIntegration, validateIntegration, getDiagnostics } from 'payvora/server'
import { createPayvoraHandler } from 'payvora/http'
```

`createPayvora(config)` does not migrate. Call `payvora.migrate()` or `payvora migrate` once per deploy. `seedStarterCatalog(payvora)` writes the placeholder catalog and ignores only a missing Stripe config or a refused live mode.

`inspectProject`, `planIntegration`, `validateIntegration`, and `getDiagnostics` wrap the CLI checks. `planIntegration` is a dry run.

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

`orders.create` returns `accessToken` once. Then `get`, `payCheckout`, `paySpt`, `payMpp`, `cancel`, `receipt`, `requestRefund`. `requestRefund` accepts `amountMinor` up to the amount still collected.

`purchases.payCreditPackage` and `purchases.paySubscription` take `channel: 'checkout' | 'spt' | 'mpp'` and an `accountId`. A pack requires an active renewing subscription. HTTP owner routes call these after `authenticate` supplies `accountId`. A JSON `accountId` does not replace that principal.

## Other namespaces

`discounts.upsert`, `list`, `sync`, `deactivate`, `validate`, `listRedemptions`.

`portal.createSession` accepts `returnUrl` plus `configurationId` or `features` (`allowCancel`, `allowPlanSwitch`, `allowPaymentMethodUpdate`, `allowInvoiceHistory`, `allowCustomerUpdate`). `subscriptions.change`, `previewChange`, `cancel`, `reactivate`, `pause`, `resume`, `renewEarly`, `grantSaveOffer`, `cancelScheduledDowngrade`, `applyDueDowngrades`. `change` accepts `currency` and `prorationMode` (`none`, `stripe_proration`, `unspent_credit_coupon`). `subscriptions.updateSeats` changes the base item quantity. `subscriptions.attachAddon`, `updateAddonQuantity`, and `detachAddon` manage recurring add-on items. Checkout accepts `quantity` and `addons`. A plan with `creditsScaleWithSeats` multiplies its credit grant by the seat count. Add-on credits are added at checkout and renewal. A same-plan month/year switch is allowed. `maintenance.prune` deletes handled webhook inbox rows, published outbox rows, expired challenges, and settled reservations older than the retention window. A dry run returns the same counts and deletes nothing. Pending and dead-letter outbox rows, failed webhooks, active holds, and the ledger, payments, orders, purchases, and audit log stay. The worker runs it only when `retention.autoPruneInWorker` is true. `payvora prune` does the same, and `--dry-run` counts without deleting. An upgrade that needs 3DS returns `requires_action` and does not mark the account past due.

`credits.tryDebit`, `grant`, and `refund` keep their existing arguments. `refund` accepts `originalDebitKey` to put credits back on the lots that were spent. `getBalance` returns available, reserved, debt, net available, frozen, and per-bucket totals. When `allowNegativeCreditBalance` is on, a clawback that cannot recover spent credits records that shortfall as debt, and the next credit grant repays it before minting a lot. `blockDebitWhenInDebt` refuses debits and new holds while debt remains. `credits.reserve`, `capture`, and `release` hold credits for a job and settle or return them. `expireDueReservations` returns holds whose time limit has passed. `listLedger` pages the history. `expireDueLots` closes lots whose expiry has passed. A plan `rolloverPolicy` decides how unused plan credits carry into the next renewal, upgrade, downgrade, early renewal, or monthly drip. `annualCreditReleaseMode` defaults to `upfront`. Set it to `monthly_drip` on a plan or catalog entry so an annual subscription grants one twelfth per calendar month. `credits.processDueDrips` issues the drips that are due, and `reconcile --apply` does the same. `accounts.setSpendingLimit` and `getSpendingLimitUsage` cap debits for a UTC day, week, or month. `purchases.buyCreditPackageOffSession` charges the saved card and falls back to Checkout. Account status includes the credit breakdown.

`checkout.createSubscription` accepts optional `trialPeriodDays` for a Stripe-native trial. `trials.createSetupIntent`, `start`, `replacePaymentMethod`, `switchTargetPlan`, `convertNow`, `cancel`, and `processDue` run a card-required trial. `beforeStartTrial` lets the host refuse a card. A failed-card cap cancels further SetupIntents.

`catalogs.createDraft`, `upsertEntry`, `deleteDraft`, and `publish` version a catalog. `catalogs.resolveForAccount` picks a cohort, an active overlay, the account's bound catalog, or the published default. Checkout and subscription updates stamp the catalog id, entry id, and config hash on the Stripe subscription.

`admin.vouchers.createBatch` creates a shared code or up to 1,000 personal codes. `disableBatch`, `disableCode`, `extendExpiry`, `topUpBatch`, `revokeBatch`, and `revokeCode` manage the batch. `vouchers.redeem` grants a promo credit lot. `vouchers.expireDue` ends grants whose batch expiry has passed. Payvora emits the events and does not email the codes.

`admin.listAccounts`, `listPayments`, `listAudit`, `grantCredits`, `refund`, `createCustomContract`, `assignManualPlan`, `updateManualPlanExpiry`, `changePlan`, `adjustCredits`, `forgiveCreditDebt`, `clearPastDue`, `blockAccount`, `unblockAccount`. `refund` accepts an order, purchase, payment log, Stripe invoice, or payment intent, and an optional credit clawback of `none`, `unspent_bonus_only`, or `unspent_full`. `invoices.list` and `invoices.get` read Stripe invoices for the account. `accounts.listTaxIds`, `addTaxId`, and `deleteTaxId` manage customer tax IDs. Set `stripe.tax.mode` to `stripe_tax` to send Stripe Automatic Tax on Checkout and off-session invoices, and `stripe.tax.onCalculationError` to `charge_untaxed` to retry without tax when calculation fails. `stripe_tax` requires `stripe.tax.defaultTaxBehavior`. `reportingCurrency` plus `fxRateProvider` fills reporting totals on payment logs. `discounts` accepts repeating, forever, and one-time rules, several plans, and `resolveBestOffer` for a single best code. Checkout accepts `allowPromotionCodes` when no code is already applied.

`registerService` / `defineService`. `services.list`, `services.get`. `fulfillment.runOnce` claims one async job in the current process. The CLI worker loads handlers from `--register` before it claims.

`webhooks.handleRaw` verifies `stripe-signature`. `webhooks.handleEvent` is for a trusted event, including FakeStripe. `discovery.paymentCapabilities`, `discovery.merchantLlms`, `discovery.openapi`. `reconcile({ dryRun, enableTaxOnExistingSubscriptions })`. The tax flag is the only call that enables automatic tax on a subscription that does not already have it. The result `tax.notice` says that exclusive prices can change what existing customers pay. `dryRun: false` replaces unspecified prices and does not enable that tax.

`events.on(type | '*', handler)` and `events.off` register post-commit listeners. `outbox.processBatch`, `outbox.listDeadLetters`, and `outbox.replay` deliver the durable outbox. See [Events](events.md).

Buyer and MCP are separate entrypoints. See [Buyer](../agents/buyer.md) and [MCP](../agents/mcp.md).

`catalog.listAddons`, `syncAddon`, and `upsertAddon` manage recurring add-ons. `accounts.updateCustomer` updates the Stripe customer. `accounts.transferOwnership` replaces that customer. `accounts.expireDueManualPlans` ends manual grants past their expiry. `credits.rollPlanLots` applies the rollover policy. `trials.completeFromSubscription`, `noteSetupFailed`, and `noteTrialEnding` record Stripe trial outcomes. `catalogs.termsFor`, `metadataFor`, and `perPeriodCredits` read a published catalog entry.

`recordEvent` writes one domain event. `withEvents` runs a function and flushes the events it records. `readyPromise` resolves after open. `doctor` reports schema, driver, and Stripe version checks. `redactedConfig` returns the config without secrets. `Payvora.fromEnv` builds a client from `PAYVORA_*`.

Public functions and classes: `createPayvora`, `defineService`, `seedStarterCatalog`, `inspectProject`, `planIntegration`, `validateIntegration`, `getDiagnostics`, `configFromEnv`, `createPayvoraHandler`, `createBuyer`, `createMcpServer`, `serveMcp`, `createTestPayvora`, `readManifest`, `FakeStripe`, `RealStripe`, `parseStripeEvent`, `signStripeHeader`, `verifyStripeSignature`. `STRIPE_API_VERSION` is `2026-11-18.endive`. `HTTP_ROUTES` lists the handler paths. `REQUIRED_SCHEMA_VERSION` is the previous global schema that adoption recognizes. `payvora migrate status` reports each feature baseline.

`createBuyer` returns `listServices`, `getService`, `getResult`, `requestRefund`, `paymentCapabilities`, `quote`, `listPlans`, `listCreditPackages`, `listOneTimePrices`, `cancel`, `receipt`, `getAccount`, `payCreditPackage`, `paySubscription`, `createOrder`, `getOrder`, `payCheckout`, `paySpt`, and `payMpp`.
