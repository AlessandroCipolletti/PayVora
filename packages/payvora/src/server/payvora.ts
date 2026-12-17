import type { ModuleHost } from './modules/host.js'
import { createAccounts, createPortal } from './modules/accounts.js'
import { createAdmin } from './modules/admin.js'
import { createTrials } from './modules/trials.js'
import { createVouchers } from './modules/vouchers.js'
import { createCatalog } from './modules/catalog.js'
import { createCatalogs } from './modules/catalogs.js'
import { createCheckout } from './modules/checkout.js'
import { applyCreditMutation, createCredits } from './modules/credits.js'
import { createInvoices } from './modules/invoices.js'
import { createDiscounts } from './modules/discounts.js'
import { createDiscovery } from './modules/discovery.js'
import { createDomainBus } from './modules/events.js'
import { createFulfillment, createOrders, createQuotes } from './modules/orders.js'
import { createPurchases } from './modules/purchases.js'
import { runDoctor, runReconcile } from './modules/reconcile.js'
import { createSubscriptions } from './modules/subscriptions.js'
import { createMaintenance } from './modules/maintenance.js'
import { createWebhooks } from './modules/webhooks.js'
import { configFromEnv, redactConfig, resolveConfig, type LockAdapter, type PayvoraConfigInput, type ResolvedConfig, type PaymentChannel } from '../config.js'
import { PayvoraError } from '../errors.js'
import { activeStateMessage, dormantFeatures, incompleteActivationMessage, incompleteActivations } from '../features/active-state.js'
import type { FeatureId } from '../features/registry.js'
import { featureApi, requireFeature, routeEnabled } from '../features/runtime.js'
import { openDriver } from '../storage/driver.js'
import { REQUIRED_SCHEMA_VERSION } from '../storage/baselines.js'
import type { FeatureMigrationReport } from '../storage/migrations.js'
import { PayvoraStore, type AccountRow, type AttemptRow, type OrderRow } from '../storage/store.js'
import { FakeStripe } from '../stripe/fake.js'
import { RealStripe } from '../stripe/real.js'
import type { StripeEvent, StripePort } from '../stripe/types.js'
import type { PayvoraDomainEvent, PayvoraDomainEventInput, PayvoraEventHandler } from '../types/index.js'
import { publicContracts } from '../validation/contracts.js'
import { guardApi } from '../validation/guard.js'
import { checkInput, checkOutput } from '../validation/schema.js'
import { createMemoryLock } from './modules/locks.js'
import {
  requireSyncedPlanPrice,
  requireSyncedPackagePrice,
  requireSyncedOneTimePrice,
  deactivateCatalog,
  createCatalogQuote,
  fulfillCatalogOrder,
  noteOrderFulfillment,
  payPurchase,
  priceAccountPurchase,
  checkoutPurchase,
  machinePurchase,
  mppPurchase,
  finishMachinePurchase,
  settleAccountPurchase,
  resolvePurchaseChallenge,
  mintPurchaseChallenge,
  settlePurchaseIntent,
} from './payvora-purchases.js'
import {
  refundOrder,
  refundPurchase,
  refundPaymentLog,
  reportingOf,
  requirePackEligible,
  ensureCustomer,
  syncCustomer,
  onCheckoutCompleted,
  activateSubscription,
  cancelReplacedSubscription,
  grantPackage,
  grantOneTime,
  recordRedemption,
  activateCustomCheckout,
  activateSendInvoiceContract,
  onInvoicePaid,
  onSubscriptionUpdated,
  onSubscriptionDeleted,
} from './payvora-billing.js'
import {
  prepareOrderCheckout,
  ensureOrderPrice,
  reserveAttempt,
  markOrderPaid,
  finishOrderPayment,
  applyOrderPayment,
  settleMachineCharge,
  challengeExpired,
  paidMpp,
  rememberMppReceipt,
  confirmMachineCharge,
  failAttemptIfNoCharge,
  releaseUnusedAttempt,
  resolveMppChallenge,
  mintMppChallenge,
  fulfill,
  authorizedOrder,
  publicOrder,
  recoverAttempts,
  recoverPurchases,
  onPaymentIntent,
  onChargeRefunded,
  onDispute,
  expireStripeSessions,
  billingView,
} from './payvora-orders.js'

export interface ServiceDefinition {
  id: string
  version: string
  description: string
  inputSchema: Record<string, any>
  pricing: { type: 'fixed'; amountMinor: number; currency: string; taxBehavior?: 'inclusive' | 'exclusive'; taxCode?: string } | { type: 'dynamic'; currency: string; taxBehavior?: 'inclusive' | 'exclusive'; taxCode?: string; quote: (input: Record<string, unknown>) => Promise<{ amountMinor: number; taxMinor?: number }> | { amountMinor: number; taxMinor?: number } }
  fulfillment: { mode: 'sync' | 'async'; handler: (input: Record<string, unknown>, context: { orderId: string }) => Promise<unknown> | unknown }
}

export interface PayvoraDeps {
  stripe?: StripePort
  lock?: LockAdapter
}

export { REQUIRED_SCHEMA_VERSION }

export class Payvora {
  readonly config: ResolvedConfig
  readonly stripe: StripePort | null
  private readonly lock: LockAdapter
  private storeInstance: PayvoraStore | null = null
  private readonly handlers = new Map<string, ServiceDefinition>()
  private readonly domainEvents = createDomainBus(this as unknown as ModuleHost)
  private readonly ready: Promise<void>

  events = guardApi({
    on: (type: PayvoraDomainEvent['type'] | '*', handler: PayvoraEventHandler) => this.domainEvents.on(type, handler),
    off: (type: PayvoraDomainEvent['type'] | '*', handler: PayvoraEventHandler) => this.domainEvents.off(type, handler),
  }, publicContracts.events)

  outbox = guardApi({
    processBatch: (input?: { limit?: number; leaseMs?: number }) => this.domainEvents.processBatch(input),
    listDeadLetters: (input?: { cursor?: string; limit?: number }) => this.domainEvents.listDeadLetters(input),
    replay: (outboxId: string) => this.domainEvents.replay(outboxId),
  }, publicContracts.outbox)

  recordEvent(input: PayvoraDomainEventInput): Promise<PayvoraDomainEvent> {
    const parsed = checkInput(publicContracts.payvora.recordEvent.args[0]!.schema, input)
    return this.domainEvents.record(parsed as PayvoraDomainEventInput).then((value) => checkOutput(publicContracts.payvora.recordEvent.output, value) as PayvoraDomainEvent)
  }

  withEvents<T>(fn: () => Promise<T>): Promise<T> {
    checkInput(publicContracts.payvora.withEvents.args[0]!.schema, fn)
    return this.domainEvents.withEvents(fn).then((value) => checkOutput(publicContracts.payvora.withEvents.output, value) as T)
  }

  constructor(input: PayvoraConfigInput, deps: PayvoraDeps = {}) {
    this.config = resolveConfig(input)
    this.lock = deps.lock ?? this.config.lock ?? createMemoryLock()
    this.stripe = deps.stripe ?? this.createStripe()
    this.ready = this.open()
    this.retainModuleHost()
  }

  private retainModuleHost(): void {
    void this.withLock
    void this.requireStripe
    void this.channelEnabled
    void this.mutateCredits
    void this.deactivateCatalog
    void this.requireSyncedPlanPrice
    void this.requireSyncedPackagePrice
    void this.requireSyncedOneTimePrice
    void this.createCatalogQuote
    void this.fulfillCatalogOrder
    void this.noteOrderFulfillment
    void this.payPurchase
    void this.priceAccountPurchase
    void this.checkoutPurchase
    void this.machinePurchase
    void this.mppPurchase
    void this.finishMachinePurchase
    void this.settleAccountPurchase
    void this.resolvePurchaseChallenge
    void this.mintPurchaseChallenge
    void this.settlePurchaseIntent
    void this.refundOrder
    void this.refundPurchase
    void this.refundPaymentLog
    void this.requirePackEligible
    void this.ensureCustomer
    void this.syncCustomer
    void this.onChargeRefunded
    void this.onCheckoutCompleted
    void this.activateSubscription
    void this.cancelReplacedSubscription
    void this.grantPackage
    void this.grantOneTime
    void this.recordRedemption
    void this.activateCustomCheckout
    void this.activateSendInvoiceContract
    void this.onInvoicePaid
    void this.onSubscriptionUpdated
    void this.onSubscriptionDeleted
    void this.prepareOrderCheckout
    void this.ensureOrderPrice
    void this.reserveAttempt
    void this.markOrderPaid
    void this.finishOrderPayment
    void this.applyOrderPayment
    void this.settleMachineCharge
    void this.challengeExpired
    void this.paidMpp
    void this.rememberMppReceipt
    void this.confirmMachineCharge
    void this.failAttemptIfNoCharge
    void this.releaseUnusedAttempt
    void this.resolveMppChallenge
    void this.mintMppChallenge
    void this.fulfill
    void this.authorizedOrder
    void this.publicOrder
    void this.onPaymentIntent
    void this.onDispute
    void this.recoverAttempts
    void this.recoverPurchases
    void this.expireStripeSessions
    void this.billingView
    void this.buildOpenApi
  }

  private withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    return this.lock.withLock(key, 30_000, fn)
  }

  get store(): PayvoraStore {
    if (!this.storeInstance) throw new PayvoraError('MIGRATION_REQUIRED', {}, 'Payvora is still opening the database')
    return this.storeInstance
  }

  readyPromise(): Promise<void> {
    return this.ready.then((value) => {
      checkOutput(publicContracts.payvora.readyPromise.output, value)
    })
  }

  private createStripe(): StripePort | null {
    if (this.config.stripe.mode === 'fake') return new FakeStripe()
    if (!this.config.stripe.secretKey) return null
    return new RealStripe({ secretKey: this.config.stripe.secretKey, fetchImpl: this.config.stripe.fetchImpl, requestMetadataTag: this.config.stripe.requestMetadataTag, apiVersion: this.config.stripe.apiVersion })
  }

  private async open(): Promise<void> {
    const driver = await openDriver(this.config.databaseUrl, this.config.sqliteDriver ? { sqlite: this.config.sqliteDriver } : undefined)
    this.storeInstance = new PayvoraStore(driver, this.config.now)
    this.storeInstance.reportAmount = (currency, amountCents, at) => this.reportingOf(currency, amountCents, at)
    if (this.config.autoMigrate) await this.storeInstance.migrateSelection(this.config.features)
  }

  private async use(): Promise<PayvoraStore> {
    await this.ready
    const store = this.store
    if (!store.featuresChecked) {
      const status = await store.migrationReport(this.config.features)
      if (!status.migrated) {
        throw new PayvoraError(
          'MIGRATION_REQUIRED',
          { features: status.pending },
          `Features are not migrated: ${status.pending.join(', ')}. Run payvora migrate.`,
        )
      }
      if (!store.allowIncompleteActivation) {
        const incomplete = await incompleteActivations(store.db)
        if (incomplete.length > 0) {
          throw new PayvoraError('ACTIVATION_INCOMPLETE', { features: incomplete }, incompleteActivationMessage(incomplete))
        }
      }
      const dormant = await dormantFeatures(store.db, this.config.features, this.config.now().toISOString())
      const active = dormant.filter((item) => item.active)
      if (active.length > 0) {
        throw new PayvoraError('FEATURE_HAS_ACTIVE_STATE', { features: active.map((item) => item.feature) }, activeStateMessage(active))
      }
      store.migrated = true
      store.featuresChecked = true
    }
    return store
  }

  async migrate(): Promise<FeatureMigrationReport> {
    await this.ready
    await this.store.migrateSelection(this.config.features)
    return checkOutput(publicContracts.payvora.migrate.output, await this.store.migrationReport(this.config.features)) as FeatureMigrationReport
  }

  async close(): Promise<void> {
    await this.ready
    await this.store.close()
    checkOutput(publicContracts.payvora.close.output, undefined)
  }

  private requireStripe(): StripePort {
    if (this.config.stripe.mode === 'live' && !this.config.liveAuthorized) throw new PayvoraError('LIVE_MODE_NOT_AUTHORIZED')
    if (!this.stripe) throw new PayvoraError('STRIPE_NOT_CONFIGURED')
    return this.stripe
  }

  private channelEnabled(channel: PaymentChannel): boolean {
    return this.config.stripe.channels.includes(channel)
  }

  catalog = featureApi(this as unknown as ModuleHost, 'catalog', guardApi(createCatalog(this as unknown as ModuleHost), publicContracts.catalog), {
    upsertPlanOveragePrice: 'metered-overage',
    upsertPlanTopUp: 'auto-top-up',
    upsertAddon: 'addons',
    listAddons: 'addons',
    syncAddon: 'addons',
  })

  catalogs = featureApi(this as unknown as ModuleHost, 'catalog-versions', guardApi(createCatalogs(this as unknown as ModuleHost), publicContracts.catalogs), {
    termsFor: 'core',
    metadataFor: 'core',
    perPeriodCredits: 'core',
  })

  accounts = featureApi(this as unknown as ModuleHost, 'core', guardApi(createAccounts(this as unknown as ModuleHost), publicContracts.accounts), {
    updateSettings: 'subscriptions',
    setSpendingLimit: 'credits',
    getSpendingLimitUsage: 'credits',
    expireDueManualPlans: 'custom-contracts',
  })

  credits = featureApi(this as unknown as ModuleHost, 'credits', guardApi(createCredits(this as unknown as ModuleHost), publicContracts.credits), {
    reserve: 'credit-reservations',
    capture: 'credit-reservations',
    release: 'credit-reservations',
    expireDueReservations: 'credit-reservations',
    processDueDrips: 'credit-drips',
    tryDebitWithAutoTopUp: 'auto-top-up',
  })

  trials = featureApi(this as unknown as ModuleHost, 'trials', guardApi(createTrials(this as unknown as ModuleHost), publicContracts.trials))

  private async mutateCredits(input: { accountId: string; amount: number; reason: string; idempotencyKey: string; direction: 'credit' | 'debit'; kind: string; metadata?: Record<string, unknown>; originalDebitKey?: string }): Promise<{ balanceAfter: number; amount: number; idempotencyKey: string; replayed: boolean; kind: string }> {
    return applyCreditMutation(this as unknown as ModuleHost, input)
  }

  checkout = featureApi(this as unknown as ModuleHost, 'subscriptions', guardApi(createCheckout(this as unknown as ModuleHost), publicContracts.checkout), {
    createCreditPackage: 'account-purchases',
    createOneTime: 'account-purchases',
  })

  private async requireSyncedPlanPrice(plan: { id: string; currency: string }, interval: string, currency?: string) {
    return requireSyncedPlanPrice(this as unknown as ModuleHost, plan, interval, currency)
  }

  private async requireSyncedPackagePrice(pack: { id: string; currency: string }, currency?: string) {
    return requireSyncedPackagePrice(this as unknown as ModuleHost, pack, currency)
  }

  private async requireSyncedOneTimePrice(offer: { id: string; currency: string }, currency?: string) {
    return requireSyncedOneTimePrice(this as unknown as ModuleHost, offer, currency)
  }

  private async deactivateCatalog(kind: 'plan' | 'package' | 'one_time', id: string): Promise<void> {
    return deactivateCatalog(this as unknown as ModuleHost, kind, id)
  }

  private async createCatalogQuote(input: { oneTimePriceId?: string; input?: Record<string, unknown>; maxTotalMinor?: number; currency?: string; accountId?: string }) {
    return createCatalogQuote(this as unknown as ModuleHost, input)
  }

  private async fulfillCatalogOrder(order: { id: string }, quote: { oneTimePriceId: string; accountId?: string | null; currency: string }): Promise<void> {
    return fulfillCatalogOrder(this as unknown as ModuleHost, order, quote)
  }

  private async noteOrderFulfillment(orderId: string, accountId: string | null, outcome: 'fulfilled' | 'failed', patch?: { fulfillmentStatus: string; orderStatus: string; result?: unknown }): Promise<void> {
    return noteOrderFulfillment(this as unknown as ModuleHost, orderId, accountId, outcome, patch)
  }

  private async payPurchase(input: { accountId?: string; kind: 'credit_package' | 'subscription'; targetId: string; billingInterval?: 'month' | 'year'; channel: 'checkout' | 'spt' | 'mpp'; currency?: string; successUrl?: string; cancelUrl?: string; promotionCode?: string; idempotencyKey: string; sharedPaymentToken?: string; paymentCredential?: string; challengeId?: string; userId?: string }): Promise<any> {
    return payPurchase(this as unknown as ModuleHost, input)
  }

  private async priceAccountPurchase(input: { accountId?: string; kind: 'credit_package' | 'subscription'; targetId: string; billingInterval?: 'month' | 'year'; currency?: string; promotionCode?: string; userId?: string }) {
    return priceAccountPurchase(this as unknown as ModuleHost, input)
  }

  private async checkoutPurchase(purchase: any, priced: any, input: { accountId?: string; successUrl?: string; cancelUrl?: string; idempotencyKey: string; userId?: string; kind: string; billingInterval?: string }) {
    return checkoutPurchase(this as unknown as ModuleHost, purchase, priced, input)
  }

  private async machinePurchase(purchase: any, priced: any, input: { accountId?: string; idempotencyKey: string; userId?: string; kind: string; billingInterval?: string }, token?: string) {
    return machinePurchase(this as unknown as ModuleHost, purchase, priced, input, token)
  }

  private async mppPurchase(purchase: any, priced: any, input: { accountId?: string; idempotencyKey: string; userId?: string; kind: string; billingInterval?: string; paymentCredential?: string; challengeId?: string }) {
    return mppPurchase(this as unknown as ModuleHost, purchase, priced, input)
  }

  private async finishMachinePurchase(purchase: any, priced: any, input: { accountId?: string; userId?: string; kind: string; billingInterval?: string; promotionCode?: string }, intent: { id: string; status: string; amount: number; currency: string }, channel: string) {
    return finishMachinePurchase(this as unknown as ModuleHost, purchase, priced, input, intent, channel)
  }

  private async settleAccountPurchase(purchase: any, priced: any, input: { accountId?: string; userId?: string; billingInterval?: string }, intent: { id: string; amount: number; currency: string }, channel: string) {
    return settleAccountPurchase(this as unknown as ModuleHost, purchase, priced, input, intent, channel)
  }

  private async resolvePurchaseChallenge(store: PayvoraStore, purchase: { id: string }, priced: { amount: number; currency: string }, input: { challengeId?: string }) {
    return resolvePurchaseChallenge(this as unknown as ModuleHost, store, purchase, priced, input)
  }

  private async mintPurchaseChallenge(store: PayvoraStore, purchase: { id: string }, priced: { amount: number; currency: string }) {
    return mintPurchaseChallenge(this as unknown as ModuleHost, store, purchase, priced)
  }

  private async settlePurchaseIntent(purchase: any, event: StripeEvent): Promise<void> {
    return settlePurchaseIntent(this as unknown as ModuleHost, purchase, event)
  }

  private async refundOrder(input: { orderId: string; reason?: string; amountMinor?: number; actor?: string; creditClawback?: string }) {
    return refundOrder(this as unknown as ModuleHost, input)
  }

  private async refundPurchase(input: { purchaseId: string; amountMinor?: number; reason?: string; creditClawback?: string }) {
    return refundPurchase(this as unknown as ModuleHost, input)
  }

  private async refundPaymentLog(input: { paymentLogId?: string; stripeInvoiceId?: string; paymentIntentId?: string; amountMinor?: number; reason?: string; creditClawback?: string }) {
    return refundPaymentLog(this as unknown as ModuleHost, input)
  }

  private reportingOf(currency: string, amountCents: number, at: string): { currency: string; amountCents: number } | null {
    return reportingOf(this as unknown as ModuleHost, currency, amountCents, at)
  }

  private async requirePackEligible(accountId: string): Promise<AccountRow> {
    return requirePackEligible(this as unknown as ModuleHost, accountId)
  }

  private async ensureCustomer(account: AccountRow): Promise<string> {
    return ensureCustomer(this as unknown as ModuleHost, account)
  }

  private async syncCustomer(input: { accountId: string; email?: string; name?: string; metadata?: Record<string, string> }, transfer: boolean) {
    return syncCustomer(this as unknown as ModuleHost, input, transfer)
  }

  webhooks = guardApi(createWebhooks(this as unknown as ModuleHost), publicContracts.webhooks)

  private async onCheckoutCompleted(session: Record<string, any>): Promise<void> {
    return onCheckoutCompleted(this as unknown as ModuleHost, session)
  }

  private async activateSubscription(session: Record<string, any>): Promise<void> {
    return activateSubscription(this as unknown as ModuleHost, session)
  }

  private async cancelReplacedSubscription(previousSubscriptionId: string | null, currentSubscriptionId: string | null | undefined): Promise<void> {
    return cancelReplacedSubscription(this as unknown as ModuleHost, previousSubscriptionId, currentSubscriptionId)
  }

  private async grantPackage(session: Record<string, any>): Promise<void> {
    return grantPackage(this as unknown as ModuleHost, session)
  }

  private async grantOneTime(session: Record<string, any>): Promise<void> {
    return grantOneTime(this as unknown as ModuleHost, session)
  }

  private async recordRedemption(session: Record<string, any>, context: string): Promise<void> {
    return recordRedemption(this as unknown as ModuleHost, session, context)
  }

  private async activateCustomCheckout(session: Record<string, any>): Promise<void> {
    return activateCustomCheckout(this as unknown as ModuleHost, session)
  }

  private async activateSendInvoiceContract(invoice: Record<string, any>, subscription: { id: string; customer: string; metadata: Record<string, string>; status: string }): Promise<void> {
    return activateSendInvoiceContract(this as unknown as ModuleHost, invoice, subscription)
  }

  private async onInvoicePaid(invoice: Record<string, any>): Promise<void> {
    return onInvoicePaid(this as unknown as ModuleHost, invoice)
  }

  private async onSubscriptionUpdated(subscription: Record<string, any>): Promise<void> {
    return onSubscriptionUpdated(this as unknown as ModuleHost, subscription)
  }

  private async onSubscriptionDeleted(subscription: Record<string, any>, eventId: string): Promise<void> {
    return onSubscriptionDeleted(this as unknown as ModuleHost, subscription, eventId)
  }

  discounts = featureApi(this as unknown as ModuleHost, 'discounts', guardApi(createDiscounts(this as unknown as ModuleHost), publicContracts.discounts))
  invoices = guardApi(createInvoices(this as unknown as ModuleHost), publicContracts.invoices)

  portal = featureApi(this as unknown as ModuleHost, 'subscriptions', guardApi(createPortal(this as unknown as ModuleHost), publicContracts.portal))

  subscriptions = featureApi(this as unknown as ModuleHost, 'subscriptions', guardApi(createSubscriptions(this as unknown as ModuleHost), publicContracts.subscriptions), {
    updateSeats: 'seats',
    attachAddon: 'addons',
    updateAddonQuantity: 'addons',
    detachAddon: 'addons',
  })

  vouchers = featureApi(this as unknown as ModuleHost, 'vouchers', guardApi(createVouchers(this as unknown as ModuleHost), publicContracts.vouchers))

  maintenance = guardApi(createMaintenance(this as unknown as ModuleHost), publicContracts.maintenance)

  admin = featureApi(this as unknown as ModuleHost, 'core', guardApi({
    ...createAdmin(this as unknown as ModuleHost),
    vouchers: this.vouchers.admin,
    prune: (input?: { dryRun?: boolean }) => this.maintenance.prune(input),
  }, publicContracts.admin), {
    grantCredits: 'credits',
    adjustCredits: 'credits',
    createCustomContract: 'custom-contracts',
    assignManualPlan: 'custom-contracts',
    updateManualPlanExpiry: 'custom-contracts',
    changePlan: 'subscriptions',
    clearPastDue: 'subscriptions',
    forgiveCreditDebt: 'credit-debt',
    vouchers: 'vouchers',
  })

  async registerService(definition: ServiceDefinition): Promise<void> {
    requireFeature(this, 'guest-orders')
    definition = checkInput(publicContracts.payvora.registerService.args[0]!.schema, definition) as ServiceDefinition
    if (definition.pricing) assertServiceTax(definition.pricing)
    this.handlers.set(definition.id, definition)
    const pricing = definition.pricing.type === 'fixed'
      ? { type: 'fixed' as const, amountMinor: definition.pricing.amountMinor, currency: definition.pricing.currency, taxBehavior: definition.pricing.taxBehavior, taxCode: definition.pricing.taxCode }
      : { type: 'dynamic' as const, currency: definition.pricing.currency, taxBehavior: definition.pricing.taxBehavior, taxCode: definition.pricing.taxCode }
    await this.ready
    await this.use()
    await this.store.upsertService({
      id: definition.id,
      version: definition.version,
      description: definition.description,
      inputSchema: definition.inputSchema,
      pricing,
      fulfillmentMode: definition.fulfillment.mode,
    })
    checkOutput(publicContracts.payvora.registerService.output, undefined)
  }

  services = featureApi(this as unknown as ModuleHost, 'guest-orders', guardApi({
    list: async () => (await this.use()).listServices(),
    get: async (id: string) => (await this.use()).getService(id),
  }, publicContracts.services))

  quotes = featureApi(this as unknown as ModuleHost, 'guest-orders', guardApi(createQuotes(this as unknown as ModuleHost), publicContracts.quotes))

  orders = featureApi(this as unknown as ModuleHost, 'guest-orders', guardApi(createOrders(this as unknown as ModuleHost), publicContracts.orders), {
    paySpt: 'agent-payments',
    payMpp: 'agent-payments',
  })

  purchases = featureApi(this as unknown as ModuleHost, 'account-purchases', guardApi(createPurchases(this as unknown as ModuleHost), publicContracts.purchases))

  private async prepareOrderCheckout(order: { id: string; quoteId: string; totalMinor: number; currency: string }): Promise<{ customerId?: string; priceId: string }> {
    return prepareOrderCheckout(this as unknown as ModuleHost, order)
  }

  private async ensureOrderPrice(order: { id: string; totalMinor: number; currency: string }, pricing?: { taxBehavior?: string | null; taxCode?: string | null }): Promise<string> {
    return ensureOrderPrice(this as unknown as ModuleHost, order, pricing)
  }

  private async reserveAttempt(order: { id: string; totalMinor: number; currency: string; paymentStatus: string }, channel: string, idempotencyKey: string): Promise<AttemptRow> {
    return reserveAttempt(this as unknown as ModuleHost, order, channel, idempotencyKey)
  }

  private async markOrderPaid(session: Record<string, any>): Promise<void> {
    return markOrderPaid(this as unknown as ModuleHost, session)
  }

  private async finishOrderPayment(orderId: string, paymentIntentId: string | null, channel: string, attemptId?: string, untaxedCode?: string, checkoutSession?: Record<string, any>): Promise<void> {
    return finishOrderPayment(this as unknown as ModuleHost, orderId, paymentIntentId, channel, attemptId, untaxedCode, checkoutSession)
  }

  private async applyOrderPayment(orderId: string, paymentIntentId: string | null, channel: string, attemptId?: string, untaxedCode?: string, checkoutSession?: Record<string, any>): Promise<void> {
    return applyOrderPayment(this as unknown as ModuleHost, orderId, paymentIntentId, channel, attemptId, untaxedCode, checkoutSession)
  }

  private async settleMachineCharge(orderId: string, attempt: { id: string }, intent: { id: string; status: string }, channel: string): Promise<void> {
    return settleMachineCharge(this as unknown as ModuleHost, orderId, attempt, intent, channel)
  }

  private challengeExpired(challenge: { state: string; expiresAt: string }): boolean {
    return challengeExpired(this as unknown as ModuleHost, challenge)
  }

  private async paidMpp(order: OrderRow, challengeId?: string) {
    return paidMpp(this as unknown as ModuleHost, order, challengeId)
  }

  private async rememberMppReceipt(store: PayvoraStore, orderId: string, challenge: { id: string; attemptId?: string; amount: number; currency: string; receipt?: { challengeId: string; paymentIntentId: string; amountMinor: number; currency: string } | null }) {
    return rememberMppReceipt(store, orderId, challenge)
  }

  private async confirmMachineCharge(attempt: { id?: string; paymentIntentId?: string | null }, input: { token: string; amount: number; currency: string; idempotencyKey: string; metadata: Record<string, string> }, orderId?: string) {
    return confirmMachineCharge(this as unknown as ModuleHost, attempt, input, orderId)
  }

  private async failAttemptIfNoCharge(attempt: { id?: string; paymentIntentId?: string | null }): Promise<void> {
    return failAttemptIfNoCharge(this as unknown as ModuleHost, attempt)
  }

  private async releaseUnusedAttempt(orderId: string, attempt: { id?: string; paymentIntentId?: string | null }): Promise<void> {
    return releaseUnusedAttempt(this as unknown as ModuleHost, orderId, attempt)
  }

  private async resolveMppChallenge(store: PayvoraStore, order: { id: string; totalMinor: number; currency: string; paymentStatus: string }, input: { paymentCredential?: string; challengeId?: string }) {
    return resolveMppChallenge(this as unknown as ModuleHost, store, order, input)
  }

  private async mintMppChallenge(store: PayvoraStore, order: { id: string; totalMinor: number; currency: string; paymentStatus: string }) {
    return mintMppChallenge(this as unknown as ModuleHost, store, order)
  }

  private async fulfill(orderId: string): Promise<void> {
    return fulfill(this as unknown as ModuleHost, orderId)
  }

  fulfillment = featureApi(this as unknown as ModuleHost, 'guest-orders', guardApi(createFulfillment(this as unknown as ModuleHost), publicContracts.fulfillment))

  private async authorizedOrder(orderId: string, accessToken: string): Promise<OrderRow> {
    return authorizedOrder(this as unknown as ModuleHost, orderId, accessToken)
  }

  private publicOrder(order: OrderRow) {
    return publicOrder(order)
  }

  discovery = guardApi(createDiscovery(this as unknown as ModuleHost), publicContracts.discovery)

  async doctor() {
    const report = await runDoctor(this as unknown as ModuleHost)
    return checkOutput(publicContracts.payvora.doctor.output, report) as typeof report
  }

  async reconcile(input: { dryRun?: boolean; enableTaxOnExistingSubscriptions?: boolean } = { dryRun: true }) {
    const parsed = checkInput(publicContracts.payvora.reconcile.args[0]!.schema, input) as { dryRun?: boolean; enableTaxOnExistingSubscriptions?: boolean }
    const report = await runReconcile(this as unknown as ModuleHost, { dryRun: parsed.dryRun !== false, enableTaxOnExistingSubscriptions: parsed.enableTaxOnExistingSubscriptions === true })
    return checkOutput(publicContracts.payvora.reconcile.output, report) as typeof report
  }

  private async recoverAttempts(rows: Array<{ id: string; orderId: string; channel: string; paymentIntentId: string | null }>, dryRun: boolean): Promise<{ findings: Array<{ code: string; detail: string }>; recoveredAttempts: string[] }> {
    return recoverAttempts(this as unknown as ModuleHost, rows, dryRun)
  }

  private async recoverPurchases(rows: Array<{ id: string; kind: string; channel?: string | null; state: string; paymentIntentId?: string | null; accountId?: string | null; targetId: string; billingInterval?: string | null; currency: string; amountMinor: number; promotionCode?: string | null }>, dryRun: boolean): Promise<{ findings: Array<{ code: string; detail: string }>; recoveredPurchases: string[] }> {
    return recoverPurchases(this as unknown as ModuleHost, rows, dryRun)
  }

  private async onPaymentIntent(event: StripeEvent): Promise<void> {
    return onPaymentIntent(this as unknown as ModuleHost, event)
  }

  private async onChargeRefunded(event: StripeEvent): Promise<void> {
    return onChargeRefunded(this as unknown as ModuleHost, event)
  }

  private async onDispute(event: StripeEvent): Promise<void> {
    return onDispute(this as unknown as ModuleHost, event)
  }

  private async expireStripeSessions(stale: Array<{ id: string; channel?: string; checkout_session_id?: string | null }>, expiredIds: string[]): Promise<void> {
    return expireStripeSessions(this as unknown as ModuleHost, stale, expiredIds)
  }

  private async billingView(accountId: string) {
    return billingView(this as unknown as ModuleHost, accountId)
  }

  static async fromEnv(env: NodeJS.ProcessEnv = process.env, deps?: PayvoraDeps): Promise<Payvora> {
    return new Payvora(configFromEnv(env), deps)
  }

  private buildOpenApi() {
    return buildOpenApi(this.config.features, this.config.publicUsageEndpoint.enabled)
  }

  redactedConfig(): Record<string, unknown> {
    return checkOutput(publicContracts.payvora.redactedConfig.output, redactConfig(this.config)) as Record<string, unknown>
  }
}


const nullableString = { anyOf: [{ type: 'string' }, { type: 'null' }] }
const trialStatusEnum = ['pending_card', 'active', 'converting', 'converted', 'failed', 'canceled']
const activeTrialProperties = {
  id: { type: 'string' },
  status: { type: 'string', enum: trialStatusEnum },
  targetPlanId: nullableString,
  targetPlanName: { ...nullableString, description: 'Display name of targetPlanId, or null when that plan is missing.' },
  targetInterval: nullableString,
  currency: nullableString,
  trialCredits: { type: 'integer' },
  startsAt: nullableString,
  endsAt: nullableString,
  reminderSentAt: nullableString,
  chargeAttempts: { type: 'integer' },
  nextChargeAt: nullableString,
  lastDeclineCode: nullableString,
  stepDownPlanId: nullableString,
  autoChargeDiscountCode: nullableString,
  hasPaymentMethod: { type: 'boolean', description: 'True when a card is saved. The payment method id is not returned.' },
}
const activeTrialRequired = Object.keys(activeTrialProperties)

function buildOpenApi(features: readonly FeatureId[], poweredBy: boolean) {
  const paths: Record<string, Record<string, unknown>> = {}
  for (const route of HTTP_ROUTES) {
    if (!routeEnabled(features, route.method, route.path)) {
      continue
    }
    const method = route.method.toLowerCase()
    const entry = paths[route.path] ?? {}
    const response: Record<string, unknown> = { description: route.summary }
    if (route.method === 'GET' && route.path === '/v1/accounts/{accountId}') {
      response.content = {
        'application/json': {
          schema: {
            type: 'object',
            description: 'Account billing state. activeTrial is the open card-required trial, or null when none is open or the trials feature is disabled.',
            properties: {
              activeTrial: { anyOf: [{ $ref: '#/components/schemas/ActiveTrial' }, { type: 'null' }] },
            },
          },
        },
      }
    }
    if (route.method === 'GET' && route.path === '/v1/trials/current') {
      response.content = {
        'application/json': {
          schema: {
            type: 'object',
            required: ['trial'],
            properties: {
              trial: {
                description: 'Open card-required trial for the authenticated account, or null when none is open.',
                anyOf: [{ $ref: '#/components/schemas/AccountTrial' }, { type: 'null' }],
              },
            },
          },
        },
      }
    }
    entry[method] = {
      summary: route.summary,
      operationId: `${method}${route.path.replace(/[^\w]+/g, '_')}`,
      tags: [route.auth],
      responses: { '200': response },
    }
    paths[route.path] = entry
  }
  if (poweredBy) {
    const path = '/v1/powered-by'
    const method = 'get'
    paths[path] = {
      [method]: {
        summary: 'Library name and version',
        operationId: `${method}${path.replace(/[^\w]+/g, '_')}`,
        tags: ['public'],
        responses: { '200': { description: 'Library name and version' } },
      },
    }
  }
  return {
    openapi: '3.1.0',
    info: { title: 'Payvora merchant API', version: '1.0.0-rc.7' },
    paths,
    components: {
      schemas: {
        ActiveTrial: {
          type: 'object',
          description: 'Open card-required trial on the account billing view. Payment method ids, card fingerprints, card numbers, and Stripe secrets are omitted.',
          additionalProperties: false,
          required: activeTrialRequired,
          properties: activeTrialProperties,
        },
        AccountTrial: {
          type: 'object',
          description: 'Card-required trial for an account. getForAccount returns the open trial or null. listForAccount returns history newest first. Payment method ids, card fingerprints, card numbers, and Stripe secrets are omitted.',
          additionalProperties: false,
          required: [...activeTrialRequired, 'accountId', 'cancelReason', 'createdAt', 'updatedAt'],
          properties: {
            ...activeTrialProperties,
            accountId: { type: 'string' },
            cancelReason: nullableString,
            createdAt: { type: 'string' },
            updatedAt: { type: 'string' },
          },
        },
      },
    },
  }
}

export const HTTP_ROUTES = [
  { method: 'GET', path: '/health', auth: 'public', summary: 'Readiness' },
  { method: 'GET', path: '/v1/plans', auth: 'public', summary: 'Public plan catalog' },
  { method: 'GET', path: '/v1/catalog/resolve', auth: 'public', summary: 'Resolve the catalog for an account' },
  { method: 'GET', path: '/v1/credit-packages', auth: 'public', summary: 'Public credit packages' },
  { method: 'GET', path: '/v1/one-time-prices', auth: 'public', summary: 'Public one-time prices' },
  { method: 'GET', path: '/v1/accounts/{accountId}', auth: 'owner', summary: 'Account billing state, including subtotalMinor, discountMinor, taxMinor, totalMinor, taxBehavior, taxStatus, and activeTrial' },
  { method: 'PATCH', path: '/v1/accounts/{accountId}/settings', auth: 'owner', summary: 'Update auto top-up and metered overage' },
  { method: 'PATCH', path: '/v1/accounts/{accountId}/customer', auth: 'owner', summary: 'Update the Stripe customer profile' },
  { method: 'POST', path: '/v1/accounts/{accountId}/transfer-ownership', auth: 'owner', summary: 'Transfer account ownership' },
  { method: 'POST', path: '/v1/checkout/subscription', auth: 'owner', summary: 'Start subscription Checkout' },
  { method: 'GET', path: '/v1/trials/current', auth: 'owner', summary: 'Read the open card-required trial for the authenticated account' },
  { method: 'POST', path: '/v1/trials/setup-intent', auth: 'owner', summary: 'Start a card-required trial' },
  { method: 'POST', path: '/v1/trials/start', auth: 'owner', summary: 'Start a trial after the card is saved' },
  { method: 'POST', path: '/v1/trials/replace-payment-method', auth: 'owner', summary: 'Replace the trial card' },
  { method: 'POST', path: '/v1/trials/switch-plan', auth: 'owner', summary: 'Change the trial target plan' },
  { method: 'POST', path: '/v1/trials/convert', auth: 'owner', summary: 'Convert a trial now' },
  { method: 'POST', path: '/v1/trials/cancel', auth: 'owner', summary: 'Cancel a trial' },
  { method: 'POST', path: '/v1/checkout/credit-package', auth: 'owner', summary: 'Start credit package Checkout' },
  { method: 'POST', path: '/v1/checkout/one-time', auth: 'owner', summary: 'Start one-time Checkout' },
  { method: 'POST', path: '/v1/credits/debit', auth: 'owner', summary: 'Debit credits' },
  { method: 'POST', path: '/v1/credits/debit-with-top-up', auth: 'owner', summary: 'Debit credits with auto top-up' },
  { method: 'POST', path: '/v1/portal', auth: 'owner', summary: 'Stripe Customer Portal' },
  { method: 'POST', path: '/v1/discounts/validate', auth: 'public', summary: 'Validate a discount code' },
  { method: 'POST', path: '/v1/subscriptions/change', auth: 'owner', summary: 'Upgrade or schedule downgrade' },
  { method: 'POST', path: '/v1/subscriptions/cancel', auth: 'owner', summary: 'Cancel a subscription' },
  { method: 'POST', path: '/v1/subscriptions/reactivate', auth: 'owner', summary: 'Reactivate a subscription' },
  { method: 'POST', path: '/v1/subscriptions/pause', auth: 'owner', summary: 'Pause a subscription for skipped cycles' },
  { method: 'POST', path: '/v1/subscriptions/resume', auth: 'owner', summary: 'Resume a paused subscription' },
  { method: 'POST', path: '/v1/subscriptions/preview-change', auth: 'owner', summary: 'Preview a subscription change' },
  { method: 'POST', path: '/v1/subscriptions/renew-early', auth: 'owner', summary: 'Renew a subscription early' },
  { method: 'POST', path: '/v1/subscriptions/save-offer', auth: 'owner', summary: 'Grant a retention save offer' },
  { method: 'POST', path: '/v1/subscriptions/cancel-scheduled-downgrade', auth: 'owner', summary: 'Cancel scheduled downgrade' },
  { method: 'POST', path: '/v1/subscriptions/seats', auth: 'owner', summary: 'Update the seat quantity' },
  { method: 'POST', path: '/v1/subscriptions/addons', auth: 'owner', summary: 'Attach a recurring add-on' },
  { method: 'PATCH', path: '/v1/subscriptions/addons/{addonId}', auth: 'owner', summary: 'Update an add-on quantity' },
  { method: 'DELETE', path: '/v1/subscriptions/addons/{addonId}', auth: 'owner', summary: 'Detach a recurring add-on' },
  { method: 'GET', path: '/v1/admin/discounts', auth: 'admin', summary: 'List discount codes' },
  { method: 'POST', path: '/v1/admin/catalogs', auth: 'admin', summary: 'Create a draft catalog' },
  { method: 'POST', path: '/v1/admin/catalogs/{catalogId}/entries', auth: 'admin', summary: 'Add or replace a draft catalog entry' },
  { method: 'POST', path: '/v1/admin/catalogs/{catalogId}/publish', auth: 'admin', summary: 'Publish a draft catalog' },
  { method: 'DELETE', path: '/v1/admin/catalogs/{catalogId}', auth: 'admin', summary: 'Delete a draft catalog' },
  { method: 'POST', path: '/v1/accounts/{accountId}/vouchers/redeem', auth: 'owner', summary: 'Redeem a credit voucher' },
  { method: 'POST', path: '/v1/admin/vouchers/batches', auth: 'admin', summary: 'Create a voucher batch' },
  { method: 'POST', path: '/v1/admin/vouchers/batches/{batchId}/disable', auth: 'admin', summary: 'Disable a voucher batch' },
  { method: 'POST', path: '/v1/admin/vouchers/batches/{batchId}/extend-expiry', auth: 'admin', summary: 'Extend voucher batch expiry' },
  { method: 'POST', path: '/v1/admin/vouchers/batches/{batchId}/top-up', auth: 'admin', summary: 'Top up a voucher batch' },
  { method: 'POST', path: '/v1/admin/vouchers/batches/{batchId}/revoke', auth: 'admin', summary: 'Revoke a voucher batch' },
  { method: 'POST', path: '/v1/admin/vouchers/codes/{codeId}/disable', auth: 'admin', summary: 'Disable a voucher code' },
  { method: 'POST', path: '/v1/admin/vouchers/codes/{codeId}/revoke', auth: 'admin', summary: 'Revoke a voucher code' },
  { method: 'POST', path: '/v1/admin/discounts', auth: 'admin', summary: 'Create or update a discount code' },
  { method: 'POST', path: '/v1/admin/discounts/{discountId}/sync', auth: 'admin', summary: 'Sync a discount code to Stripe' },
  { method: 'POST', path: '/v1/admin/discounts/{discountId}/deactivate', auth: 'admin', summary: 'Deactivate a discount code' },
  { method: 'GET', path: '/v1/admin/discounts/{discountId}/redemptions', auth: 'admin', summary: 'List discount redemptions' },
  { method: 'GET', path: '/v1/admin/accounts', auth: 'admin', summary: 'Search billing accounts' },
  { method: 'GET', path: '/v1/admin/payments', auth: 'admin', summary: 'Search payment logs' },
  { method: 'GET', path: '/v1/admin/audit', auth: 'admin', summary: 'Search audit logs' },
  { method: 'GET', path: '/v1/admin/outbox/dead-letters', auth: 'admin', summary: 'List dead-letter outbox events' },
  { method: 'POST', path: '/v1/admin/outbox/{id}/replay', auth: 'admin', summary: 'Replay a dead-letter outbox event' },
  { method: 'POST', path: '/v1/admin/credits/grant', auth: 'admin', summary: 'Grant credits' },
  { method: 'POST', path: '/v1/admin/accounts/{accountId}/custom-contract', auth: 'admin', summary: 'Create a custom contract' },
  { method: 'POST', path: '/v1/admin/accounts/{accountId}/manual-plan', auth: 'admin', summary: 'Assign or extend a manual plan' },
  { method: 'POST', path: '/v1/admin/accounts/{accountId}/change-plan', auth: 'admin', summary: 'Change an account plan' },
  { method: 'POST', path: '/v1/admin/accounts/{accountId}/credits/adjust', auth: 'admin', summary: 'Adjust account credits' },
  { method: 'POST', path: '/v1/admin/accounts/{accountId}/credits/forgive-debt', auth: 'admin', summary: 'Forgive credit debt' },
  { method: 'POST', path: '/v1/admin/accounts/{accountId}/clear-past-due', auth: 'admin', summary: 'Clear a past-due account' },
  { method: 'POST', path: '/v1/admin/accounts/{accountId}/block', auth: 'admin', summary: 'Block an account' },
  { method: 'POST', path: '/v1/admin/accounts/{accountId}/unblock', auth: 'admin', summary: 'Unblock an account' },
  { method: 'POST', path: '/internal/webhooks/stripe', auth: 'webhook', summary: 'Stripe webhooks' },
  { method: 'GET', path: '/v1/services', auth: 'public', summary: 'Paid service catalog' },
  { method: 'GET', path: '/v1/services/{serviceId}', auth: 'public', summary: 'Service description' },
  { method: 'GET', path: '/v1/payment-capabilities', auth: 'public', summary: 'Enabled payment channels' },
  { method: 'POST', path: '/v1/quotes', auth: 'public', summary: 'Create a quote. The response includes taxTreatment included, added_at_checkout, or none. Quote amounts stay the catalog price' },
  { method: 'POST', path: '/v1/orders', auth: 'public', summary: 'Create a guest order' },
  { method: 'GET', path: '/v1/orders/{orderId}', auth: 'order', summary: 'Order status, including subtotalMinor, discountMinor, taxMinor, taxBehavior, and taxStatus' },
  { method: 'GET', path: '/v1/orders/{orderId}/result', auth: 'order', summary: 'Authorized result' },
  { method: 'POST', path: '/v1/orders/{orderId}/pay/checkout', auth: 'order', summary: 'Pay an order with Checkout' },
  { method: 'POST', path: '/v1/orders/{orderId}/pay/spt', auth: 'order', summary: 'Pay an order with a Shared Payment Token' },
  { method: 'POST', path: '/v1/orders/{orderId}/pay/mpp', auth: 'order', summary: 'Machine Payments Protocol charge' },
  { method: 'POST', path: '/v1/orders/{orderId}/refund-request', auth: 'order', summary: 'Request a refund' },
  { method: 'POST', path: '/v1/orders/{orderId}/cancel', auth: 'order', summary: 'Cancel an unpaid order' },
  { method: 'GET', path: '/v1/orders/{orderId}/receipt', auth: 'order', summary: 'Order receipt, including subtotalMinor, discountMinor, taxMinor, taxBehavior, and taxStatus' },
  { method: 'GET', path: '/v1/accounts/{accountId}/credits/balance', auth: 'owner', summary: 'Credit balance by bucket' },
  { method: 'POST', path: '/v1/accounts/{accountId}/credits/reservations', auth: 'owner', summary: 'Reserve credits for a job' },
  { method: 'POST', path: '/v1/accounts/{accountId}/credits/reservations/{reservationId}/capture', auth: 'owner', summary: 'Capture a credit reservation' },
  { method: 'POST', path: '/v1/accounts/{accountId}/credits/reservations/{reservationId}/release', auth: 'owner', summary: 'Release a credit reservation' },
  { method: 'GET', path: '/v1/accounts/{accountId}/credits/ledger', auth: 'owner', summary: 'Credit ledger history' },
  { method: 'PUT', path: '/v1/accounts/{accountId}/spending-limit', auth: 'owner', summary: 'Set a credit spending limit' },
  { method: 'GET', path: '/v1/accounts/{accountId}/spending-limit', auth: 'owner', summary: 'Read credit spending limit usage' },
  { method: 'POST', path: '/v1/accounts/{accountId}/purchases/credit-package/off-session', auth: 'owner', summary: 'Buy a credit package off session' },
  { method: 'POST', path: '/v1/accounts/{accountId}/purchases/credit-package', auth: 'owner', summary: 'Buy a credit package' },
  { method: 'GET', path: '/v1/admin/accounts/{accountId}/credits/ledger', auth: 'admin', summary: 'Admin credit ledger history' },
  { method: 'POST', path: '/v1/accounts/{accountId}/purchases/subscription', auth: 'owner', summary: 'Start a subscription' },
  { method: 'GET', path: '/v1/accounts/{accountId}/invoices', auth: 'owner', summary: 'List Stripe invoices, including subtotal, discount, tax, total, and taxStatus' },
  { method: 'GET', path: '/v1/accounts/{accountId}/invoices/{invoiceId}', auth: 'owner', summary: 'Read a Stripe invoice, including subtotal, discount, tax, total, and taxStatus' },
  { method: 'GET', path: '/v1/accounts/{accountId}/tax-ids', auth: 'owner', summary: 'List customer tax IDs' },
  { method: 'POST', path: '/v1/accounts/{accountId}/tax-ids', auth: 'owner', summary: 'Add a customer tax ID' },
  { method: 'DELETE', path: '/v1/accounts/{accountId}/tax-ids/{taxId}', auth: 'owner', summary: 'Delete a customer tax ID' },
  { method: 'POST', path: '/v1/admin/refunds', auth: 'admin', summary: 'Refund an order, purchase, invoice, or payment' },
  { method: 'POST', path: '/v1/admin/maintenance/prune', auth: 'admin', summary: 'Prune old operational rows' },
  { method: 'GET', path: '/v1/admin/addons', auth: 'admin', summary: 'List recurring add-ons' },
  { method: 'POST', path: '/v1/admin/addons', auth: 'admin', summary: 'Create or update a recurring add-on' },
  { method: 'POST', path: '/v1/admin/catalog/plans', auth: 'admin', summary: 'Create or update a plan' },
  { method: 'POST', path: '/v1/admin/catalog/plans/{planId}/overage-prices', auth: 'admin', summary: 'Set a metered overage price' },
  { method: 'POST', path: '/v1/admin/catalog/plans/{planId}/prices', auth: 'admin', summary: 'Set a plan price' },
  { method: 'POST', path: '/v1/admin/catalog/plans/{planId}/sync', auth: 'admin', summary: 'Sync a plan to Stripe' },
  { method: 'POST', path: '/v1/admin/catalog/plans/{planId}/deactivate', auth: 'admin', summary: 'Deactivate a plan' },
  { method: 'POST', path: '/v1/admin/catalog/packages', auth: 'admin', summary: 'Create or update a credit package' },
  { method: 'POST', path: '/v1/admin/catalog/packages/{packageId}/prices', auth: 'admin', summary: 'Set a credit package price' },
  { method: 'POST', path: '/v1/admin/catalog/packages/{packageId}/sync', auth: 'admin', summary: 'Sync a credit package' },
  { method: 'POST', path: '/v1/admin/catalog/packages/{packageId}/deactivate', auth: 'admin', summary: 'Deactivate a credit package' },
  { method: 'POST', path: '/v1/admin/catalog/one-time', auth: 'admin', summary: 'Create or update a one-time offer' },
  { method: 'POST', path: '/v1/admin/catalog/one-time/{offerId}/prices', auth: 'admin', summary: 'Set a one-time currency price' },
  { method: 'POST', path: '/v1/admin/catalog/one-time/{offerId}/sync', auth: 'admin', summary: 'Sync a one-time offer' },
  { method: 'POST', path: '/v1/admin/catalog/one-time/{offerId}/deactivate', auth: 'admin', summary: 'Deactivate a one-time offer' },
  { method: 'POST', path: '/v1/admin/catalog/sync', auth: 'admin', summary: 'Sync the catalog to Stripe' },
  { method: 'POST', path: '/v1/admin/catalog/seed', auth: 'admin', summary: 'Seed the starter catalog' },
  { method: 'GET', path: '/llms.txt', auth: 'public', summary: 'Merchant capability index' },
  { method: 'GET', path: '/openapi.json', auth: 'public', summary: 'OpenAPI document' },
] as const

export function createPayvora(input: PayvoraConfigInput, deps?: PayvoraDeps): Payvora {
  return new Payvora(input, deps)
}

function assertServiceTax(pricing: ServiceDefinition['pricing']): void {
  if (pricing.taxBehavior !== undefined && pricing.taxBehavior !== 'inclusive' && pricing.taxBehavior !== 'exclusive') {
    throw new PayvoraError('INVALID_INPUT', { field: 'taxBehavior' })
  }
  if (pricing.taxCode !== undefined && !/^txcd_[0-9]+$/.test(pricing.taxCode)) {
    throw new PayvoraError('INVALID_INPUT', { field: 'taxCode' })
  }
}

export function defineService(definition: ServiceDefinition): ServiceDefinition {
  if (definition.pricing) assertServiceTax(definition.pricing)
  if (!definition.id || !definition.version || !definition.description) {
    throw new PayvoraError('INVALID_INPUT', { field: 'service' }, 'Service id, version, and description are required')
  }
  if (!definition.inputSchema || typeof definition.inputSchema !== 'object') {
    throw new PayvoraError('INVALID_INPUT', { field: 'inputSchema' })
  }
  if (!definition.pricing || !definition.fulfillment?.handler) {
    throw new PayvoraError('INVALID_INPUT', { field: 'pricing|fulfillment' })
  }
  return definition
}

export { configFromEnv }

