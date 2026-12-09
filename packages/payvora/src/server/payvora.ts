import type { ModuleHost } from './modules/host.js'
import { discountMinor, disputeBlocksRefund, positive } from './modules/helpers.js'
import { createAccounts, createPortal } from './modules/accounts.js'
import { createAdmin } from './modules/admin.js'
import { createTrials } from './modules/trials.js'
import { createVouchers } from './modules/vouchers.js'
import { createCatalog } from './modules/catalog.js'
import { createCatalogs } from './modules/catalogs.js'
import { createCheckout, overageLine } from './modules/checkout.js'
import { applyCreditMutation, applyClawback, createCredits, releaseSubscriptionCredits, resetUnbilledMeter } from './modules/credits.js'
import { createInvoices } from './modules/invoices.js'
import { applyChargeRefund, applyDispute, clawbackMode, rememberedSourceIds } from './modules/money.js'
import { createDiscounts } from './modules/discounts.js'
import { createDiscovery } from './modules/discovery.js'
import { createDomainBus } from './modules/events.js'
import { createFulfillment, createOrders, createQuotes } from './modules/orders.js'
import { createPurchases } from './modules/purchases.js'
import { runDoctor, runReconcile } from './modules/reconcile.js'
import { createSubscriptions, syncSubscriptionItems } from './modules/subscriptions.js'
import { createMaintenance } from './modules/maintenance.js'
import { createWebhooks } from './modules/webhooks.js'
import { configFromEnv, redactConfig, resolveConfig, type LockAdapter, type PayvoraConfigInput, type ResolvedConfig, type PaymentChannel } from '../config.js'
import { isPayvoraError, PayvoraError } from '../errors.js'
import { canonicalJson, createId, sha256, safeEqual } from '../ids.js'
import { openDriver } from '../storage/driver.js'
import { PayvoraStore, type AccountRow } from '../storage/store.js'
import { FakeStripe } from '../stripe/fake.js'
import { RealStripe } from '../stripe/real.js'
import type { StripeEvent, StripePort, StripeSubscription } from '../stripe/types.js'
import type { PayvoraDomainEvent, PayvoraDomainEventInput, PayvoraEventHandler } from '../types/index.js'
import { createMemoryLock } from './modules/locks.js'
import { paidPeriodEndUnix, subscriptionPeriodEndUnix } from './modules/period.js'

export interface ServiceDefinition {
  id: string
  version: string
  description: string
  inputSchema: Record<string, any>
  pricing: { type: 'fixed'; amountMinor: number; currency: string } | { type: 'dynamic'; currency: string; quote: (input: Record<string, unknown>) => Promise<{ amountMinor: number; taxMinor?: number }> | { amountMinor: number; taxMinor?: number } }
  fulfillment: { mode: 'sync' | 'async'; handler: (input: Record<string, unknown>, context: { orderId: string }) => Promise<unknown> | unknown }
}

export interface PayvoraDeps {
  stripe?: StripePort
  lock?: LockAdapter
}

export const REQUIRED_SCHEMA_VERSION = 20

const CONTRACT_ACCOUNT_RESET: Partial<AccountRow> = {
  cancelAtPeriodEnd: false,
  pendingDowngradePlanId: null,
  pendingDowngradeInterval: null,
  stripeScheduleId: null,
  pausedAt: null,
  pauseStartsAt: null,
  pauseEndsAt: null,
}


export class Payvora {
  readonly config: ResolvedConfig
  readonly stripe: StripePort | null
  private readonly lock: LockAdapter
  private storeInstance: PayvoraStore | null = null
  private readonly handlers = new Map<string, ServiceDefinition>()
  private readonly domainEvents = createDomainBus(this as unknown as ModuleHost)
  private readonly ready: Promise<void>

  events = {
    on: (type: PayvoraDomainEvent['type'] | '*', handler: PayvoraEventHandler) => this.domainEvents.on(type, handler),
    off: (type: PayvoraDomainEvent['type'] | '*', handler: PayvoraEventHandler) => this.domainEvents.off(type, handler),
  }

  outbox = {
    processBatch: (input?: { limit?: number; leaseMs?: number }) => this.domainEvents.processBatch(input),
    listDeadLetters: (input?: { cursor?: string; limit?: number }) => this.domainEvents.listDeadLetters(input),
    replay: (outboxId: string) => this.domainEvents.replay(outboxId),
  }

  recordEvent(input: PayvoraDomainEventInput): Promise<PayvoraDomainEvent> {
    return this.domainEvents.record(input)
  }

  withEvents<T>(fn: () => Promise<T>): Promise<T> {
    return this.domainEvents.withEvents(fn)
  }

  constructor(input: PayvoraConfigInput, deps: PayvoraDeps = {}) {
    this.config = resolveConfig(input)
    this.lock = deps.lock ?? this.config.lock ?? createMemoryLock()
    this.stripe = deps.stripe ?? this.createStripe()
    this.ready = this.open()
    this.retainModuleHost()
  }

  private retainModuleHost(): void {
    void this.deactivateCatalog
    void this.createCatalogQuote
    void this.payPurchase
    void this.refundOrder
    void this.refundPurchase
    void this.refundPaymentLog
    void this.onChargeRefunded
    void this.syncCustomer
    void this.onCheckoutCompleted
    void this.onInvoicePaid
    void this.onSubscriptionUpdated
    void this.onSubscriptionDeleted
    void this.prepareOrderCheckout
    void this.settleMachineCharge
    void this.paidMpp
    void this.resolveMppChallenge
    void this.authorizedOrder
    void this.onPaymentIntent
    void this.onDispute
    void this.recoverAttempts
    void this.recoverPurchases
    void this.expireStripeSessions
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
    return this.ready
  }

  private createStripe(): StripePort | null {
    if (this.config.stripe.mode === 'fake') return new FakeStripe()
    if (!this.config.stripe.secretKey) return null
    return new RealStripe({ secretKey: this.config.stripe.secretKey, fetchImpl: this.config.stripe.fetchImpl, requestMetadataTag: this.config.stripe.requestMetadataTag })
  }

  private async open(): Promise<void> {
    const driver = await openDriver(this.config.databaseUrl, this.config.sqliteDriver ? { sqlite: this.config.sqliteDriver } : undefined)
    this.storeInstance = new PayvoraStore(driver, this.config.now)
    this.storeInstance.reportAmount = (currency, amountCents, at) => this.reportingOf(currency, amountCents, at)
    if (this.config.autoMigrate) await this.storeInstance.migrate()
  }

  private async use(): Promise<PayvoraStore> {
    await this.ready
    const store = this.store
    if (!store.migrated) {
      const version = await store.schemaVersion()
      if (version < REQUIRED_SCHEMA_VERSION) throw new PayvoraError('MIGRATION_REQUIRED')
      store.migrated = true
    }
    return store
  }

  async migrate(): Promise<{ version: number }> {
    await this.ready
    await this.store.migrate()
    return { version: await this.store.schemaVersion() }
  }

  async close(): Promise<void> {
    await this.ready
    await this.store.close()
  }

  private requireStripe(): StripePort {
    if (this.config.stripe.mode === 'live' && !this.config.liveAuthorized) throw new PayvoraError('LIVE_MODE_NOT_AUTHORIZED')
    if (!this.stripe) throw new PayvoraError('STRIPE_NOT_CONFIGURED')
    return this.stripe
  }

  private channelEnabled(channel: PaymentChannel): boolean {
    return this.config.stripe.channels.includes(channel)
  }

  catalog = createCatalog(this as unknown as ModuleHost)

  catalogs = createCatalogs(this as unknown as ModuleHost)

  accounts = createAccounts(this as unknown as ModuleHost)

  credits = createCredits(this as unknown as ModuleHost)

  trials = createTrials(this as unknown as ModuleHost)

  private async mutateCredits(input: { accountId: string; amount: number; reason: string; idempotencyKey: string; direction: 'credit' | 'debit'; kind: string; metadata?: Record<string, unknown>; originalDebitKey?: string }): Promise<{ balanceAfter: number; amount: number; idempotencyKey: string; replayed: boolean; kind: string }> {
    return applyCreditMutation(this as unknown as ModuleHost, input)
  }

  checkout = createCheckout(this as unknown as ModuleHost)

  private async requireSyncedPlanPrice(plan: { id: string; currency: string }, interval: string, currency?: string) {
    const wanted = (currency ?? plan.currency).toLowerCase()
    const prices = await (await this.use()).listPrices(plan.id)
    const match = prices.find((price) => price.interval === interval && price.currency === wanted)
    if (!match) throw new PayvoraError('CURRENCY_NOT_AVAILABLE', { currency: wanted, interval })
    if (!match.stripePriceId) throw new PayvoraError('PRICE_NOT_FOUND', { currency: wanted, interval })
    return { ...match, stripePriceId: match.stripePriceId }
  }

  private async requireSyncedPackagePrice(pack: { id: string; currency: string }, currency?: string) {
    const wanted = (currency ?? pack.currency).toLowerCase()
    const prices = await (await this.use()).listPackagePrices(pack.id)
    const match = prices.find((price) => price.currency === wanted && price.active)
    if (!match) throw new PayvoraError('CURRENCY_NOT_AVAILABLE', { currency: wanted })
    if (!match.stripePriceId) throw new PayvoraError('PRICE_NOT_FOUND', { currency: wanted })
    return { ...match, stripePriceId: match.stripePriceId }
  }

  private async requireSyncedOneTimePrice(offer: { id: string; currency: string }, currency?: string) {
    const wanted = (currency ?? offer.currency).toLowerCase()
    const prices = await (await this.use()).listOneTimeAmounts(offer.id)
    const match = prices.find((price) => price.currency === wanted && price.active)
    if (!match) throw new PayvoraError('CURRENCY_NOT_AVAILABLE', { currency: wanted })
    if (!match.stripePriceId) throw new PayvoraError('PRICE_NOT_FOUND', { currency: wanted })
    return { ...match, stripePriceId: match.stripePriceId }
  }

  private async deactivateCatalog(kind: 'plan' | 'package' | 'one_time', id: string): Promise<void> {
    const store = await this.use()
    const stripe = this.stripe
    if (kind === 'plan') {
      const plan = (await store.getPlan(id)) ?? (await store.getPlanBySlug(id))
      if (!plan) throw new PayvoraError('PLAN_NOT_FOUND')
      for (const price of await store.listPrices(plan.id)) {
        if (price.stripePriceId && stripe) await stripe.deactivatePrice(price.stripePriceId)
      }
      for (const top of await store.listPlanTopUps(plan.id)) {
        if (top.stripePriceId && stripe) await stripe.deactivatePrice(top.stripePriceId)
      }
      await store.setPlanActive(plan.id, false)
      return
    }
    if (kind === 'package') {
      const pack = (await store.getPackage(id)) ?? (await store.getPackageBySlug(id))
      if (!pack) throw new PayvoraError('PACKAGE_NOT_FOUND')
      for (const price of await store.listPackagePrices(pack.id)) {
        if (price.stripePriceId && stripe) await stripe.deactivatePrice(price.stripePriceId)
      }
      await store.setPackageActive(pack.id, false)
      return
    }
    const offer = (await store.getOneTime(id)) ?? (await store.getOneTimeBySlug(id))
    if (!offer) throw new PayvoraError('PRICE_NOT_FOUND')
    for (const price of await store.listOneTimeAmounts(offer.id)) {
      if (price.stripePriceId && stripe) await stripe.deactivatePrice(price.stripePriceId)
    }
    await store.setOneTimeActive(offer.id, false)
  }

  private async createCatalogQuote(input: { oneTimePriceId?: string; input?: Record<string, unknown>; maxTotalMinor?: number; currency?: string; accountId?: string }) {
    const store = await this.use()
    const offer = (await store.getOneTime(input.oneTimePriceId ?? '')) ?? (await store.getOneTimeBySlug(input.oneTimePriceId ?? ''))
    if (!offer?.isActive) throw new PayvoraError('PRICE_NOT_FOUND')
    const wanted = (input.currency ?? this.config.currency).toLowerCase()
    const priced = (await store.listOneTimeAmounts(offer.id)).find((price) => price.currency === wanted && price.active)
    if (!priced) throw new PayvoraError('CURRENCY_NOT_AVAILABLE', { currency: wanted })
    const total = priced.amountCents
    positive(total)
    if (input.maxTotalMinor !== undefined && total > input.maxTotalMinor) throw new PayvoraError('BUDGET_EXCEEDED', { total, maxTotalMinor: input.maxTotalMinor })
    const id = createId('qt')
    const payload = input.input ?? {}
    const expiresAt = new Date(this.config.now().getTime() + this.config.quoteTtlSeconds * 1000).toISOString()
    await store.insertQuote({ id, serviceId: offer.id, serviceVersion: 'catalog', input: payload, inputDigest: sha256(canonicalJson(payload)), subtotal: total, tax: 0, total, currency: wanted, expiresAt, oneTimePriceId: offer.id, accountId: input.accountId ?? null, quoteKind: 'one_time_catalog' })
    return { id, oneTimePriceId: offer.id, serviceId: null, serviceVersion: 'catalog', amountSubtotalMinor: total, taxMinor: 0, amountTotalMinor: total, currency: wanted, expiresAt, paymentChannels: this.config.stripe.channels }
  }

  private async fulfillCatalogOrder(order: { id: string }, quote: { oneTimePriceId: string; accountId?: string | null; currency: string }): Promise<void> {
    const store = await this.use()
    const offer = await store.getOneTime(quote.oneTimePriceId)
    if (!offer) {
      await this.noteOrderFulfillment(order.id, quote.accountId ?? null, 'failed')
      return
    }
    const priced = (await store.listOneTimeAmounts(offer.id)).find((price) => price.currency === quote.currency)
    const credits = priced?.creditsGranted ?? offer.creditsGranted
    if (quote.accountId && credits > 0) {
      await this.credits.grant({ accountId: quote.accountId, amount: credits, reason: 'one_time_catalog', idempotencyKey: `catalog-grant:${order.id}`, kind: 'grant', metadata: { oneTimePriceId: offer.id } })
    }
    await this.noteOrderFulfillment(order.id, quote.accountId ?? null, 'fulfilled', { fulfillmentStatus: 'succeeded', orderStatus: 'fulfilled', result: { oneTimePriceId: offer.id, slug: offer.slug, name: offer.name } })
  }

  private async noteOrderFulfillment(orderId: string, accountId: string | null, outcome: 'fulfilled' | 'failed', patch?: { fulfillmentStatus: string; orderStatus: string; result?: unknown }): Promise<void> {
    const store = await this.use()
    await this.withEvents(() => store.transaction(async () => {
      await store.updateOrder(orderId, patch ?? { fulfillmentStatus: 'failed', orderStatus: 'failed' })
      await this.recordEvent({
        type: outcome === 'fulfilled' ? 'order.fulfilled' : 'order.failed',
        accountId,
        correlationId: orderId,
        data: { orderId },
      })
    }))
  }

  private async payPurchase(input: { accountId?: string; kind: 'credit_package' | 'subscription'; targetId: string; billingInterval?: 'month' | 'year'; channel: 'checkout' | 'spt' | 'mpp'; currency?: string; successUrl?: string; cancelUrl?: string; promotionCode?: string; idempotencyKey: string; sharedPaymentToken?: string; paymentCredential?: string; challengeId?: string; userId?: string }): Promise<any> {
    if (!input.accountId) throw new PayvoraError('ACCOUNT_REQUIRED')
    if (input.kind !== 'credit_package' && input.kind !== 'subscription') throw new PayvoraError('PURCHASE_KIND_INVALID')
    if (!this.channelEnabled(input.channel)) throw new PayvoraError('CHANNEL_UNAVAILABLE', { channel: input.channel })
    const accountId = input.accountId
    return this.withLock(`purchase:${accountId}`, async () => {
      const store = await this.use()
      const existing = await store.findPurchaseByIdempotency(accountId, input.idempotencyKey)
      const open = await store.findOpenPurchase(accountId)
      if (existing && ['attempting', 'processing', 'paid'].includes(existing.state)) {
        if (existing.channel !== input.channel) throw new PayvoraError('CHANNEL_CONFLICT', { channel: existing.channel, kind: existing.kind })
      } else if (open) {
        throw new PayvoraError('CHANNEL_CONFLICT', { channel: open.channel, kind: open.kind })
      }
      const priced = await this.priceAccountPurchase({ ...input, accountId })
      if (!existing || !['attempting', 'processing', 'paid'].includes(existing.state)) {
        if (input.kind === 'credit_package') await this.requirePackEligible(accountId)
        if (input.kind === 'subscription') {
          const account = await store.ensureAccount(accountId, input.userId)
          if (account.stripeSubscriptionId && (account.status === 'active' || account.status === 'trialing')) throw new PayvoraError('INVALID_SUBSCRIPTION_CHANGE', {}, 'Subscription already active. Renewals are invoiced by Stripe.')
        }
      }
      const purchase = existing && ['attempting', 'processing', 'paid'].includes(existing.state)
        ? existing
        : await store.insertPurchase({ kind: input.kind, accountId, targetId: priced.targetId, billingInterval: input.billingInterval ?? null, amountMinor: priced.amount, currency: priced.currency, state: 'attempting', channel: input.channel, idempotencyKey: input.idempotencyKey, promotionCode: input.promotionCode ?? null, metadata: { discountCodeId: priced.discountId, subtotal: priced.subtotal } })
      if (purchase.state === 'paid') return { purchaseId: purchase.id, status: 'paid', alreadyPaid: true }
      if (input.channel === 'checkout') return this.checkoutPurchase(purchase, priced, input)
      if (input.channel === 'spt') return this.machinePurchase(purchase, priced, input, input.sharedPaymentToken)
      return this.mppPurchase(purchase, priced, input)
    })
  }

  private async priceAccountPurchase(input: { accountId?: string; kind: 'credit_package' | 'subscription'; targetId: string; billingInterval?: 'month' | 'year'; currency?: string; promotionCode?: string; userId?: string }) {
    const store = await this.use()
    if (input.kind === 'subscription') {
      const plan = (await store.getPlan(input.targetId)) ?? (await store.getPlanBySlug(input.targetId))
      if (!plan?.isActive) throw new PayvoraError('PLAN_NOT_FOUND')
      const interval = input.billingInterval === 'year' ? 'year' : 'month'
      const price = await this.requireSyncedPlanPrice(plan, interval, input.currency)
      const discount = input.promotionCode ? await this.discounts.validate({ code: input.promotionCode, context: 'subscription', planId: plan.id, userId: input.userId, accountId: input.accountId, currency: price.currency }) : null
      const amount = price.promotionalAmountCents - discountMinor(price.promotionalAmountCents, discount)
      return { targetId: plan.id, stripePriceId: price.stripePriceId!, currency: price.currency, subtotal: price.promotionalAmountCents, amount, discount, discountId: discount?.id ?? '', interval, plan }
    }
    const pack = (await store.getPackage(input.targetId)) ?? (await store.getPackageBySlug(input.targetId))
    if (!pack?.isActive) throw new PayvoraError('PACKAGE_NOT_FOUND')
    const price = await this.requireSyncedPackagePrice(pack, input.currency)
    const discount = input.promotionCode ? await this.discounts.validate({ code: input.promotionCode, context: 'credit_package', userId: input.userId, accountId: input.accountId, currency: price.currency }) : null
    const amount = price.amountCents - discountMinor(price.amountCents, discount)
    return { targetId: pack.id, stripePriceId: price.stripePriceId!, currency: price.currency, subtotal: price.amountCents, amount, discount, discountId: discount?.id ?? '', interval: null as string | null, pack }
  }

  private async checkoutPurchase(purchase: any, priced: any, input: { accountId?: string; successUrl?: string; cancelUrl?: string; idempotencyKey: string; userId?: string; kind: string; billingInterval?: string }) {
    if (!input.successUrl || !input.cancelUrl) throw new PayvoraError('INVALID_INPUT', { field: 'successUrl' })
    if (purchase.checkoutUrl) return { purchaseId: purchase.id, sessionId: purchase.checkoutSessionId, url: purchase.checkoutUrl }
    const account = await (await this.use()).ensureAccount(input.accountId!, input.userId)
    if (account.blockedAt) throw new PayvoraError('ACCOUNT_BLOCKED')
    const customerId = await this.ensureCustomer(account)
    const metadata: Record<string, string> = { kind: input.kind, accountId: account.accountId, purchaseId: purchase.id, userId: input.userId ?? '', discountCodeId: priced.discountId, promotionCode: purchase.promotionCode ?? '', channel: 'checkout' }
    if (input.kind === 'subscription') {
      metadata.planId = priced.targetId
      metadata.billingInterval = input.billingInterval ?? 'month'
    } else {
      metadata.packageId = priced.targetId
    }
    const session = await this.requireStripe().createCheckoutSession({
      mode: input.kind === 'subscription' ? 'subscription' : 'payment',
      customerId,
      priceId: priced.stripePriceId,
      successUrl: input.successUrl,
      cancelUrl: input.cancelUrl,
      metadata,
      subscriptionMetadata: input.kind === 'subscription' ? { accountId: account.accountId, planId: priced.targetId, billingInterval: input.billingInterval ?? 'month' } : undefined,
      promotionCodeId: priced.discount?.stripePromotionCodeId ?? undefined,
      ...(input.kind === 'subscription' ? await overageLine(await this.use(), account, (await (await this.use()).getPlan(priced.targetId))!, input.billingInterval ?? 'month', priced.currency) : {}),
      automaticTax: this.config.stripe.automaticTax,
      automaticTaxFallback: this.config.stripe.automaticTaxFallback,
      idempotencyKey: input.idempotencyKey,
    })
    await (await this.use()).updatePurchase(purchase.id, { checkoutSessionId: session.id, checkoutUrl: session.url })
    return { purchaseId: purchase.id, sessionId: session.id, url: session.url }
  }

  private async machinePurchase(purchase: any, priced: any, input: { accountId?: string; idempotencyKey: string; userId?: string; kind: string; billingInterval?: string }, token?: string) {
    if (!token) throw new PayvoraError('INVALID_INPUT', { field: 'sharedPaymentToken' })
    const metadata: Record<string, string> = { accountId: input.accountId ?? '', purchaseId: purchase.id, kind: input.kind }
    if (priced.discountId) metadata.discountCodeId = priced.discountId
    try {
      const intent = await this.confirmMachineCharge(purchase, { token, amount: priced.amount, currency: priced.currency, idempotencyKey: purchase.paymentIntentId ? purchase.idempotencyKey : input.idempotencyKey, metadata })
      return await this.finishMachinePurchase(purchase, priced, input, intent, 'spt')
    } catch (error) {
      if (isPayvoraError(error) && (error.code === 'TOKEN_INVALID' || error.code === 'TOKEN_EXPIRED' || error.code === 'SPT_AMOUNT_EXCEEDED')) {
        const current = await (await this.use()).getPurchase(purchase.id)
        if (current && !current.paymentIntentId && current.state === 'attempting') await (await this.use()).updatePurchase(purchase.id, { state: 'failed' })
      }
      throw error
    }
  }

  private async mppPurchase(purchase: any, priced: any, input: { accountId?: string; idempotencyKey: string; userId?: string; kind: string; billingInterval?: string; paymentCredential?: string; challengeId?: string }) {
    const profileId = this.config.stripe.businessProfileId
    if (!profileId) throw new PayvoraError('CHANNEL_UNAVAILABLE', { channel: 'mpp', reason: 'profile' })
    const store = await this.use()
    const challenge = await this.resolvePurchaseChallenge(store, purchase, priced, input)
    if (!input.paymentCredential) {
      return { status: 402 as const, purchaseId: purchase.id, challengeId: challenge.id, amountMinor: challenge.amount, currency: challenge.currency, expiresAt: challenge.expiresAt, profileId, method: 'stripe' as const, intent: 'charge' as const }
    }
    const intent = await this.confirmMachineCharge(purchase, { token: input.paymentCredential, amount: challenge.amount, currency: challenge.currency, idempotencyKey: `mpp:${challenge.id}`, metadata: { accountId: input.accountId ?? '', purchaseId: purchase.id, kind: input.kind, challengeId: challenge.id, profileId } })
    const settled = await this.finishMachinePurchase(purchase, priced, input, intent, 'mpp')
    await store.updateChallenge(challenge.id, { state: 'paid', receipt: { challengeId: challenge.id, paymentIntentId: intent.id, amountMinor: intent.amount, currency: intent.currency } })
    return { ...settled, status: 200 as const, receipt: { challengeId: challenge.id, paymentIntentId: intent.id, amountMinor: intent.amount, currency: intent.currency } }
  }

  private async finishMachinePurchase(purchase: any, priced: any, input: { accountId?: string; userId?: string; kind: string; billingInterval?: string; promotionCode?: string }, intent: { id: string; status: string; amount: number; currency: string }, channel: string) {
    const store = await this.use()
    if (intent.status === 'succeeded') {
      await this.settleAccountPurchase(purchase, priced, input, intent, channel)
      await store.updatePurchase(purchase.id, { state: 'paid', paymentIntentId: intent.id })
      return { purchaseId: purchase.id, status: 'paid' as const, paymentIntentId: intent.id }
    }
    if (intent.status === 'requires_action' || intent.status === 'processing') {
      await store.updatePurchase(purchase.id, { state: 'processing', paymentIntentId: intent.id })
      throw new PayvoraError(intent.status === 'requires_action' ? 'ACTION_REQUIRED' : 'PAYMENT_PENDING', { status: intent.status, purchaseId: purchase.id })
    }
    await store.updatePurchase(purchase.id, { state: 'failed', paymentIntentId: intent.id })
    throw new PayvoraError('TOKEN_INVALID', { status: intent.status })
  }

  private async settleAccountPurchase(purchase: any, priced: any, input: { accountId?: string; userId?: string; billingInterval?: string }, intent: { id: string; amount: number; currency: string }, channel: string) {
    const session = {
      id: `purchase:${purchase.id}`,
      customer: null as string | null,
      subscription: null as string | null,
      payment_intent: intent.id,
      amount_subtotal: priced.subtotal,
      amount_total: intent.amount,
      currency: intent.currency,
      metadata: {
        accountId: input.accountId,
        userId: input.userId ?? '',
        planId: purchase.kind === 'subscription' ? purchase.targetId : '',
        packageId: purchase.kind === 'credit_package' ? purchase.targetId : '',
        billingInterval: input.billingInterval ?? purchase.billingInterval ?? 'month',
        discountCodeId: priced.discountId ?? '',
        promotionCode: purchase.promotionCode ?? '',
        channel,
        purchaseId: purchase.id,
      },
    }
    if (purchase.kind === 'subscription') {
      const account = await (await this.use()).ensureAccount(input.accountId!, input.userId)
      const customerId = await this.ensureCustomer(account)
      const trialEnd = paidPeriodEndUnix(session.metadata.billingInterval, this.config.now().getTime())
      const subscription = await this.requireStripe().createSubscriptionFromCharge({ customerId, priceId: priced.stripePriceId, metadata: { accountId: account.accountId, planId: purchase.targetId, billingInterval: session.metadata.billingInterval }, trialEnd })
      session.customer = customerId
      session.subscription = subscription.id
      await this.activateSubscription(session)
      return
    }
    const account = await (await this.use()).getAccount(input.accountId!)
    session.customer = account?.stripeCustomerId ?? null
    await this.grantPackage(session)
  }

  private async resolvePurchaseChallenge(store: PayvoraStore, purchase: { id: string }, priced: { amount: number; currency: string }, input: { challengeId?: string }) {
    if (input.challengeId) {
      const found = await store.getChallenge(input.challengeId)
      if (!found || found.purchaseId !== purchase.id && found.orderId !== purchase.id) throw new PayvoraError('CHALLENGE_NOT_FOUND')
      if (this.challengeExpired(found)) {
        if (found.state !== 'expired') await store.updateChallenge(found.id, { state: 'expired' })
        return this.mintPurchaseChallenge(store, purchase, priced)
      }
      return found
    }
    const open = await store.findOpenChallenge(purchase.id)
    if (open && !this.challengeExpired(open)) return open
    if (open && open.state !== 'expired') await store.updateChallenge(open.id, { state: 'expired' })
    return this.mintPurchaseChallenge(store, purchase, priced)
  }

  private async mintPurchaseChallenge(store: PayvoraStore, purchase: { id: string }, priced: { amount: number; currency: string }) {
    const id = createId('ch')
    const expiresAt = new Date(this.config.now().getTime() + 10 * 60 * 1000).toISOString()
    await store.insertChallenge({ id, orderId: purchase.id, attemptId: purchase.id, purchaseId: purchase.id, bindingDigest: sha256(`${id}:${purchase.id}:${priced.amount}:${priced.currency}`), amount: priced.amount, currency: priced.currency, expiresAt, state: 'open' })
    const created = await store.getChallenge(id)
    if (!created) throw new PayvoraError('CHALLENGE_NOT_FOUND')
    return created
  }

  private async settlePurchaseIntent(purchase: any, event: StripeEvent): Promise<void> {
    const store = await this.use()
    if (event.type === 'payment_intent.processing') {
      if (purchase.state !== 'paid') await store.updatePurchase(purchase.id, { state: 'processing', paymentIntentId: event.data.object.id })
      return
    }
    if (event.type === 'payment_intent.payment_failed' || event.type === 'payment_intent.canceled') {
      if (purchase.state === 'paid') return
      await store.updatePurchase(purchase.id, { state: event.type === 'payment_intent.canceled' ? 'canceled' : 'failed', paymentIntentId: event.data.object.id })
      return
    }
    if (event.type !== 'payment_intent.succeeded' || purchase.state === 'paid') return
    const priced = await this.priceAccountPurchase({ kind: purchase.kind, targetId: purchase.targetId, billingInterval: purchase.billingInterval, currency: purchase.currency, promotionCode: purchase.promotionCode ?? undefined, accountId: purchase.accountId, userId: undefined })
    await this.settleAccountPurchase(purchase, priced, { accountId: purchase.accountId, billingInterval: purchase.billingInterval }, { id: event.data.object.id, amount: purchase.amountMinor, currency: purchase.currency }, purchase.channel)
    await store.updatePurchase(purchase.id, { state: 'paid', paymentIntentId: event.data.object.id })
  }

  private async refundOrder(input: { orderId: string; reason?: string; amountMinor?: number; actor?: string; creditClawback?: string }) {
    const store = await this.use()
    const order = await store.getOrder(input.orderId)
    if (!order) throw new PayvoraError('ORDER_NOT_FOUND')
    if (order.paymentStatus !== 'paid' && order.paymentStatus !== 'partially_refunded') throw new PayvoraError('INVALID_INPUT', {}, 'Order is not paid')
    const attempts = await store.listAttempts(order.id)
    const paid = attempts.find((attempt) => attempt.paymentIntentId)
    if (!paid?.paymentIntentId) throw new PayvoraError('INVALID_INPUT', {}, 'No payment intent to refund')
    if (disputeBlocksRefund(order.disputeStatus)) throw new PayvoraError('DISPUTE_OPEN', { status: order.disputeStatus })
    const remaining = order.totalMinor - order.refundedMinor
    const requested = input.amountMinor ?? remaining
    if (requested <= 0 || requested > remaining) throw new PayvoraError('REFUND_EXCEEDS_PAYMENT', { remaining, requested })
    const refund = await this.requireStripe().refundPayment({ paymentIntentId: paid.paymentIntentId, amount: requested, reason: input.reason, idempotencyKey: `refund:${order.id}:${order.refundedMinor}:${requested}` })
    const refundedMinor = order.refundedMinor + refund.amount
    const paymentStatus = refundedMinor >= order.totalMinor ? 'refunded' : 'partially_refunded'
    const quote = await store.getQuote(order.quoteId)
    const mode = clawbackMode(input.creditClawback, 'none')
    await this.withEvents(() => store.transaction(async () => {
      await store.updateOrder(order.id, { paymentStatus, refundedMinor, orderStatus: paymentStatus === 'refunded' ? 'closed' : order.orderStatus })
      for (const log of await store.listPaymentsForOrder(order.id)) await store.setPaymentRefunded(log.id, log.refundedAmountCents + refund.amount)
      await store.insertPayment({ accountId: quote?.accountId ?? null, orderId: order.id, type: 'refund', amountCents: -refund.amount, currency: order.currency, providerObjectId: refund.id, oneTimePriceId: quote?.oneTimePriceId ?? null, channel: paid.channel, metadata: { reason: input.reason ?? null, actor: input.actor ?? 'buyer' } })
      if (input.actor === 'admin') await store.audit({ accountId: quote?.accountId ?? null, actorType: 'admin', action: 'admin_refund', payload: { orderId: order.id, amount: refund.amount } })
      if (paymentStatus === 'refunded') {
        await applyClawback(store, this as unknown as ModuleHost, { accountId: quote?.accountId ?? null, sourceIds: await rememberedSourceIds(store, order.id, paid.paymentIntentId), mode, idempotencyKey: `clawback:order:${order.id}` })
      }
      await this.recordEvent({
        type: 'payment.refunded',
        accountId: quote?.accountId ?? null,
        correlationId: refund.id,
        data: { orderId: order.id, purchaseId: null, amountMinor: refund.amount, currency: order.currency, refundId: refund.id },
      })
    }))
    return { refundId: refund.id, status: refund.status, amount: refund.amount, refundedMinor, paymentStatus }
  }

  private async refundPurchase(input: { purchaseId: string; amountMinor?: number; reason?: string; creditClawback?: string }) {
    const store = await this.use()
    const purchase = await store.getPurchase(input.purchaseId)
    if (!purchase) throw new PayvoraError('PURCHASE_NOT_FOUND')
    if (purchase.state !== 'paid' && purchase.state !== 'partially_refunded') throw new PayvoraError('INVALID_INPUT', {}, 'Purchase is not paid')
    if (!purchase.paymentIntentId) throw new PayvoraError('INVALID_INPUT', {}, 'No payment intent to refund')
    if (disputeBlocksRefund(purchase.disputeStatus)) throw new PayvoraError('DISPUTE_OPEN', { status: purchase.disputeStatus })
    const remaining = purchase.amountMinor - purchase.refundedMinor
    const requested = input.amountMinor ?? remaining
    if (requested <= 0 || requested > remaining) throw new PayvoraError('REFUND_EXCEEDS_PAYMENT', { remaining, requested })
    const refund = await this.requireStripe().refundPayment({ paymentIntentId: purchase.paymentIntentId, amount: requested, reason: input.reason, idempotencyKey: `refund:${purchase.id}:${purchase.refundedMinor}:${requested}` })
    const refundedMinor = purchase.refundedMinor + refund.amount
    const state = refundedMinor >= purchase.amountMinor ? 'refunded' : 'partially_refunded'
    const mode = clawbackMode(input.creditClawback, 'none')
    const log = await store.findPaymentByProvider(purchase.paymentIntentId)
    await this.withEvents(() => store.transaction(async () => {
      await store.updatePurchase(purchase.id, { state, refundedMinor })
      if (log) await store.setPaymentRefunded(log.id, log.refundedAmountCents + refund.amount)
      await store.insertPayment({ accountId: purchase.accountId, type: 'refund', amountCents: -refund.amount, currency: purchase.currency, providerObjectId: refund.id, planId: purchase.kind === 'subscription' ? purchase.targetId : null, packageId: purchase.kind === 'credit_package' ? purchase.targetId : null, oneTimePriceId: purchase.kind === 'one_time_catalog' ? purchase.targetId : null, channel: purchase.channel, metadata: { purchaseId: purchase.id, reason: input.reason ?? null, actor: 'admin' } })
      await store.audit({ accountId: purchase.accountId, actorType: 'admin', action: 'admin_refund', payload: { purchaseId: purchase.id, amount: refund.amount } })
      if (state === 'refunded') {
        await applyClawback(store, this as unknown as ModuleHost, { accountId: purchase.accountId, sourceIds: await rememberedSourceIds(store, null, purchase.paymentIntentId), mode, idempotencyKey: `clawback:purchase:${purchase.id}` })
      }
      await this.recordEvent({
        type: 'payment.refunded',
        accountId: purchase.accountId,
        correlationId: refund.id,
        data: { orderId: purchase.orderId ?? null, purchaseId: purchase.id, amountMinor: refund.amount, currency: purchase.currency, refundId: refund.id },
      })
    }))
    return { refundId: refund.id, status: refund.status, amount: refund.amount, refundedMinor, state }
  }

  private async refundPaymentLog(input: { paymentLogId?: string; stripeInvoiceId?: string; paymentIntentId?: string; amountMinor?: number; reason?: string; creditClawback?: string }) {
    const store = await this.use()
    let log = input.paymentLogId ? await store.getPayment(input.paymentLogId) : null
    if (!log && input.stripeInvoiceId) log = await store.findPaymentByProvider(input.stripeInvoiceId)
    if (!log && input.paymentIntentId) log = await store.findPaymentByProvider(input.paymentIntentId)
    if (!log && input.stripeInvoiceId) {
      const invoice = await this.requireStripe().retrieveInvoice(input.stripeInvoiceId)
      if (invoice.paymentIntentId) log = await store.findPaymentByProvider(invoice.paymentIntentId)
    }
    if (!log) throw new PayvoraError('INVALID_INPUT', { field: 'paymentLogId' }, 'Payment not found')
    if (log.orderId && !input.paymentLogId) return this.refundOrder({ orderId: log.orderId, amountMinor: input.amountMinor, reason: input.reason, actor: 'admin', creditClawback: input.creditClawback })
    if (disputeBlocksRefund(log.disputeStatus)) throw new PayvoraError('DISPUTE_OPEN', { status: log.disputeStatus })
    const remaining = log.amountCents - log.refundedAmountCents
    const requested = input.amountMinor ?? remaining
    if (requested <= 0 || requested > remaining) throw new PayvoraError('REFUND_EXCEEDS_PAYMENT', { remaining, requested })
    let paymentIntentId = input.paymentIntentId ?? (String(log.providerObjectId ?? '').startsWith('pi_') ? log.providerObjectId : null)
    let chargeId: string | null = null
    if (!paymentIntentId && input.stripeInvoiceId) {
      const invoice = await this.requireStripe().retrieveInvoice(input.stripeInvoiceId)
      paymentIntentId = invoice.paymentIntentId
      chargeId = invoice.chargeId
    }
    if (!paymentIntentId && String(log.providerObjectId ?? '').startsWith('in_')) {
      const invoice = await this.requireStripe().retrieveInvoice(log.providerObjectId)
      paymentIntentId = invoice.paymentIntentId
      chargeId = invoice.chargeId
    }
    if (!paymentIntentId && !chargeId) throw new PayvoraError('INVALID_INPUT', {}, 'No payment intent to refund')
    const refund = await this.requireStripe().refundPayment({ paymentIntentId: paymentIntentId ?? undefined, chargeId: chargeId ?? undefined, amount: requested, reason: input.reason, idempotencyKey: `refund:${log.id}:${log.refundedAmountCents}:${requested}` })
    const refundedAmountCents = log.refundedAmountCents + refund.amount
    const full = refundedAmountCents >= log.amountCents
    const mode = clawbackMode(input.creditClawback, 'none')
    await this.withEvents(() => store.transaction(async () => {
      await store.setPaymentRefunded(log.id, refundedAmountCents)
      await store.insertPayment({ accountId: log.accountId, orderId: log.orderId, type: 'refund', amountCents: -refund.amount, currency: log.currency, providerObjectId: refund.id, planId: log.planId, packageId: log.packageId, oneTimePriceId: log.oneTimePriceId, channel: log.channel, metadata: { paymentLogId: log.id, reason: input.reason ?? null, actor: 'admin' } })
      await store.audit({ accountId: log.accountId, actorType: 'admin', action: 'admin_refund', payload: { paymentLogId: log.id, amount: refund.amount } })
      if (full) await applyClawback(store, this as unknown as ModuleHost, { accountId: log.accountId, sourceIds: await rememberedSourceIds(store, log.orderId, log.providerObjectId), mode, idempotencyKey: `clawback:log:${log.id}` })
      await this.recordEvent({
        type: 'payment.refunded',
        accountId: log.accountId,
        correlationId: refund.id,
        data: { orderId: log.orderId, purchaseId: null, amountMinor: refund.amount, currency: log.currency, refundId: refund.id },
      })
    }))
    return { refundId: refund.id, status: refund.status, amount: refund.amount, refundedAmountCents, paymentLogId: log.id }
  }

  private reportingOf(currency: string, amountCents: number, at: string): { currency: string; amountCents: number } | null {
    const target = this.config.reportingCurrency
    if (!target) return null
    const from = currency.toLowerCase()
    if (from === target) return { currency: target, amountCents }
    const rate = this.config.fxRateProvider?.(from, target, at.slice(0, 10))
    if (typeof rate !== 'number' || !Number.isFinite(rate)) return null
    return { currency: target, amountCents: Math.round(amountCents * rate) }
  }

  private async requirePackEligible(accountId: string): Promise<AccountRow> {
    const account = await (await this.use()).getAccount(accountId)
    if (!account || account.status !== 'active' || account.cancelAtPeriodEnd || !account.stripeSubscriptionId) {
      throw new PayvoraError('CREDIT_PACK_PURCHASE_NOT_ALLOWED')
    }
    return account
  }

  private async ensureCustomer(account: AccountRow): Promise<string> {
    if (account.stripeCustomerId) return account.stripeCustomerId
    const customer = await this.requireStripe().createCustomer({ accountId: account.accountId, email: account.email ?? undefined, name: account.name ?? undefined })
    await (await this.use()).updateAccount(account.accountId, { stripeCustomerId: customer.id })
    return customer.id
  }

  private async syncCustomer(input: { accountId: string; email?: string; name?: string; metadata?: Record<string, string> }, transfer: boolean) {
    const store = await this.use()
    const account = await store.getAccount(input.accountId)
    if (!account) throw new PayvoraError('ACCOUNT_NOT_FOUND')
    if (account.stripeCustomerId && (input.email !== undefined || input.name !== undefined)) {
      const stripe = this.requireStripe()
      if (transfer) {
        const active = await stripe.listActiveSubscriptions(account.stripeCustomerId)
        if (active.length > 1) throw new PayvoraError('INVALID_SUBSCRIPTION_CHANGE', {}, 'Customer has more than one active Stripe subscription')
      }
      await stripe.updateCustomer({ customerId: account.stripeCustomerId, email: input.email, name: input.name })
    }
    const patch: Partial<AccountRow> = {}
    if (input.email !== undefined) patch.email = input.email
    if (input.name !== undefined) patch.name = input.name
    if (input.metadata !== undefined) patch.metadata = input.metadata
    if (Object.keys(patch).length) await store.updateAccount(account.accountId, patch)
    return this.billingView(account.accountId)
  }

  webhooks = createWebhooks(this as unknown as ModuleHost)

  private async onCheckoutCompleted(session: Record<string, any>): Promise<void> {
    const kind = session.metadata?.kind
    if (kind === 'subscription') await this.activateSubscription(session)
    if (kind === 'custom_contract') await this.activateCustomCheckout(session)
    if (kind === 'credit_package') await this.grantPackage(session)
    if (kind === 'one_time') await this.grantOneTime(session)
    if (kind === 'order') await this.markOrderPaid(session)
    if (session.metadata?.purchaseId) await (await this.use()).updatePurchase(session.metadata.purchaseId, { state: 'paid', paymentIntentId: session.payment_intent ?? null, checkoutSessionId: session.id })
  }

  private async activateSubscription(session: Record<string, any>): Promise<void> {
    const store = await this.use()
    const accountId = session.metadata.accountId as string
    const plan = await store.getPlan(session.metadata.planId)
    if (!plan) throw new PayvoraError('PLAN_NOT_FOUND')
    const interval = session.metadata.billingInterval === 'year' ? 'year' : 'month'
    let periodEnd: string | null = null
    let subscriptionStatus = 'active'
    let liveSubscription: StripeSubscription | null = null
    if (session.subscription) {
      liveSubscription = await this.requireStripe().retrieveSubscription(session.subscription)
      const period = subscriptionPeriodEndUnix(liveSubscription)
      periodEnd = period ? new Date(period * 1000).toISOString() : null
      if (liveSubscription.status === 'trialing') subscriptionStatus = 'trialing'
    }
    const previous = await store.getAccount(accountId)
    const previousSubscriptionId = previous?.stripeSubscriptionId ?? null
    await this.withEvents(() => store.transaction(async () => {
      await store.ensureAccount(accountId, session.metadata.userId || undefined)
      await store.updateAccount(accountId, {
        stripeCustomerId: session.customer,
        stripeSubscriptionId: session.subscription,
        planId: plan.id,
        status: subscriptionStatus,
        billingInterval: interval,
        currentPeriodEnd: periodEnd,
        cancelAtPeriodEnd: false,
        pendingDowngradePlanId: null,
        pendingDowngradeInterval: null,
        stripeScheduleId: null,
        ...(session.metadata.catalogId ? { catalogId: session.metadata.catalogId, catalogEntryId: session.metadata.catalogEntryId || null } : {}),
      })
      await store.audit({ accountId, action: 'checkout_completed', payload: { sessionId: session.id, planId: plan.id, billingInterval: interval } })
      await this.recordEvent({
        type: 'subscription.created',
        accountId,
        correlationId: String(session.id),
        data: { planId: plan.id, billingInterval: interval, stripeSubscriptionId: session.subscription ?? null },
      })
      await releaseSubscriptionCredits(this as unknown as ModuleHost, {
        accountId,
        plan,
        interval,
        catalogEntryId: session.metadata.catalogEntryId || null,
        subscriptionId: session.subscription ?? null,
        idempotencyKey: `checkout:${session.id}`,
        reason: 'subscription_checkout',
        periodStart: this.config.now().toISOString(),
        periodEnd,
        ...(liveSubscription ? await syncSubscriptionItems(this as unknown as ModuleHost, accountId, liveSubscription) : { seatQuantity: Math.max(1, Number(session.metadata.quantity) || 1), addonCredits: 0 }),
      })
      if (subscriptionStatus === 'trialing') {
        await this.recordEvent({ type: 'trial.started', accountId, correlationId: String(session.id), data: { planId: plan.id, endsAt: periodEnd } })
      }
      await store.insertPayment({ accountId, type: 'initial', amountCents: Number(session.amount_total ?? 0), currency: session.currency ?? plan.currency, providerObjectId: session.subscription ?? session.payment_intent, planId: plan.id, channel: session.metadata.channel || 'checkout', metadata: { billingInterval: interval, subtotalCents: session.amount_subtotal ?? null, discountAmountCents: Math.max(0, Number(session.amount_subtotal ?? 0) - Number(session.amount_total ?? 0)), discountCodeId: session.metadata.discountCodeId || null, promotionCode: session.metadata.promotionCode || null, planId: plan.id, grantKey: `checkout:${session.id}` } })
    }))
    await this.cancelReplacedSubscription(previousSubscriptionId, session.subscription)
    await this.recordRedemption(session, 'subscription_initial')
  }

  private async cancelReplacedSubscription(previousSubscriptionId: string | null, currentSubscriptionId: string | null | undefined): Promise<void> {
    if (!previousSubscriptionId || !currentSubscriptionId || previousSubscriptionId === currentSubscriptionId || !this.stripe) return
    try {
      await this.stripe.cancelSubscription({ subscriptionId: previousSubscriptionId })
    } catch {
      // The replaced subscription may already be canceled.
    }
  }

  private async grantPackage(session: Record<string, any>): Promise<void> {
    const store = await this.use()
    const account = await store.getAccount(session.metadata.accountId)
    const pack = await store.getPackage(session.metadata.packageId)
    if (!account || !pack || account.status !== 'active' || account.cancelAtPeriodEnd) {
      await store.audit({ accountId: session.metadata.accountId, action: 'credit_package_rejected', payload: { sessionId: session.id } })
      if (session.payment_intent) {
        await this.requireStripe().refundPayment({ paymentIntentId: session.payment_intent, idempotencyKey: `reject:${session.id}` })
      }
      return
    }
    await this.credits.grant({ accountId: account.accountId, amount: pack.creditsAmount, reason: 'credit_package', idempotencyKey: `pack:${session.id}`, kind: 'grant' })
    await store.insertPayment({ accountId: account.accountId, type: 'credit_package', amountCents: Number(session.amount_total ?? pack.amountCents), currency: session.currency ?? pack.currency, providerObjectId: session.payment_intent, packageId: pack.id, channel: session.metadata.channel || 'checkout', metadata: { packageId: pack.id, discountCodeId: session.metadata.discountCodeId || null, promotionCode: session.metadata.promotionCode || null, subtotalCents: session.amount_subtotal ?? null, discountAmountCents: Math.max(0, Number(session.amount_subtotal ?? 0) - Number(session.amount_total ?? 0)), grantKey: `pack:${session.id}` } })
    await store.audit({ accountId: account.accountId, action: 'credit_package_purchased', payload: { sessionId: session.id, packageId: pack.id } })
    await this.recordRedemption(session, 'credit_package')
  }

  private async grantOneTime(session: Record<string, any>): Promise<void> {
    const store = await this.use()
    const price = await store.getOneTime(session.metadata.oneTimePriceId)
    if (!price) return
    const wanted = String(session.currency ?? price.currency).toLowerCase()
    const priced = (await store.listOneTimeAmounts(price.id)).find((row) => row.currency === wanted)
    const credits = priced?.creditsGranted ?? price.creditsGranted
    if (credits > 0 && session.metadata.accountId) {
      await this.credits.grant({ accountId: session.metadata.accountId, amount: credits, reason: 'one_time_price', idempotencyKey: `once:${session.id}`, kind: 'grant' })
    }
    await store.insertPayment({ accountId: session.metadata.accountId, type: 'one_time', amountCents: Number(session.amount_total ?? price.amountCents), currency: session.currency ?? price.currency, providerObjectId: session.payment_intent, oneTimePriceId: price.id, channel: 'checkout', metadata: { priceId: price.id, grantKey: `once:${session.id}` } })
    await this.recordRedemption(session, 'one_time')
  }

  private async recordRedemption(session: Record<string, any>, context: string): Promise<void> {
    if (!session.metadata?.discountCodeId) return
    const store = await this.use()
    if (await store.redemptionBySession(session.id)) return
    try {
      await store.insertRedemption({
        discountCodeId: session.metadata.discountCodeId,
        accountId: session.metadata.accountId,
        userId: session.metadata.userId || null,
        context,
        sessionId: session.id,
        subtotalCents: Number(session.amount_subtotal ?? 0),
        discountAmountCents: Math.max(0, Number(session.amount_subtotal ?? 0) - Number(session.amount_total ?? 0)),
        amountPaidCents: Number(session.amount_total ?? 0),
        currency: session.currency ?? this.config.currency,
      })
    } catch {
      return
    }
  }

  private async activateCustomCheckout(session: Record<string, any>): Promise<void> {
    const store = await this.use()
    const accountId = String(session.metadata.accountId)
    const credits = Number(session.metadata.creditsPerPeriod)
    const interval = String(session.metadata.billingInterval || 'month')
    let periodEnd: string | null = null
    if (session.subscription) {
      const subscription = await this.requireStripe().retrieveSubscription(session.subscription)
      const period = subscriptionPeriodEndUnix(subscription)
      periodEnd = period ? new Date(period * 1000).toISOString() : null
    }
    const previousSubscriptionId = (await store.getAccount(accountId))?.stripeSubscriptionId ?? null
    await this.withEvents(() => store.transaction(async () => {
      await store.updateAccount(accountId, {
        stripeCustomerId: session.customer,
        stripeSubscriptionId: session.subscription,
        planId: session.metadata.planId,
        status: 'active',
        billingInterval: interval,
        currentPeriodEnd: periodEnd,
        overageEnabled: session.metadata.overage === '1',
        ...CONTRACT_ACCOUNT_RESET,
      })
      if (session.metadata.payvora_contract_id) await store.updateCustomContract(session.metadata.payvora_contract_id, { status: 'active', stripeSubscriptionId: session.subscription })
      if (!(await store.getLedger(`checkout:${session.id}`))) {
        await store.cancelAccountCreditDrips(accountId)
        if (credits > 0) await this.credits.grant({ accountId, amount: credits, reason: 'custom_contract', idempotencyKey: `checkout:${session.id}`, kind: 'grant', metadata: { interval, bucket: 'plan' } })
      }
      await this.recordEvent({
        type: 'subscription.created',
        accountId,
        correlationId: String(session.id),
        data: { planId: session.metadata.planId, billingInterval: interval, stripeSubscriptionId: session.subscription ?? null },
      })
    }))
    await this.cancelReplacedSubscription(previousSubscriptionId, session.subscription)
  }

  private async activateSendInvoiceContract(invoice: Record<string, any>, subscription: { id: string; customer: string; metadata: Record<string, string>; status: string }): Promise<void> {
    const store = await this.use()
    const accountId = subscription.metadata.accountId
    const contractId = subscription.metadata.payvora_contract_id
    if (!accountId || !contractId) return
    const credits = Number(subscription.metadata.creditsPerPeriod)
    const interval = subscription.metadata.billingInterval || 'month'
    const period = subscriptionPeriodEndUnix(subscription as any)
    const previousSubscriptionId = (await store.getAccount(accountId))?.stripeSubscriptionId ?? null
    await this.withEvents(() => store.transaction(async () => {
      await store.updateAccount(accountId, {
        stripeCustomerId: subscription.customer,
        stripeSubscriptionId: subscription.id,
        planId: subscription.metadata.planId,
        status: 'active',
        billingInterval: interval,
        currentPeriodEnd: period ? new Date(period * 1000).toISOString() : null,
        overageEnabled: subscription.metadata.overage === '1',
        ...CONTRACT_ACCOUNT_RESET,
      })
      await store.updateCustomContract(contractId, { status: 'active', stripeSubscriptionId: subscription.id, stripeInvoiceId: String(invoice.id) })
      if (!(await store.getLedger(`invoice:${invoice.id}`))) {
        await store.cancelAccountCreditDrips(accountId)
        if (credits > 0) await this.credits.grant({ accountId, amount: credits, reason: 'custom_contract', idempotencyKey: `invoice:${invoice.id}`, kind: 'grant', metadata: { interval, bucket: 'plan' } })
      }
      await store.insertPayment({ accountId, type: 'initial', amountCents: Number(invoice.amount_paid ?? 0), currency: invoice.currency ?? 'usd', providerObjectId: String(invoice.id), planId: subscription.metadata.planId, channel: 'invoice', metadata: { contractId, grantKey: `invoice:${invoice.id}` } })
      await this.recordEvent({
        type: 'subscription.created',
        accountId,
        correlationId: String(invoice.id),
        data: { planId: subscription.metadata.planId, billingInterval: interval, stripeSubscriptionId: subscription.id },
      })
    }))
    await this.cancelReplacedSubscription(previousSubscriptionId, subscription.id)
    if (subscription.metadata.autoConvert === '1' && invoice.payment_method_type === 'card' && invoice.payment_method) {
      await this.requireStripe().chargeSubscriptionAutomatically({ subscriptionId: subscription.id, paymentMethodId: String(invoice.payment_method) })
    }
  }

  private async onInvoicePaid(invoice: Record<string, any>): Promise<void> {
    const reason = invoice.billing_reason
    const grantFlag = invoice.metadata?.payvora_credit_grant
    if (reason === 'subscription_create') {
      if (invoice.subscription) {
        const created = await this.requireStripe().retrieveSubscription(invoice.subscription)
        if (created.metadata.payvora_contract_id && created.metadata.collectionMethod === 'send_invoice') await this.activateSendInvoiceContract(invoice, created)
        else if (created.metadata.payvora_trial_id) await this.trials.completeFromSubscription(created)
      }
      return
    }
    if (reason === 'subscription_update' && grantFlag !== 'full') return
    if (reason !== 'subscription_cycle' && grantFlag !== 'full') return
    const subscription = await this.requireStripe().retrieveSubscription(invoice.subscription)
    const accountId = subscription.metadata.accountId
    const plan = await (await this.use()).getPlan(subscription.metadata.planId)
    if (!accountId || !plan) return
    const interval = subscription.metadata.payvora_contract_id ? subscription.metadata.billingInterval : subscription.metadata.billingInterval === 'year' ? 'year' : 'month'
    const contractCredits = Number(subscription.metadata.creditsPerPeriod)
    const contract = Boolean(subscription.metadata.payvora_contract_id) && Number.isFinite(contractCredits)
    const period = subscriptionPeriodEndUnix(subscription)
    const store = await this.use()
    const resumePending = subscription.metadata.payvora_resume === 'pending'
    const earlyRenewal = subscription.metadata.payvora_early_renewal === '1' || reason === 'subscription_cycle'
    const lifecycle = resumePending ? 'subscription.resumed' : earlyRenewal ? 'subscription.renewed' : 'subscription.upgraded'
    await this.withEvents(() => store.transaction(async () => {
      await store.updateAccount(accountId, {
        planId: plan.id,
        billingInterval: interval,
        status: subscription.status === 'active' || resumePending ? 'active' : subscription.status,
        currentPeriodEnd: period ? new Date(period * 1000).toISOString() : null,
        stripeSubscriptionId: subscription.id,
        ...(subscription.metadata.catalogId ? { catalogId: subscription.metadata.catalogId, catalogEntryId: subscription.metadata.catalogEntryId || null } : {}),
        ...(resumePending ? { pausedAt: null, pauseStartsAt: null, pauseEndsAt: null } : {}),
        ...(reason === 'subscription_cycle' ? { meteredOverageCredits: 0 } : {}),
      })
      if (contract) {
        if (!(await store.getLedger(`invoice:${invoice.id}`))) {
          await store.cancelAccountCreditDrips(accountId)
          if (contractCredits > 0) {
            await this.credits.grant({ accountId, amount: contractCredits, reason: lifecycle === 'subscription.upgraded' ? 'subscription_upgrade' : 'subscription_renewal', idempotencyKey: `invoice:${invoice.id}`, kind: 'grant', metadata: { billingReason: reason } })
          }
        }
      } else {
        await releaseSubscriptionCredits(this as unknown as ModuleHost, {
          accountId,
          plan,
          interval,
          catalogEntryId: subscription.metadata.catalogEntryId || null,
          subscriptionId: subscription.id,
          idempotencyKey: `invoice:${invoice.id}`,
          reason: lifecycle === 'subscription.upgraded' ? 'subscription_upgrade' : 'subscription_renewal',
          periodStart: this.config.now().toISOString(),
          periodEnd: period ? new Date(period * 1000).toISOString() : null,
          metadata: { billingReason: reason },
          ...(await syncSubscriptionItems(this as unknown as ModuleHost, accountId, subscription)),
        })
      }
      await store.insertPayment({ accountId, type: lifecycle === 'subscription.upgraded' ? 'upgrade' : 'renewal', amountCents: Number(invoice.amount_paid ?? 0), currency: invoice.currency ?? plan.currency, providerObjectId: invoice.id, planId: plan.id, channel: 'invoice', metadata: { billingInterval: interval, grantKey: `invoice:${invoice.id}` } })
      await store.audit({ accountId, action: 'invoice_paid', payload: { invoiceId: invoice.id, billingReason: reason } })
      await store.resolveUpgradeAttempts(accountId)
      await this.recordEvent({
        type: 'invoice.paid',
        accountId,
        correlationId: String(invoice.id),
        data: { invoiceId: String(invoice.id), billingReason: String(reason), amountMinor: Number(invoice.amount_paid ?? 0), currency: String(invoice.currency ?? plan.currency) },
      })
      if (lifecycle === 'subscription.resumed') {
        await this.recordEvent({
          type: 'subscription.resumed',
          accountId,
          correlationId: String(invoice.id),
          data: { stripeSubscriptionId: subscription.id },
        })
      } else {
        await this.recordEvent({
          type: lifecycle,
          accountId,
          correlationId: String(invoice.id),
          data: { planId: plan.id, billingInterval: interval },
        })
      }
    }))
    if ((resumePending || subscription.metadata.payvora_early_renewal === '1') && this.stripe) {
      await this.stripe.updateSubscription({
        subscriptionId: subscription.id,
        metadata: { ...subscription.metadata, payvora_resume: '', payvora_early_renewal: '' },
      })
    }
  }

  private async onSubscriptionUpdated(subscription: Record<string, any>): Promise<void> {
    const store = await this.use()
    if (subscription.status === 'past_due' && subscription.id && this.stripe) {
      try {
        const live = await this.stripe.retrieveSubscription(subscription.id)
        subscription = { ...subscription, status: live.status, cancel_at_period_end: live.cancel_at_period_end, items: live.items, current_period_end: live.current_period_end }
      } catch {
        // Keep the webhook payload when Stripe cannot be read.
      }
    }
    const accountId = subscription.metadata?.accountId as string | undefined
    if (!accountId) return
    const account = await store.getAccount(accountId)
    if (!account) return
    if (account.stripeSubscriptionId && subscription.id && account.stripeSubscriptionId !== subscription.id) return
    const cancel = Boolean(subscription.cancel_at_period_end)
    const period = subscriptionPeriodEndUnix(subscription)
    const patch: Partial<AccountRow> = {
      cancelAtPeriodEnd: cancel,
      status: subscription.status ?? account.status,
      currentPeriodEnd: period ? new Date(period * 1000).toISOString() : account.currentPeriodEnd,
    }
    let priceId: string | undefined
    for (const item of subscription.items?.data ?? []) {
      const candidate = item.price?.id as string | undefined
      if (!candidate) continue
      if (await store.findAddonByStripePriceId(candidate)) continue
      priceId = candidate
      break
    }
    if (priceId) {
      const price = await store.findPlanPriceByStripePriceId(priceId)
      if (price) {
        patch.planId = price.planId
        patch.billingInterval = price.interval
      }
    }
    if (cancel) patch.autoPurchaseExtraCredits = false
    if (!cancel && account.cancelAtPeriodEnd) patch.autoPurchaseExtraCredits = true
    const scheduled = cancel && !account.cancelAtPeriodEnd
    const reverted = !cancel && account.cancelAtPeriodEnd
    const nextStatus = patch.status ?? account.status
    const becamePastDue = nextStatus === 'past_due' && account.status !== 'past_due'
    const recovered = nextStatus === 'active' && account.status === 'past_due'
    const planChanged = Boolean((patch.planId && patch.planId !== account.planId) || (patch.billingInterval && patch.billingInterval !== account.billingInterval))
    await this.withEvents(() => store.transaction(async () => {
      await store.updateAccount(accountId, patch)
      if (subscription.items?.data?.length) await syncSubscriptionItems(this as unknown as ModuleHost, accountId, subscription as StripeSubscription)
      if (nextStatus === 'canceled' || planChanged) {
        await store.cancelAccountCreditDrips(accountId)
      }
      if (nextStatus === 'canceled') await store.removeAccountAddons(accountId)
      if (scheduled) {
        await this.recordEvent({
          type: 'subscription.cancel_scheduled',
          accountId,
          correlationId: String(subscription.id),
          data: { stripeSubscriptionId: subscription.id, cancelAtPeriodEnd: true },
        })
      }
      if (reverted) {
        await this.recordEvent({
          type: 'subscription.cancel_reverted',
          accountId,
          correlationId: String(subscription.id),
          data: { stripeSubscriptionId: subscription.id, cancelAtPeriodEnd: false },
        })
      }
      if (becamePastDue) {
        await this.recordEvent({
          type: 'subscription.past_due',
          accountId,
          correlationId: String(subscription.id),
          data: { stripeSubscriptionId: subscription.id },
        })
      }
      if (recovered) {
        await this.recordEvent({
          type: 'subscription.recovered',
          accountId,
          correlationId: String(subscription.id),
          data: { stripeSubscriptionId: subscription.id },
        })
      }
    }))
  }

  private async onSubscriptionDeleted(subscription: Record<string, any>, eventId: string): Promise<void> {
    const store = await this.use()
    const accountId = subscription.metadata?.accountId as string | undefined
    if (!accountId) return
    const account = await store.getAccount(accountId)
    if (!account) return
    if (account.stripeSubscriptionId && account.stripeSubscriptionId !== subscription.id) return
    if (account.status === 'canceled' && !account.stripeSubscriptionId) return
    await resetUnbilledMeter(this as unknown as ModuleHost, account, `meter-reset:${subscription.id}:${account.meteredOverageCredits}`)
    await this.withEvents(() => store.transaction(async () => {
      if (account.creditsBalance > 0) {
        await this.mutateCredits({ accountId, amount: account.creditsBalance, reason: 'subscription_ended', idempotencyKey: `sub-end:${subscription.id}:${eventId}`, direction: 'debit', kind: 'expire' })
      }
      await store.cancelAccountCreditDrips(accountId)
      await store.removeAccountAddons(accountId)
      await store.updateAccount(accountId, { status: 'canceled', stripeSubscriptionId: null, planId: null, billingInterval: null, cancelAtPeriodEnd: false, pendingDowngradePlanId: null, pendingDowngradeInterval: null, stripeScheduleId: null })
      await store.audit({ accountId, action: 'subscription_ended_credits_zeroed', payload: { subscriptionId: subscription.id } })
      await this.recordEvent({
        type: 'subscription.canceled',
        accountId,
        correlationId: String(subscription.id),
        data: { stripeSubscriptionId: subscription.id },
      })
    }))
  }

  discounts = createDiscounts(this as unknown as ModuleHost)
  invoices = createInvoices(this as unknown as ModuleHost)

  portal = createPortal(this as unknown as ModuleHost)

  subscriptions = createSubscriptions(this as unknown as ModuleHost)

  vouchers = createVouchers(this as unknown as ModuleHost)

  maintenance = createMaintenance(this as unknown as ModuleHost)

  admin = {
    ...createAdmin(this as unknown as ModuleHost),
    vouchers: this.vouchers.admin,
    prune: (input?: { dryRun?: boolean }) => this.maintenance.prune(input),
  }

  async registerService(definition: ServiceDefinition): Promise<void> {
    this.handlers.set(definition.id, definition)
    const pricing = definition.pricing.type === 'fixed'
      ? { type: 'fixed', amountMinor: definition.pricing.amountMinor, currency: definition.pricing.currency }
      : { type: 'dynamic', currency: definition.pricing.currency }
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
  }

  services = {
    list: async () => (await this.use()).listServices(),
    get: async (id: string) => (await this.use()).getService(id),
  }

  quotes = createQuotes(this as unknown as ModuleHost)

  orders = createOrders(this as unknown as ModuleHost)

  purchases = createPurchases(this as unknown as ModuleHost)

  private async prepareOrderCheckout(order: { id: string; quoteId: string; totalMinor: number; currency: string }): Promise<{ customerId?: string; priceId: string }> {
    const store = await this.use()
    const quote = await store.getQuote(order.quoteId)
    let priceId: string | null = null
    if (quote?.oneTimePriceId) {
      const offer = await store.getOneTime(quote.oneTimePriceId)
      if (offer?.isActive) {
        const priced = await this.requireSyncedOneTimePrice(offer, order.currency).catch(() => null)
        priceId = priced?.stripePriceId ?? null
      }
    }
    let customerId: string | undefined
    if (quote?.accountId) {
      const account = await store.ensureAccount(quote.accountId)
      customerId = await this.ensureCustomer(account)
    }
    if (!priceId) {
      priceId = await this.ensureOrderPrice(order)
      if (!customerId) customerId = (await this.requireStripe().createCustomer({ accountId: `order:${order.id}` })).id
    }
    return { customerId, priceId }
  }

  private async ensureOrderPrice(order: { id: string; totalMinor: number; currency: string }): Promise<string> {
    const stripe = this.requireStripe()
    const product = await stripe.ensureProduct({ name: `Order ${order.id}`, metadata: { order_id: order.id } })
    const price = await stripe.ensureOneTimePrice({ productId: product.id, unitAmount: order.totalMinor, currency: order.currency, lookupKey: `order:${order.id}:${order.totalMinor}` })
    return price.id
  }

  private async reserveAttempt(order: { id: string; totalMinor: number; currency: string; paymentStatus: string }, channel: string, idempotencyKey: string): Promise<any> {
    const store = await this.use()
    return store.transaction(async () => {
      const attempts = await store.listAttempts(order.id)
      const open = attempts.find((attempt) => attempt.state === 'attempting' || attempt.state === 'processing' || attempt.state === 'paid')
      if (open && open.channel !== channel && open.state !== 'paid') throw new PayvoraError('CHANNEL_CONFLICT', { channel: open.channel })
      const same = attempts.find((attempt) => attempt.idempotencyKey === idempotencyKey)
      if (same) return same
      if (open && open.channel === channel) return open
      const id = createId('att')
      await store.insertAttempt({ id, orderId: order.id, channel, state: 'attempting', amount: order.totalMinor, currency: order.currency, idempotencyKey })
      return (await store.listAttempts(order.id)).find((attempt) => attempt.id === id)
    })
  }

  private async markOrderPaid(session: Record<string, any>): Promise<void> {
    await this.finishOrderPayment(session.metadata.orderId, session.payment_intent, 'checkout', session.metadata.attemptId)
  }

  private async finishOrderPayment(orderId: string, paymentIntentId: string | null, channel: string, attemptId?: string): Promise<void> {
    await this.withLock(`order:${orderId}`, () => this.applyOrderPayment(orderId, paymentIntentId, channel, attemptId))
  }

  private async applyOrderPayment(orderId: string, paymentIntentId: string | null, channel: string, attemptId?: string): Promise<void> {
    const store = await this.use()
    let shouldFulfill = false
    await this.withEvents(() => store.transaction(async () => {
      const order = await store.getOrder(orderId)
      if (!order || order.paymentStatus === 'paid') return
      const attempts = await store.listAttempts(orderId)
      const attempt =
        (attemptId ? attempts.find((item) => item.id === attemptId) : undefined) ??
        attempts.find((item) => item.channel === channel && item.state !== 'expired' && item.state !== 'failed') ??
        attempts[attempts.length - 1]
      if (attempt) await store.updateAttempt(attempt.id, { state: 'paid', paymentIntentId: paymentIntentId ?? undefined })
      await store.updateOrder(orderId, { paymentStatus: 'paid', orderStatus: 'paid' })
      const quote = await store.getQuote(order.quoteId)
      await store.insertPayment({ orderId, accountId: quote?.accountId ?? null, type: `order_${channel}`, amountCents: order.totalMinor, currency: order.currency, providerObjectId: paymentIntentId, channel, oneTimePriceId: quote?.oneTimePriceId ?? null, metadata: quote?.oneTimePriceId ? { priceId: quote.oneTimePriceId } : undefined })
      const purchase = await store.findPurchaseByOrder(orderId)
      if (purchase && purchase.state !== 'paid') await store.updatePurchase(purchase.id, { state: 'paid', paymentIntentId })
      await this.recordEvent({
        type: 'order.paid',
        accountId: quote?.accountId ?? null,
        correlationId: orderId,
        data: { orderId, channel, amountMinor: order.totalMinor, currency: order.currency },
      })
      shouldFulfill = true
    }))
    if (shouldFulfill) await this.fulfill(orderId)
  }

  private async settleMachineCharge(orderId: string, attempt: { id: string }, intent: { id: string; status: string }, channel: string): Promise<void> {
    const store = await this.use()
    if (intent.status === 'succeeded') {
      await store.updateAttempt(attempt.id, { state: 'paid', paymentIntentId: intent.id })
      await this.applyOrderPayment(orderId, intent.id, channel, attempt.id)
      return
    }
    if (intent.status === 'requires_action' || intent.status === 'processing') {
      await store.updateAttempt(attempt.id, { state: 'processing', paymentIntentId: intent.id })
      throw new PayvoraError(intent.status === 'requires_action' ? 'ACTION_REQUIRED' : 'PAYMENT_PENDING', { status: intent.status })
    }
    await store.updateAttempt(attempt.id, { state: 'failed', paymentIntentId: intent.id })
    throw new PayvoraError('TOKEN_INVALID', { status: intent.status })
  }

  private challengeExpired(challenge: { state: string; expiresAt: string }): boolean {
    return challenge.state === 'expired' || Date.parse(challenge.expiresAt) <= this.config.now().getTime()
  }

  private async paidMpp(order: any, challengeId?: string) {
    const store = await this.use()
    const challenge = challengeId ? await store.getChallenge(challengeId) : await store.latestChallenge(order.id)
    if (challengeId && (!challenge || challenge.orderId !== order.id)) throw new PayvoraError('CHALLENGE_NOT_FOUND')
    const receipt = challenge?.orderId === order.id ? await this.rememberMppReceipt(store, order.id, challenge) : undefined
    return { status: 200 as const, order: this.publicOrder(order), receipt }
  }

  private async rememberMppReceipt(store: PayvoraStore, orderId: string, challenge: { id: string; attemptId?: string; amount: number; currency: string; receipt?: { challengeId: string; paymentIntentId: string; amountMinor: number; currency: string } | null }) {
    if (challenge.receipt) return challenge.receipt
    const attempts = await store.listAttempts(orderId)
    const paid = attempts.find((attempt) => attempt.paymentIntentId && (attempt.id === challenge.attemptId || attempt.channel === 'mpp'))
    if (!paid?.paymentIntentId) return null
    const receipt = { challengeId: challenge.id, paymentIntentId: paid.paymentIntentId, amountMinor: challenge.amount, currency: challenge.currency }
    await store.updateChallenge(challenge.id, { state: 'paid', receipt })
    return receipt
  }

  private async confirmMachineCharge(attempt: { id?: string; paymentIntentId?: string | null }, input: { token: string; amount: number; currency: string; idempotencyKey: string; metadata: Record<string, string> }, orderId?: string) {
    try {
      return await this.requireStripe().confirmSptPayment(input)
    } catch (error) {
      if (isPayvoraError(error) && (error.code === 'TOKEN_INVALID' || error.code === 'TOKEN_EXPIRED' || error.code === 'SPT_AMOUNT_EXCEEDED')) {
        if (orderId) await this.releaseUnusedAttempt(orderId, attempt)
        else await this.failAttemptIfNoCharge(attempt)
      }
      throw error
    }
  }

  private async failAttemptIfNoCharge(attempt: { id?: string; paymentIntentId?: string | null }): Promise<void> {
    if (!attempt.id || attempt.paymentIntentId) return
    await (await this.use()).updateAttempt(attempt.id, { state: 'failed' })
  }

  private async releaseUnusedAttempt(orderId: string, attempt: { id?: string; paymentIntentId?: string | null }): Promise<void> {
    if (!attempt.id || attempt.paymentIntentId) return
    const store = await this.use()
    const open = await store.findOpenChallenge(orderId)
    if (open && !this.challengeExpired(open)) return
    await store.updateAttempt(attempt.id, { state: 'failed' })
  }

  private async resolveMppChallenge(store: PayvoraStore, order: { id: string; totalMinor: number; currency: string; paymentStatus: string }, input: { paymentCredential?: string; challengeId?: string }) {
    if (input.challengeId) {
      const found = await store.getChallenge(input.challengeId)
      if (!found || found.orderId !== order.id) throw new PayvoraError('CHALLENGE_NOT_FOUND')
      if (this.challengeExpired(found)) {
        if (found.state !== 'expired') await store.updateChallenge(found.id, { state: 'expired' })
        if (input.paymentCredential) throw new PayvoraError('TOKEN_EXPIRED')
        return this.mintMppChallenge(store, order)
      }
      return found
    }
    const open = await store.findOpenChallenge(order.id)
    if (open && !this.challengeExpired(open)) return open
    if (open && open.state !== 'expired') await store.updateChallenge(open.id, { state: 'expired' })
    return this.mintMppChallenge(store, order)
  }

  private async mintMppChallenge(store: PayvoraStore, order: { id: string; totalMinor: number; currency: string; paymentStatus: string }) {
    const open = await store.findOpenChallenge(order.id)
    if (open && !this.challengeExpired(open)) return open
    if (open) await store.updateChallenge(open.id, { state: 'expired' })
    const attempt = await this.reserveAttempt(order, 'mpp', `mpp:${order.id}`)
    const id = createId('ch')
    const expiresAt = new Date(this.config.now().getTime() + 10 * 60 * 1000).toISOString()
    const binding = sha256(`${id}:${order.id}:${order.totalMinor}:${order.currency}`)
    await store.insertChallenge({ id, orderId: order.id, attemptId: attempt.id, bindingDigest: binding, amount: order.totalMinor, currency: order.currency, expiresAt, state: 'open' })
    const created = await store.getChallenge(id)
    if (!created) throw new PayvoraError('CHALLENGE_NOT_FOUND')
    return created
  }

  private async fulfill(orderId: string): Promise<void> {
    const store = await this.use()
    const order = await store.getOrder(orderId)
    if (!order) return
    const quote = await store.getQuote(order.quoteId)
    if (quote?.oneTimePriceId) {
      await this.fulfillCatalogOrder(order, quote)
      return
    }
    const service = quote ? await store.getService(quote.serviceId) : null
    const handler = quote ? this.handlers.get(quote.serviceId) : undefined
    if (!quote || !service || !handler) {
      await this.noteOrderFulfillment(orderId, quote?.accountId ?? null, 'failed')
      return
    }
    if (service.fulfillmentMode === 'async') {
      await store.insertJob(orderId)
      await store.updateOrder(orderId, { fulfillmentStatus: 'queued' })
      return
    }
    await store.updateOrder(orderId, { fulfillmentStatus: 'running' })
    try {
      const result = await handler.fulfillment.handler(quote.input, { orderId })
      await this.noteOrderFulfillment(orderId, quote.accountId ?? null, 'fulfilled', { fulfillmentStatus: 'succeeded', orderStatus: 'fulfilled', result })
    } catch {
      await this.noteOrderFulfillment(orderId, quote.accountId ?? null, 'failed')
    }
  }

  fulfillment = createFulfillment(this as unknown as ModuleHost)

  private async authorizedOrder(orderId: string, accessToken: string): Promise<any> {
    const order = await (await this.use()).getOrder(orderId)
    if (!order || !safeEqual(order.accessTokenHash, sha256(accessToken))) throw new PayvoraError('ORDER_NOT_FOUND')
    return order
  }

  private publicOrder(order: any) {
    return {
      orderId: order.id,
      paymentStatus: order.paymentStatus,
      fulfillmentStatus: order.fulfillmentStatus,
      orderStatus: order.orderStatus,
      totalMinor: order.totalMinor,
      currency: order.currency,
      result: order.fulfillmentStatus === 'succeeded' ? order.result : null,
    }
  }

  discovery = createDiscovery(this as unknown as ModuleHost)

  async doctor() {
    return runDoctor(this as unknown as ModuleHost, REQUIRED_SCHEMA_VERSION)
  }

  async reconcile(input: { dryRun: boolean } = { dryRun: true }) {
    return runReconcile(this as unknown as ModuleHost, input)
  }

  private async recoverAttempts(rows: Array<{ id: string; orderId: string; channel: string; paymentIntentId: string | null }>, dryRun: boolean): Promise<{ findings: Array<{ code: string; detail: string }>; recoveredAttempts: string[] }> {
    const findings: Array<{ code: string; detail: string }> = []
    const recoveredAttempts: string[] = []
    if (!this.stripe) return { findings, recoveredAttempts }
    for (const row of rows) {
      if (!row.paymentIntentId) continue
      let intent: { id: string; status: string }
      try {
        intent = await this.stripe.retrievePaymentIntent(row.paymentIntentId)
      } catch {
        findings.push({ code: 'PAYMENT_INTENT_UNKNOWN', detail: `${row.id} ${row.paymentIntentId}` })
        continue
      }
      if (intent.status === 'processing' || intent.status === 'requires_action') {
        findings.push({ code: 'PAYMENT_STILL_PROCESSING', detail: `${row.id} ${intent.status}` })
        continue
      }
      if (dryRun) {
        findings.push({ code: intent.status === 'succeeded' ? 'PAYMENT_RECOVERABLE' : 'PAYMENT_TERMINAL', detail: `${row.id} ${intent.status}` })
        continue
      }
      if (intent.status === 'succeeded') {
        await this.applyOrderPayment(row.orderId, intent.id, row.channel, row.id)
        recoveredAttempts.push(row.id)
        continue
      }
      await (await this.use()).updateAttempt(row.id, { state: intent.status === 'failed' ? 'failed' : 'canceled', paymentIntentId: intent.id })
      recoveredAttempts.push(row.id)
    }
    return { findings, recoveredAttempts }
  }

  private async recoverPurchases(rows: Array<{ id: string; kind: string; channel?: string | null; state: string; paymentIntentId?: string | null; accountId?: string | null; targetId: string; billingInterval?: string | null; currency: string; amountMinor: number; promotionCode?: string | null }>, dryRun: boolean): Promise<{ findings: Array<{ code: string; detail: string }>; recoveredPurchases: string[] }> {
    const findings: Array<{ code: string; detail: string }> = []
    const recoveredPurchases: string[] = []
    if (!this.stripe) return { findings, recoveredPurchases }
    for (const purchase of rows) {
      if (!purchase.paymentIntentId || purchase.channel === 'checkout') continue
      if (purchase.kind !== 'credit_package' && purchase.kind !== 'subscription') continue
      let intent: { id: string; status: string }
      try {
        intent = await this.stripe.retrievePaymentIntent(purchase.paymentIntentId)
      } catch {
        findings.push({ code: 'PAYMENT_INTENT_UNKNOWN', detail: `${purchase.id} ${purchase.paymentIntentId}` })
        continue
      }
      if (intent.status === 'processing' || intent.status === 'requires_action') {
        findings.push({ code: 'PAYMENT_STILL_PROCESSING', detail: `${purchase.id} ${intent.status}` })
        continue
      }
      if (dryRun) {
        findings.push({ code: intent.status === 'succeeded' ? 'PAYMENT_RECOVERABLE' : 'PAYMENT_TERMINAL', detail: `${purchase.id} ${intent.status}` })
        continue
      }
      if (intent.status === 'succeeded') {
        await this.settlePurchaseIntent(purchase, { id: `reconcile:${purchase.id}`, type: 'payment_intent.succeeded', data: { object: { id: intent.id } } })
        recoveredPurchases.push(purchase.id)
        continue
      }
      await (await this.use()).updatePurchase(purchase.id, { state: intent.status === 'failed' ? 'failed' : 'canceled', paymentIntentId: intent.id })
      recoveredPurchases.push(purchase.id)
    }
    return { findings, recoveredPurchases }
  }

  private async onPaymentIntent(event: StripeEvent): Promise<void> {
    const object = event.data.object
    const paymentIntentId = typeof object?.id === 'string' ? object.id : ''
    if (!paymentIntentId) return
    const store = await this.use()
    const attempt = await store.findAttemptByPaymentIntent(paymentIntentId)
    if (!attempt) {
      const purchase = await store.findPurchaseByPaymentIntent(paymentIntentId)
      if (purchase && purchase.channel !== 'checkout') await this.settlePurchaseIntent(purchase, event)
      else await store.audit({ accountId: null, action: 'uncorrelated_payment_intent', payload: { eventId: event.id, paymentIntentId, type: event.type } })
      return
    }
    if (event.type === 'payment_intent.processing') {
      if (attempt.state !== 'paid') await store.updateAttempt(attempt.id, { state: 'processing', paymentIntentId })
      return
    }
    if (event.type === 'payment_intent.succeeded') {
      await this.applyOrderPayment(attempt.orderId, paymentIntentId, attempt.channel, attempt.id)
      return
    }
    if (event.type === 'payment_intent.payment_failed' || event.type === 'payment_intent.canceled') {
      if (attempt.state === 'paid') return
      await store.updateAttempt(attempt.id, { state: event.type === 'payment_intent.canceled' ? 'canceled' : 'failed', paymentIntentId })
    }
  }

  private async onChargeRefunded(event: StripeEvent): Promise<void> {
    await applyChargeRefund(this as unknown as ModuleHost, event.data.object)
  }

  private async onDispute(event: StripeEvent): Promise<void> {
    await applyDispute(this as unknown as ModuleHost, event)
  }

  private async expireStripeSessions(stale: Array<{ id: string; channel?: string; checkout_session_id?: string | null }>, expiredIds: string[]): Promise<void> {
    if (!this.stripe) return
    const expired = new Set(expiredIds)
    for (const row of stale) {
      if (!expired.has(row.id) || row.channel !== 'checkout' || !row.checkout_session_id) continue
      try {
        await this.stripe.expireCheckoutSession(row.checkout_session_id)
      } catch {
        // The Checkout Session may already be complete or expired at Stripe.
      }
    }
  }

  private async billingView(accountId: string) {
    const store = await this.use()
    const account = await store.getAccount(accountId)
    if (!account) return null
    const pending = account.pendingDowngradePlanId ? await store.getPlan(account.pendingDowngradePlanId) : null
    return { ...account, pendingDowngradePlanName: pending?.name ?? null, credits: await this.credits.getBalance(accountId) }
  }

  static async fromEnv(env: NodeJS.ProcessEnv = process.env, deps?: PayvoraDeps): Promise<Payvora> {
    return new Payvora(configFromEnv(env), deps)
  }

  private buildOpenApi() {
    return buildOpenApi()
  }

  redactedConfig(): Record<string, unknown> {
    return redactConfig(this.config)
  }
}


function buildOpenApi() {
  const paths: Record<string, Record<string, unknown>> = {}
  for (const route of HTTP_ROUTES) {
    const method = route.method.toLowerCase()
    const entry = paths[route.path] ?? {}
    entry[method] = {
      summary: route.summary,
      operationId: `${method}${route.path.replace(/[^\w]+/g, '_')}`,
      tags: [route.auth],
      responses: { '200': { description: route.summary } },
    }
    paths[route.path] = entry
  }
  return { openapi: '3.1.0', info: { title: 'Payvora merchant API', version: '0.1.0' }, paths }
}

export const HTTP_ROUTES = [
  { method: 'GET', path: '/health', auth: 'public', summary: 'Readiness' },
  { method: 'GET', path: '/v1/plans', auth: 'public', summary: 'Public plan catalog' },
  { method: 'GET', path: '/v1/catalog/resolve', auth: 'public', summary: 'Resolve the catalog for an account' },
  { method: 'GET', path: '/v1/credit-packages', auth: 'public', summary: 'Public credit packages' },
  { method: 'GET', path: '/v1/one-time-prices', auth: 'public', summary: 'Public one-time prices' },
  { method: 'GET', path: '/v1/accounts/{accountId}', auth: 'owner', summary: 'Account billing state' },
  { method: 'PATCH', path: '/v1/accounts/{accountId}/settings', auth: 'owner', summary: 'Update auto top-up and metered overage' },
  { method: 'PATCH', path: '/v1/accounts/{accountId}/customer', auth: 'owner', summary: 'Update the Stripe customer profile' },
  { method: 'POST', path: '/v1/accounts/{accountId}/transfer-ownership', auth: 'owner', summary: 'Transfer account ownership' },
  { method: 'POST', path: '/v1/checkout/subscription', auth: 'owner', summary: 'Start subscription Checkout' },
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
  { method: 'POST', path: '/v1/quotes', auth: 'public', summary: 'Create a quote' },
  { method: 'POST', path: '/v1/orders', auth: 'public', summary: 'Create a guest order' },
  { method: 'GET', path: '/v1/orders/{orderId}', auth: 'order', summary: 'Order status' },
  { method: 'GET', path: '/v1/orders/{orderId}/result', auth: 'order', summary: 'Authorized result' },
  { method: 'POST', path: '/v1/orders/{orderId}/pay/checkout', auth: 'order', summary: 'Pay an order with Checkout' },
  { method: 'POST', path: '/v1/orders/{orderId}/pay/spt', auth: 'order', summary: 'Pay an order with a Shared Payment Token' },
  { method: 'POST', path: '/v1/orders/{orderId}/pay/mpp', auth: 'order', summary: 'Machine Payments Protocol charge' },
  { method: 'POST', path: '/v1/orders/{orderId}/refund-request', auth: 'order', summary: 'Request a refund' },
  { method: 'POST', path: '/v1/orders/{orderId}/cancel', auth: 'order', summary: 'Cancel an unpaid order' },
  { method: 'GET', path: '/v1/orders/{orderId}/receipt', auth: 'order', summary: 'Order receipt' },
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
  { method: 'GET', path: '/v1/accounts/{accountId}/invoices', auth: 'owner', summary: 'List Stripe invoices' },
  { method: 'GET', path: '/v1/accounts/{accountId}/invoices/{invoiceId}', auth: 'owner', summary: 'Read a Stripe invoice' },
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

export function defineService(definition: ServiceDefinition): ServiceDefinition {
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

