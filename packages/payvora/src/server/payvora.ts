import { configFromEnv, redactConfig, resolveConfig, type PayvoraConfigInput, type ResolvedConfig, type PaymentChannel } from '../config.js'
import { isPayvoraError, PayvoraError } from '../errors.js'
import { canonicalJson, createId, createSecret, nowIso, sha256, safeEqual } from '../ids.js'
import { openDriver } from '../storage/driver.js'
import { PayvoraStore, type AccountRow, type LedgerRow, type PlanRow } from '../storage/store.js'
import { FakeStripe } from '../stripe/fake.js'
import { RealStripe } from '../stripe/real.js'
import type { StripeEvent, StripePort } from '../stripe/types.js'
import { parseStripeEvent, verifyStripeSignature } from '../stripe/webhook.js'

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
}

export const REQUIRED_SCHEMA_VERSION = 5

const locks = new Map<string, Promise<unknown>>()

async function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const previous = locks.get(key) ?? Promise.resolve()
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const tail = previous.then(() => gate)
  locks.set(key, tail)
  await previous
  try {
    return await fn()
  } finally {
    release()
  }
}

function positive(amount: number, code: 'INVALID_AMOUNT' = 'INVALID_AMOUNT'): void {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new PayvoraError(code, { amount })
}

function nonNegative(amount: number): void {
  if (!Number.isSafeInteger(amount) || amount < 0) throw new PayvoraError('INVALID_AMOUNT', { amount })
}

export class Payvora {
  readonly config: ResolvedConfig
  readonly stripe: StripePort | null
  private storeInstance: PayvoraStore | null = null
  private readonly handlers = new Map<string, ServiceDefinition>()
  private readonly ready: Promise<void>

  constructor(input: PayvoraConfigInput, deps: PayvoraDeps = {}) {
    this.config = resolveConfig(input)
    this.stripe = deps.stripe ?? this.createStripe()
    this.ready = this.open()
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
    return new RealStripe({ secretKey: this.config.stripe.secretKey, fetchImpl: this.config.stripe.fetchImpl })
  }

  private async open(): Promise<void> {
    const driver = await openDriver(this.config.databaseUrl)
    this.storeInstance = new PayvoraStore(driver, this.config.now)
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

  catalog = {
    upsertPlan: async (input: {
      slug: string
      name: string
      creditsPerPeriod: number
      fullMonthlyListAmountCents: number
      discountedMonthlyAmountCents: number
      annualDisplayMonthlyAmountCents: number
      currency?: string
      displayOrder?: number
      isActive?: boolean
      topUpPackCredits?: number
      topUpPackAmountCents?: number | null
    }): Promise<PlanRow> => {
      const store = await this.use()
      nonNegative(input.creditsPerPeriod)
      nonNegative(input.fullMonthlyListAmountCents)
      nonNegative(input.discountedMonthlyAmountCents)
      nonNegative(input.annualDisplayMonthlyAmountCents)
      if (!input.slug || !input.name) throw new PayvoraError('INVALID_INPUT', { field: 'slug' })
      return store.upsertPlan({
        slug: input.slug,
        name: input.name,
        creditsPerPeriod: input.creditsPerPeriod,
        fullMonthlyListAmountCents: input.fullMonthlyListAmountCents,
        discountedMonthlyAmountCents: input.discountedMonthlyAmountCents,
        annualDisplayMonthlyAmountCents: input.annualDisplayMonthlyAmountCents,
        currency: (input.currency ?? this.config.currency).toLowerCase(),
        displayOrder: input.displayOrder ?? 0,
        isActive: input.isActive ?? true,
        topUpPackCredits: input.topUpPackCredits ?? 1000,
        topUpPackAmountCents: input.topUpPackAmountCents ?? null,
      })
    },
    listPlans: async () => (await this.use()).listPlans(),
    getPlan: async (idOrSlug: string) => {
      const store = await this.use()
      return (await store.getPlan(idOrSlug)) ?? (await store.getPlanBySlug(idOrSlug))
    },
    listPublicPlans: async () => {
      const store = await this.use()
      const plans = await store.listPlans()
      const visible = []
      for (const plan of plans) {
        if (!plan.isActive) continue
        const prices = await store.listPrices(plan.id)
        const synced = prices.filter((price) => price.stripePriceId)
        const month = synced.find((price) => price.interval === 'month' && price.currency === plan.currency) ?? synced.find((price) => price.interval === 'month')
        const year = synced.find((price) => price.interval === 'year' && price.currency === plan.currency) ?? synced.find((price) => price.interval === 'year')
        if (!month || !year) continue
        visible.push({
          ...publicPlan(plan),
          currencies: [...new Set(synced.map((price) => price.currency))],
          prices: synced.map((price) => ({ currency: price.currency, interval: price.interval, promotionalAmountCents: price.promotionalAmountCents, listAmountCents: price.listAmountCents })),
        })
      }
      return visible
    },
    syncPlan: async (planId: string) => {
      const store = await this.use()
      const stripe = this.requireStripe()
      const plan = await store.getPlan(planId)
      if (!plan) throw new PayvoraError('PLAN_NOT_FOUND')
      const product = await stripe.ensureProduct({ name: plan.name, existingId: plan.stripeProductId, metadata: { plan_id: plan.id, slug: plan.slug } })
      await store.markPlanStripe(plan.id, { stripeProductId: product.id })
      const prices = await store.listPrices(plan.id)
      for (const price of prices) {
        if (price.stripePriceId && price.syncedAmountCents === price.promotionalAmountCents) continue
        if (price.stripePriceId) await stripe.deactivatePrice(price.stripePriceId)
        const interval = price.interval === 'year' ? 'year' : 'month'
        const created = await stripe.ensureRecurringPrice({
          productId: product.id,
          unitAmount: price.promotionalAmountCents,
          currency: price.currency,
          interval,
          lookupKey: `${plan.id}:${price.currency}:${interval}:${price.promotionalAmountCents}`,
        })
        await store.markPriceSynced(price.id, created.id, price.promotionalAmountCents)
      }
      const topUps = await store.listPlanTopUps(plan.id)
      for (const topUp of topUps) {
        if (!topUp.active) continue
        if (topUp.stripePriceId && topUp.syncedAmountCents === topUp.amountCents) {
          if (topUp.currency === plan.currency) await store.markPlanStripe(plan.id, { stripeTopUpPriceId: topUp.stripePriceId, topUpSyncedAmountCents: topUp.amountCents })
          continue
        }
        if (topUp.stripePriceId) await stripe.deactivatePrice(topUp.stripePriceId)
        const created = await stripe.ensureOneTimePrice({
          productId: product.id,
          unitAmount: topUp.amountCents,
          currency: topUp.currency,
          lookupKey: `${plan.id}:topup:${topUp.currency}:${topUp.amountCents}`,
          nickname: `${topUp.creditsGranted.toLocaleString('en-US')} credits top-up pack`,
        })
        await store.markPlanTopUpSynced(topUp.id, created.id, topUp.amountCents)
        if (topUp.currency === plan.currency) await store.markPlanStripe(plan.id, { stripeTopUpPriceId: created.id, topUpSyncedAmountCents: topUp.amountCents })
      }
      await store.audit({ accountId: null, action: 'plan_synced', payload: { planId: plan.id } })
      return store.getPlan(plan.id)
    },
    upsertCreditPackage: async (input: { slug: string; name: string; creditsAmount: number; amountCents: number; currency?: string; displayOrder?: number; isActive?: boolean }) => {
      const store = await this.use()
      positive(input.creditsAmount)
      positive(input.amountCents)
      return store.upsertPackage({
        slug: input.slug,
        name: input.name,
        creditsAmount: input.creditsAmount,
        amountCents: input.amountCents,
        currency: (input.currency ?? this.config.currency).toLowerCase(),
        displayOrder: input.displayOrder ?? 0,
        isActive: input.isActive ?? true,
      })
    },
    listCreditPackages: async (publicOnly = false) => {
      const store = await this.use()
      const packages = await store.listPackages(publicOnly)
      const visible = publicOnly ? packages.filter((item) => item.stripePriceId) : packages
      const listed = []
      for (const item of visible) {
        const prices = await store.listPackagePrices(item.id)
        listed.push({
          ...item,
          prices: prices.filter((price) => price.active && (!publicOnly || price.stripePriceId)).map((price) => ({ currency: price.currency, amountCents: price.amountCents, stripePriceId: publicOnly ? undefined : price.stripePriceId })),
        })
      }
      return listed
    },
    syncCreditPackage: async (packageId: string) => {
      const store = await this.use()
      const stripe = this.requireStripe()
      const pack = await store.getPackage(packageId)
      if (!pack) throw new PayvoraError('PACKAGE_NOT_FOUND')
      const product = await stripe.ensureProduct({ name: pack.name, existingId: pack.stripeProductId })
      if (pack.stripeProductId !== product.id && pack.stripePriceId) await store.markPackageStripe(pack.id, product.id, pack.stripePriceId, pack.syncedAmountCents ?? pack.amountCents)
      for (const price of await store.listPackagePrices(pack.id)) {
        if (!price.active) continue
        if (price.stripePriceId && price.syncedAmountCents === price.amountCents) {
          if (price.currency === pack.currency) await store.markPackageStripe(pack.id, product.id, price.stripePriceId, price.amountCents)
          continue
        }
        if (price.stripePriceId) await stripe.deactivatePrice(price.stripePriceId)
        const created = await stripe.ensureOneTimePrice({ productId: product.id, unitAmount: price.amountCents, currency: price.currency, lookupKey: `pack:${pack.id}:${price.currency}:${price.amountCents}` })
        await store.markPackagePriceSynced(price.id, created.id, price.amountCents)
        if (price.currency === pack.currency) await store.markPackageStripe(pack.id, product.id, created.id, price.amountCents)
      }
      return store.getPackage(pack.id)
    },
    upsertOneTimePrice: async (input: { slug: string; name: string; amountCents: number; currency?: string; creditsGranted?: number; isActive?: boolean }) => {
      const store = await this.use()
      positive(input.amountCents)
      nonNegative(input.creditsGranted ?? 0)
      return store.upsertOneTime({
        slug: input.slug,
        name: input.name,
        amountCents: input.amountCents,
        currency: (input.currency ?? this.config.currency).toLowerCase(),
        creditsGranted: input.creditsGranted ?? 0,
        isActive: input.isActive ?? true,
      })
    },
    listOneTimePrices: async (publicOnly = false) => {
      const store = await this.use()
      const offers = await store.listOneTime(publicOnly)
      const listed = []
      for (const offer of offers) {
        const prices = await store.listOneTimeAmounts(offer.id)
        listed.push({
          ...offer,
          prices: prices.filter((price) => price.active && (!publicOnly || price.stripePriceId)).map((price) => ({ currency: price.currency, amountCents: price.amountCents, creditsGranted: price.creditsGranted })),
        })
      }
      return listed
    },
    syncOneTimePrice: async (priceId: string) => {
      const store = await this.use()
      const stripe = this.requireStripe()
      const offer = (await store.getOneTime(priceId)) ?? (await store.getOneTimeBySlug(priceId))
      if (!offer) throw new PayvoraError('PRICE_NOT_FOUND')
      const product = await stripe.ensureProduct({ name: offer.name, existingId: offer.stripeProductId })
      for (const price of await store.listOneTimeAmounts(offer.id)) {
        if (!price.active) continue
        if (price.stripePriceId && price.syncedAmountCents === price.amountCents) {
          if (price.currency === offer.currency) await store.markOneTimeStripe(offer.id, product.id, price.stripePriceId, price.amountCents)
          continue
        }
        if (price.stripePriceId) await stripe.deactivatePrice(price.stripePriceId)
        const created = await stripe.ensureOneTimePrice({ productId: product.id, unitAmount: price.amountCents, currency: price.currency, lookupKey: `once:${offer.id}:${price.currency}:${price.amountCents}` })
        await store.markOneTimeAmountSynced(price.id, created.id, price.amountCents)
        if (price.currency === offer.currency) await store.markOneTimeStripe(offer.id, product.id, created.id, price.amountCents)
      }
      return store.getOneTime(offer.id)
    },
    upsertPlanPrice: async (input: { planId: string; currency: string; interval: 'month' | 'year'; promotionalAmountCents: number; listAmountCents: number }) => {
      const store = await this.use()
      const plan = (await store.getPlan(input.planId)) ?? (await store.getPlanBySlug(input.planId))
      if (!plan) throw new PayvoraError('PLAN_NOT_FOUND')
      nonNegative(input.promotionalAmountCents)
      nonNegative(input.listAmountCents)
      await store.upsertPriceRow(plan.id, input.currency.toLowerCase(), input.interval, input.promotionalAmountCents, input.listAmountCents)
      return (await store.listPrices(plan.id)).find((price) => price.currency === input.currency.toLowerCase() && price.interval === input.interval)
    },
    listPlanPrices: async (planId: string) => {
      const store = await this.use()
      const plan = (await store.getPlan(planId)) ?? (await store.getPlanBySlug(planId))
      if (!plan) throw new PayvoraError('PLAN_NOT_FOUND')
      return store.listPrices(plan.id)
    },
    upsertPlanTopUp: async (input: { planId: string; currency: string; amountCents: number; credits?: number }) => {
      const store = await this.use()
      const plan = (await store.getPlan(input.planId)) ?? (await store.getPlanBySlug(input.planId))
      if (!plan) throw new PayvoraError('PLAN_NOT_FOUND')
      positive(input.amountCents)
      return store.upsertPlanTopUp(plan.id, input.currency.toLowerCase(), input.amountCents, input.credits ?? plan.topUpPackCredits)
    },
    upsertCreditPackagePrice: async (input: { packageId: string; currency: string; amountCents: number }) => {
      const store = await this.use()
      const pack = (await store.getPackage(input.packageId)) ?? (await store.getPackageBySlug(input.packageId))
      if (!pack) throw new PayvoraError('PACKAGE_NOT_FOUND')
      positive(input.amountCents)
      const row = await store.upsertPackagePrice(pack.id, input.currency.toLowerCase(), input.amountCents)
      if (row.currency === pack.currency) {
        await store.upsertPackage({ ...pack, amountCents: input.amountCents, currency: pack.currency })
      }
      return row
    },
    listCreditPackagePrices: async (packageId: string) => {
      const store = await this.use()
      const pack = (await store.getPackage(packageId)) ?? (await store.getPackageBySlug(packageId))
      if (!pack) throw new PayvoraError('PACKAGE_NOT_FOUND')
      return store.listPackagePrices(pack.id)
    },
    upsertOneTimeCurrency: async (input: { offerId: string; currency: string; amountCents: number; creditsGranted?: number }) => {
      const store = await this.use()
      const offer = (await store.getOneTime(input.offerId)) ?? (await store.getOneTimeBySlug(input.offerId))
      if (!offer) throw new PayvoraError('PRICE_NOT_FOUND')
      positive(input.amountCents)
      nonNegative(input.creditsGranted ?? offer.creditsGranted)
      return store.upsertOneTimeAmount(offer.id, input.currency.toLowerCase(), input.amountCents, input.creditsGranted ?? offer.creditsGranted)
    },
    syncAll: async () => {
      const store = await this.use()
      const plans = []
      for (const plan of await store.listPlans()) {
        if (plan.isActive) plans.push((await this.catalog.syncPlan(plan.id))?.id)
      }
      const packages = []
      for (const pack of await store.listPackages()) {
        if (pack.isActive) packages.push((await this.catalog.syncCreditPackage(pack.id))?.id)
      }
      const oneTime = []
      for (const offer of await store.listOneTime(false)) {
        if (offer.isActive) oneTime.push((await this.catalog.syncOneTimePrice(offer.id))?.id)
      }
      return { plans, packages, oneTime }
    },
    deactivatePlan: async (planId: string) => this.deactivateCatalog('plan', planId),
    deactivateCreditPackage: async (packageId: string) => this.deactivateCatalog('package', packageId),
    deactivateOneTime: async (offerId: string) => this.deactivateCatalog('one_time', offerId),
  }

  accounts = {
    ensure: async (accountId: string, userId?: string) => (await this.use()).ensureAccount(accountId, userId),
    get: async (accountId: string) => this.billingView(accountId),
    updateSettings: async (input: { accountId: string; autoPurchaseExtraCredits: boolean }) => {
      const store = await this.use()
      const account = await store.getAccount(input.accountId)
      if (!account) throw new PayvoraError('ACCOUNT_NOT_FOUND')
      if (input.autoPurchaseExtraCredits && account.cancelAtPeriodEnd) throw new PayvoraError('AUTO_TOP_UP_NOT_ALLOWED')
      await store.updateAccount(account.accountId, { autoPurchaseExtraCredits: input.autoPurchaseExtraCredits })
      return store.getAccount(account.accountId)
    },
  }

  credits = {
    grant: async (input: { accountId: string; amount: number; reason: string; idempotencyKey: string; kind?: string; metadata?: Record<string, unknown> }) => this.mutateCredits({ ...input, direction: 'credit', kind: input.kind ?? 'grant' }),
    tryDebit: async (input: { accountId: string; amount: number; reason: string; idempotencyKey: string }) => this.mutateCredits({ ...input, direction: 'debit', kind: 'debit' }),
    refund: async (input: { accountId: string; amount: number; reason: string; idempotencyKey: string }) => this.mutateCredits({ ...input, direction: 'credit', kind: 'refund' }),
    tryDebitWithAutoTopUp: async (input: { accountId: string; amount: number; reason: string; idempotencyKey: string }) => {
      const store = await this.use()
      return withLock(`credits:${input.accountId}`, async () => {
        const existing = await store.getLedger(input.idempotencyKey)
        if (existing) return ledgerResult(existing, true)
        const account = await store.getAccount(input.accountId)
        if (!account) throw new PayvoraError('ACCOUNT_NOT_FOUND')
        if (account.creditsBalance >= input.amount) return this.mutateCredits({ ...input, direction: 'debit', kind: 'debit' })
        if (!account.autoPurchaseExtraCredits) throw new PayvoraError('INSUFFICIENT_CREDITS_RECOVERABLE', { reasonCode: 'TOP_UP_DISABLED' })
        if (account.cancelAtPeriodEnd) throw new PayvoraError('INSUFFICIENT_CREDITS_RECOVERABLE', { reasonCode: 'AUTO_TOP_UP_NOT_ALLOWED' })
        if (!account.planId) throw new PayvoraError('INSUFFICIENT_CREDITS_RECOVERABLE', { reasonCode: 'TOP_UP_NOT_CONFIGURED' })
        const plan = await store.getPlan(account.planId)
        if (!plan?.stripeTopUpPriceId || !plan.topUpPackAmountCents || !account.stripeCustomerId) {
          throw new PayvoraError('INSUFFICIENT_CREDITS_RECOVERABLE', { reasonCode: 'TOP_UP_NOT_CONFIGURED' })
        }
        const shortfall = input.amount - account.creditsBalance
        const packs = Math.ceil(shortfall / plan.topUpPackCredits)
        const stripe = this.requireStripe()
        const paid = await stripe.payOffSession({
          customerId: account.stripeCustomerId,
          priceId: plan.stripeTopUpPriceId,
          quantity: packs,
          metadata: { accountId: account.accountId, kind: 'auto_top_up' },
          idempotencyKey: `topup:${input.idempotencyKey}`,
        })
        if (paid.status !== 'paid') throw new PayvoraError('INSUFFICIENT_CREDITS_RECOVERABLE', { reasonCode: 'TOP_UP_FAILED' })
        await this.mutateCredits({
          accountId: account.accountId,
          amount: packs * plan.topUpPackCredits,
          reason: 'auto_top_up',
          idempotencyKey: `topup-grant:${input.idempotencyKey}`,
          direction: 'credit',
          kind: 'topup',
          metadata: { invoiceId: paid.invoiceId, packs },
        })
        await store.insertPayment({ accountId: account.accountId, type: 'auto_top_up', amountCents: paid.amountCents, currency: plan.currency, providerObjectId: paid.invoiceId, planId: plan.id, channel: 'auto_top_up', metadata: { packs } })
        await store.audit({ accountId: account.accountId, action: 'auto_top_up_granted', payload: { packs, invoiceId: paid.invoiceId } })
        return this.mutateCredits({ ...input, direction: 'debit', kind: 'debit' })
      })
    },
  }

  private async mutateCredits(input: { accountId: string; amount: number; reason: string; idempotencyKey: string; direction: 'credit' | 'debit'; kind: string; metadata?: Record<string, unknown> }): Promise<{ balanceAfter: number; amount: number; idempotencyKey: string; replayed: boolean; kind: string }> {
    const store = await this.use()
    positive(input.amount)
    return store.transaction(async () => {
      const existing = await store.getLedger(input.idempotencyKey)
      if (existing) return ledgerResult(existing, true)
      const ensured = input.direction === 'credit' ? await store.ensureAccount(input.accountId) : await store.getAccount(input.accountId)
      if (!ensured) throw new PayvoraError('ACCOUNT_NOT_FOUND')
      await store.lockAccount(ensured.accountId)
      const account = (await store.getAccount(ensured.accountId)) ?? ensured
      if (input.direction === 'debit' && account.creditsBalance < input.amount) throw new PayvoraError('INSUFFICIENT_CREDITS', { balance: account.creditsBalance, amount: input.amount })
      const balanceAfter = input.direction === 'debit' ? account.creditsBalance - input.amount : account.creditsBalance + input.amount
      await store.updateAccount(account.accountId, { creditsBalance: balanceAfter })
      const row = await store.insertLedger({ accountId: account.accountId, kind: input.kind, amount: input.amount, balanceAfter, idempotencyKey: input.idempotencyKey, reason: input.reason, metadata: input.metadata })
      return ledgerResult(row, false)
    })
  }

  checkout = {
    createSubscription: async (input: { accountId: string; planId: string; billingInterval: 'month' | 'year'; successUrl: string; cancelUrl: string; userId?: string; promotionCode?: string; idempotencyKey?: string; currency?: string }) => {
      const store = await this.use()
      if (!this.channelEnabled('checkout')) throw new PayvoraError('CHANNEL_UNAVAILABLE', { channel: 'checkout' })
      const plan = (await store.getPlan(input.planId)) ?? (await store.getPlanBySlug(input.planId))
      if (!plan || !plan.isActive) throw new PayvoraError('PLAN_NOT_FOUND')
      const price = await this.requireSyncedPlanPrice(plan, input.billingInterval, input.currency)
      const discount = input.promotionCode ? await this.discounts.validate({ code: input.promotionCode, context: 'subscription', planId: plan.id, userId: input.userId }) : null
      const account = await store.ensureAccount(input.accountId, input.userId)
      const customerId = await this.ensureCustomer(account)
      const stripe = this.requireStripe()
      const idempotencyKey = input.idempotencyKey ?? createId('idem')
      const metadata = { kind: 'subscription', accountId: input.accountId, planId: plan.id, billingInterval: input.billingInterval, userId: input.userId ?? '', discountCodeId: discount?.id ?? '', promotionCode: input.promotionCode ?? '' }
      const session = await stripe.createCheckoutSession({
        mode: 'subscription',
        customerId,
        priceId: price.stripePriceId,
        successUrl: input.successUrl,
        cancelUrl: input.cancelUrl,
        metadata,
        subscriptionMetadata: { accountId: input.accountId, planId: plan.id, billingInterval: input.billingInterval },
        promotionCodeId: discount?.stripePromotionCodeId ?? undefined,
        idempotencyKey,
      })
      return { id: session.id, url: session.url }
    },
    createCreditPackage: async (input: { accountId: string; packageId: string; successUrl: string; cancelUrl: string; promotionCode?: string; idempotencyKey?: string; currency?: string }) => {
      const store = await this.use()
      const account = await this.requirePackEligible(input.accountId)
      const pack = (await store.getPackage(input.packageId)) ?? (await store.getPackageBySlug(input.packageId))
      if (!pack?.isActive) throw new PayvoraError('PACKAGE_NOT_FOUND')
      const price = await this.requireSyncedPackagePrice(pack, input.currency)
      const discount = input.promotionCode ? await this.discounts.validate({ code: input.promotionCode, context: 'credit_package', userId: account.userId ?? undefined }) : null
      const customerId = await this.ensureCustomer(account)
      const session = await this.requireStripe().createCheckoutSession({
        mode: 'payment',
        customerId,
        priceId: price.stripePriceId,
        successUrl: input.successUrl,
        cancelUrl: input.cancelUrl,
        metadata: { kind: 'credit_package', accountId: account.accountId, packageId: pack.id, userId: account.userId ?? '', discountCodeId: discount?.id ?? '', promotionCode: input.promotionCode ?? '' },
        promotionCodeId: discount?.stripePromotionCodeId ?? undefined,
        idempotencyKey: input.idempotencyKey ?? createId('idem'),
      })
      return { id: session.id, url: session.url }
    },
    createOneTime: async (input: { accountId: string; priceId: string; successUrl: string; cancelUrl: string; idempotencyKey?: string; currency?: string }) => {
      const store = await this.use()
      const offer = (await store.getOneTime(input.priceId)) ?? (await store.getOneTimeBySlug(input.priceId))
      if (!offer?.isActive) throw new PayvoraError('PRICE_NOT_FOUND')
      const priced = await this.requireSyncedOneTimePrice(offer, input.currency)
      const account = await store.ensureAccount(input.accountId)
      const customerId = await this.ensureCustomer(account)
      const session = await this.requireStripe().createCheckoutSession({
        mode: 'payment',
        customerId,
        priceId: priced.stripePriceId,
        successUrl: input.successUrl,
        cancelUrl: input.cancelUrl,
        metadata: { kind: 'one_time', accountId: account.accountId, oneTimePriceId: offer.id },
        idempotencyKey: input.idempotencyKey ?? createId('idem'),
      })
      return { id: session.id, url: session.url }
    },
  }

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
      await store.updateOrder(order.id, { fulfillmentStatus: 'failed', orderStatus: 'failed' })
      return
    }
    const priced = (await store.listOneTimeAmounts(offer.id)).find((price) => price.currency === quote.currency)
    const credits = priced?.creditsGranted ?? offer.creditsGranted
    if (quote.accountId && credits > 0) {
      await this.credits.grant({ accountId: quote.accountId, amount: credits, reason: 'one_time_catalog', idempotencyKey: `catalog-grant:${order.id}`, kind: 'grant', metadata: { oneTimePriceId: offer.id } })
    }
    await store.updateOrder(order.id, { fulfillmentStatus: 'succeeded', orderStatus: 'fulfilled', result: { oneTimePriceId: offer.id, slug: offer.slug, name: offer.name } })
  }

  private async payPurchase(input: { accountId?: string; kind: 'credit_package' | 'subscription'; targetId: string; billingInterval?: 'month' | 'year'; channel: 'checkout' | 'spt' | 'mpp'; currency?: string; successUrl?: string; cancelUrl?: string; promotionCode?: string; idempotencyKey: string; sharedPaymentToken?: string; paymentCredential?: string; challengeId?: string; userId?: string }): Promise<any> {
    if (!input.accountId) throw new PayvoraError('ACCOUNT_REQUIRED')
    if (input.kind !== 'credit_package' && input.kind !== 'subscription') throw new PayvoraError('PURCHASE_KIND_INVALID')
    if (!this.channelEnabled(input.channel)) throw new PayvoraError('CHANNEL_UNAVAILABLE', { channel: input.channel })
    const accountId = input.accountId
    return withLock(`purchase:${accountId}`, async () => {
      const store = await this.use()
      const existing = await store.findPurchaseByIdempotency(accountId, input.idempotencyKey)
      const open = await store.findOpenPurchase(accountId)
      if (existing && ['attempting', 'processing', 'paid'].includes(existing.state)) {
        if (existing.channel !== input.channel) throw new PayvoraError('CHANNEL_CONFLICT', { channel: existing.channel, kind: existing.kind })
      } else if (open) {
        throw new PayvoraError('CHANNEL_CONFLICT', { channel: open.channel, kind: open.kind })
      }
      const priced = await this.priceAccountPurchase(input)
      if (!existing || !['attempting', 'processing', 'paid'].includes(existing.state)) {
        if (input.kind === 'credit_package') await this.requirePackEligible(accountId)
        if (input.kind === 'subscription') {
          const account = await store.ensureAccount(accountId, input.userId)
          if (account.stripeSubscriptionId && account.status === 'active') throw new PayvoraError('INVALID_SUBSCRIPTION_CHANGE', {}, 'Subscription already active. Renewals are invoiced by Stripe.')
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

  private async priceAccountPurchase(input: { kind: 'credit_package' | 'subscription'; targetId: string; billingInterval?: 'month' | 'year'; currency?: string; promotionCode?: string; userId?: string }) {
    const store = await this.use()
    if (input.kind === 'subscription') {
      const plan = (await store.getPlan(input.targetId)) ?? (await store.getPlanBySlug(input.targetId))
      if (!plan?.isActive) throw new PayvoraError('PLAN_NOT_FOUND')
      const interval = input.billingInterval === 'year' ? 'year' : 'month'
      const price = await this.requireSyncedPlanPrice(plan, interval, input.currency)
      const discount = input.promotionCode ? await this.discounts.validate({ code: input.promotionCode, context: 'subscription', planId: plan.id, userId: input.userId }) : null
      const amount = price.promotionalAmountCents - discountMinor(price.promotionalAmountCents, discount)
      return { targetId: plan.id, stripePriceId: price.stripePriceId!, currency: price.currency, subtotal: price.promotionalAmountCents, amount, discount, discountId: discount?.id ?? '', interval, plan }
    }
    const pack = (await store.getPackage(input.targetId)) ?? (await store.getPackageBySlug(input.targetId))
    if (!pack?.isActive) throw new PayvoraError('PACKAGE_NOT_FOUND')
    const price = await this.requireSyncedPackagePrice(pack, input.currency)
    const discount = input.promotionCode ? await this.discounts.validate({ code: input.promotionCode, context: 'credit_package', userId: input.userId }) : null
    const amount = price.amountCents - discountMinor(price.amountCents, discount)
    return { targetId: pack.id, stripePriceId: price.stripePriceId!, currency: price.currency, subtotal: price.amountCents, amount, discount, discountId: discount?.id ?? '', interval: null as string | null, pack }
  }

  private async checkoutPurchase(purchase: any, priced: any, input: { accountId?: string; successUrl?: string; cancelUrl?: string; idempotencyKey: string; userId?: string; kind: string; billingInterval?: string }) {
    if (!input.successUrl || !input.cancelUrl) throw new PayvoraError('INVALID_INPUT', { field: 'successUrl' })
    if (purchase.checkoutUrl) return { purchaseId: purchase.id, sessionId: purchase.checkoutSessionId, url: purchase.checkoutUrl }
    const account = await (await this.use()).ensureAccount(input.accountId!, input.userId)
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
      const subscription = await this.requireStripe().createSubscriptionFromCharge({ customerId, priceId: priced.stripePriceId, metadata: { accountId: account.accountId, planId: purchase.targetId, billingInterval: session.metadata.billingInterval } })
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
    const priced = await this.priceAccountPurchase({ kind: purchase.kind, targetId: purchase.targetId, billingInterval: purchase.billingInterval, currency: purchase.currency, promotionCode: purchase.promotionCode ?? undefined })
    await this.settleAccountPurchase(purchase, priced, { accountId: purchase.accountId, billingInterval: purchase.billingInterval }, { id: event.data.object.id, amount: purchase.amountMinor, currency: purchase.currency }, purchase.channel)
    await store.updatePurchase(purchase.id, { state: 'paid', paymentIntentId: event.data.object.id })
  }

  private async refundOrder(input: { orderId: string; reason?: string; amountMinor?: number; actor?: string }) {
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
    await store.updateOrder(order.id, { paymentStatus, refundedMinor, orderStatus: paymentStatus === 'refunded' ? 'closed' : order.orderStatus })
    const quote = await store.getQuote(order.quoteId)
    await store.insertPayment({ accountId: quote?.accountId ?? null, orderId: order.id, type: 'refund', amountCents: -refund.amount, currency: order.currency, providerObjectId: refund.id, oneTimePriceId: quote?.oneTimePriceId ?? null, channel: paid.channel, metadata: { reason: input.reason ?? null, actor: input.actor ?? 'buyer' } })
    if (input.actor === 'admin') await store.audit({ accountId: quote?.accountId ?? null, actorType: 'admin', action: 'admin_refund', payload: { orderId: order.id, amount: refund.amount } })
    return { refundId: refund.id, status: refund.status, amount: refund.amount, refundedMinor, paymentStatus }
  }

  private async refundPurchase(input: { purchaseId: string; amountMinor?: number; reason?: string }) {
    const store = await this.use()
    const purchase = await store.getPurchase(input.purchaseId)
    if (!purchase) throw new PayvoraError('PURCHASE_NOT_FOUND')
    if (purchase.state !== 'paid' && purchase.state !== 'partially_refunded') throw new PayvoraError('INVALID_INPUT', {}, 'Purchase is not paid')
    if (!purchase.paymentIntentId) throw new PayvoraError('INVALID_INPUT', {}, 'No payment intent to refund')
    const remaining = purchase.amountMinor - purchase.refundedMinor
    const requested = input.amountMinor ?? remaining
    if (requested <= 0 || requested > remaining) throw new PayvoraError('REFUND_EXCEEDS_PAYMENT', { remaining, requested })
    const refund = await this.requireStripe().refundPayment({ paymentIntentId: purchase.paymentIntentId, amount: requested, reason: input.reason, idempotencyKey: `refund:${purchase.id}:${purchase.refundedMinor}:${requested}` })
    const refundedMinor = purchase.refundedMinor + refund.amount
    const state = refundedMinor >= purchase.amountMinor ? 'refunded' : 'partially_refunded'
    await store.updatePurchase(purchase.id, { state, refundedMinor })
    await store.insertPayment({ accountId: purchase.accountId, type: 'refund', amountCents: -refund.amount, currency: purchase.currency, providerObjectId: refund.id, planId: purchase.kind === 'subscription' ? purchase.targetId : null, packageId: purchase.kind === 'credit_package' ? purchase.targetId : null, oneTimePriceId: purchase.kind === 'one_time_catalog' ? purchase.targetId : null, channel: purchase.channel, metadata: { purchaseId: purchase.id, reason: input.reason ?? null, actor: 'admin' } })
    await store.audit({ accountId: purchase.accountId, actorType: 'admin', action: 'admin_refund', payload: { purchaseId: purchase.id, amount: refund.amount } })
    return { refundId: refund.id, status: refund.status, amount: refund.amount, refundedMinor, state }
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
    const customer = await this.requireStripe().createCustomer({ accountId: account.accountId })
    await (await this.use()).updateAccount(account.accountId, { stripeCustomerId: customer.id })
    return customer.id
  }

  webhooks = {
    handleRaw: async (rawBody: string, signature: string) => {
      if (!this.config.stripe.webhookSecret) throw new PayvoraError('WEBHOOK_SECRET_MISSING')
      verifyStripeSignature(this.config.stripe.webhookSecret, rawBody, signature, 300, this.config.now().getTime())
      return this.webhooks.handleEvent(parseStripeEvent(rawBody))
    },
    handleEvent: async (event: StripeEvent) => {
      const store = await this.use()
      const fresh = await store.beginWebhook(event.id, event.type, event)
      if (!fresh) return { duplicate: true }
      await store.audit({ accountId: event.data.object?.metadata?.accountId ?? null, action: 'webhook_received', payload: { eventId: event.id, type: event.type } })
      if (event.type === 'checkout.session.completed') await this.onCheckoutCompleted(event.data.object)
      if (event.type === 'invoice.paid') await this.onInvoicePaid(event.data.object)
      if (event.type === 'invoice.payment_failed') {
        await store.audit({ accountId: event.data.object?.metadata?.accountId ?? null, action: 'invoice_payment_failed', payload: { invoiceId: event.data.object?.id ?? null } })
      }
      if (event.type === 'customer.subscription.updated') await this.onSubscriptionUpdated(event.data.object)
      if (event.type === 'customer.subscription.deleted') await this.onSubscriptionDeleted(event.data.object, event.id)
      if (event.type.startsWith('payment_intent.')) await this.onPaymentIntent(event)
      if (event.type.startsWith('charge.dispute.')) await this.onDispute(event)
      await store.finishWebhook(event.id)
      return { duplicate: false }
    },
  }

  private async onCheckoutCompleted(session: Record<string, any>): Promise<void> {
    const kind = session.metadata?.kind
    if (kind === 'subscription') await this.activateSubscription(session)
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
    if (session.subscription) {
      const subscription = await this.requireStripe().retrieveSubscription(session.subscription)
      periodEnd = new Date(subscription.current_period_end * 1000).toISOString()
    }
    await store.ensureAccount(accountId, session.metadata.userId || undefined)
    await store.updateAccount(accountId, {
      stripeCustomerId: session.customer,
      stripeSubscriptionId: session.subscription,
      planId: plan.id,
      status: 'active',
      billingInterval: interval,
      currentPeriodEnd: periodEnd,
      cancelAtPeriodEnd: false,
      pendingDowngradePlanId: null,
      pendingDowngradeInterval: null,
      stripeScheduleId: null,
    })
    await store.audit({ accountId, action: 'checkout_completed', payload: { sessionId: session.id, planId: plan.id, billingInterval: interval } })
    const credits = interval === 'year' ? plan.creditsPerPeriod * 12 : plan.creditsPerPeriod
    if (credits > 0) {
      await this.credits.grant({ accountId, amount: credits, reason: 'subscription_checkout', idempotencyKey: `checkout:${session.id}`, kind: 'grant', metadata: { interval } })
    }
    await store.insertPayment({ accountId, type: 'initial', amountCents: Number(session.amount_total ?? 0), currency: session.currency ?? plan.currency, providerObjectId: session.subscription ?? session.payment_intent, planId: plan.id, channel: session.metadata.channel || 'checkout', metadata: { billingInterval: interval, subtotalCents: session.amount_subtotal ?? null, discountAmountCents: Math.max(0, Number(session.amount_subtotal ?? 0) - Number(session.amount_total ?? 0)), discountCodeId: session.metadata.discountCodeId || null, promotionCode: session.metadata.promotionCode || null, planId: plan.id } })
    await this.recordRedemption(session, 'subscription_initial')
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
    await store.insertPayment({ accountId: account.accountId, type: 'credit_package', amountCents: Number(session.amount_total ?? pack.amountCents), currency: session.currency ?? pack.currency, providerObjectId: session.payment_intent, packageId: pack.id, channel: session.metadata.channel || 'checkout', metadata: { packageId: pack.id, discountCodeId: session.metadata.discountCodeId || null, promotionCode: session.metadata.promotionCode || null, subtotalCents: session.amount_subtotal ?? null, discountAmountCents: Math.max(0, Number(session.amount_subtotal ?? 0) - Number(session.amount_total ?? 0)) } })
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
    await store.insertPayment({ accountId: session.metadata.accountId, type: 'one_time', amountCents: Number(session.amount_total ?? price.amountCents), currency: session.currency ?? price.currency, providerObjectId: session.payment_intent, oneTimePriceId: price.id, channel: 'checkout', metadata: { priceId: price.id } })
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

  private async onInvoicePaid(invoice: Record<string, any>): Promise<void> {
    const reason = invoice.billing_reason
    const grantFlag = invoice.metadata?.payvora_credit_grant
    if (reason === 'subscription_create') return
    if (reason === 'subscription_update' && grantFlag !== 'full') return
    if (reason !== 'subscription_cycle' && grantFlag !== 'full') return
    const subscription = await this.requireStripe().retrieveSubscription(invoice.subscription)
    const accountId = subscription.metadata.accountId
    const plan = await (await this.use()).getPlan(subscription.metadata.planId)
    if (!accountId || !plan) return
    const interval = subscription.metadata.billingInterval === 'year' ? 'year' : 'month'
    const credits = interval === 'year' ? plan.creditsPerPeriod * 12 : plan.creditsPerPeriod
    await (await this.use()).updateAccount(accountId, {
      planId: plan.id,
      billingInterval: interval,
      status: subscription.status === 'active' ? 'active' : subscription.status,
      currentPeriodEnd: new Date(subscription.current_period_end * 1000).toISOString(),
      stripeSubscriptionId: subscription.id,
    })
    if (credits > 0) {
      await this.credits.grant({ accountId, amount: credits, reason: reason === 'subscription_cycle' ? 'subscription_renewal' : 'subscription_upgrade', idempotencyKey: `invoice:${invoice.id}`, kind: 'grant', metadata: { billingReason: reason } })
    }
    await (await this.use()).insertPayment({ accountId, type: reason === 'subscription_cycle' ? 'renewal' : 'upgrade', amountCents: Number(invoice.amount_paid ?? 0), currency: invoice.currency ?? plan.currency, providerObjectId: invoice.id, planId: plan.id, channel: 'invoice', metadata: { billingInterval: interval } })
    await (await this.use()).audit({ accountId, action: 'invoice_paid', payload: { invoiceId: invoice.id, billingReason: reason } })
  }

  private async onSubscriptionUpdated(subscription: Record<string, any>): Promise<void> {
    const store = await this.use()
    const accountId = subscription.metadata?.accountId as string | undefined
    if (!accountId) return
    const account = await store.getAccount(accountId)
    if (!account) return
    const cancel = Boolean(subscription.cancel_at_period_end)
    const patch: Partial<AccountRow> = {
      cancelAtPeriodEnd: cancel,
      status: subscription.status ?? account.status,
      currentPeriodEnd: subscription.current_period_end ? new Date(subscription.current_period_end * 1000).toISOString() : account.currentPeriodEnd,
    }
    if (cancel) patch.autoPurchaseExtraCredits = false
    if (!cancel && account.cancelAtPeriodEnd) patch.autoPurchaseExtraCredits = true
    await store.updateAccount(accountId, patch)
  }

  private async onSubscriptionDeleted(subscription: Record<string, any>, eventId: string): Promise<void> {
    const store = await this.use()
    const accountId = subscription.metadata?.accountId as string | undefined
    if (!accountId) return
    const account = await store.getAccount(accountId)
    if (!account) return
    if (account.creditsBalance > 0) {
      await this.mutateCredits({ accountId, amount: account.creditsBalance, reason: 'subscription_ended', idempotencyKey: `sub-end:${subscription.id}:${eventId}`, direction: 'debit', kind: 'expire' })
    }
    await store.updateAccount(accountId, { status: 'canceled', stripeSubscriptionId: null, planId: null, billingInterval: null, cancelAtPeriodEnd: false, pendingDowngradePlanId: null, pendingDowngradeInterval: null, stripeScheduleId: null, creditsBalance: 0 })
    await store.audit({ accountId, action: 'subscription_ended_credits_zeroed', payload: { subscriptionId: subscription.id } })
  }

  discounts = {
    upsert: async (input: { code: string; kind: 'percent' | 'fixed_amount'; usageMode?: 'single_global' | 'once_per_user'; percentOff?: number; amountOffCents?: number; currency?: string; expiresAt?: string | null; maxRedemptions?: number | null; appliesToSubscription?: boolean; appliesToCreditPackage?: boolean; restrictedPlanId?: string | null; isActive?: boolean }) => {
      const store = await this.use()
      if (input.kind === 'percent' && (!input.percentOff || input.percentOff < 1 || input.percentOff > 100)) throw new PayvoraError('INVALID_INPUT', { field: 'percentOff' })
      if (input.kind === 'fixed_amount' && (!input.amountOffCents || !input.currency)) throw new PayvoraError('INVALID_INPUT', { field: 'amountOffCents' })
      return store.upsertDiscount({ ...input, code: input.code.trim(), usageMode: input.usageMode ?? 'once_per_user' })
    },
    list: async () => (await this.use()).listDiscounts(),
    sync: async (discountId: string) => {
      const store = await this.use()
      const stripe = this.requireStripe()
      const discount = await store.getDiscount(discountId)
      if (!discount) throw new PayvoraError('DISCOUNT_NOT_FOUND')
      if (!discount.stripeCouponId) {
        const coupon = await stripe.createCoupon({ percentOff: discount.percentOff ?? undefined, amountOffCents: discount.amountOffCents ?? undefined, currency: discount.currency ?? undefined, duration: 'once' })
        const promo = await stripe.createPromotionCode({ couponId: coupon.id, code: discount.code })
        await store.markDiscountStripe(discount.id, coupon.id, promo.id)
      }
      return store.getDiscount(discount.id)
    },
    deactivate: async (discountId: string) => {
      const store = await this.use()
      const discount = await store.getDiscount(discountId)
      if (!discount) throw new PayvoraError('DISCOUNT_NOT_FOUND')
      if (discount.stripePromotionCodeId && this.stripe) await this.stripe.deactivatePromotionCode(discount.stripePromotionCodeId)
      await store.deactivateDiscount(discount.id)
      return store.getDiscount(discount.id)
    },
    validate: async (input: { code: string; context: 'subscription' | 'credit_package'; planId?: string; userId?: string }) => {
      const store = await this.use()
      const discount = await store.getDiscountByCode(input.code.trim())
      if (!discount) throw new PayvoraError('DISCOUNT_NOT_FOUND')
      if (!discount.isActive) throw new PayvoraError('DISCOUNT_INACTIVE')
      if (discount.expiresAt && Date.parse(discount.expiresAt) < this.config.now().getTime()) throw new PayvoraError('DISCOUNT_EXPIRED')
      if (input.context === 'subscription' && !discount.appliesToSubscription) throw new PayvoraError('DISCOUNT_CODE_NOT_APPLICABLE')
      if (input.context === 'credit_package' && !discount.appliesToCreditPackage) throw new PayvoraError('DISCOUNT_CODE_NOT_APPLICABLE')
      if (input.context === 'subscription' && discount.restrictedPlanId && discount.restrictedPlanId !== input.planId) throw new PayvoraError('DISCOUNT_CODE_NOT_APPLICABLE')
      if (discount.usageMode === 'single_global' && (await store.redemptionCount(discount.id)) > 0) throw new PayvoraError('DISCOUNT_ALREADY_USED')
      if (discount.usageMode === 'once_per_user') {
        if (!input.userId) throw new PayvoraError('INVALID_INPUT', { field: 'userId' }, 'once_per_user discounts require userId')
        if ((await store.redemptionCount(discount.id, input.userId)) > 0) throw new PayvoraError('DISCOUNT_ALREADY_USED')
      }
      if (discount.maxRedemptions != null && (await store.redemptionCount(discount.id)) >= discount.maxRedemptions) throw new PayvoraError('DISCOUNT_ALREADY_USED')
      return discount
    },
    listRedemptions: async (discountId: string, query?: { q?: string; cursor?: string; limit?: number }) => (await this.use()).listRedemptions(discountId, query),
  }

  portal = {
    createSession: async (input: { accountId: string; returnUrl: string }) => {
      const account = await (await this.use()).getAccount(input.accountId)
      if (!account?.stripeCustomerId) throw new PayvoraError('ACCOUNT_NOT_FOUND', {}, 'Stripe customer is missing')
      return this.requireStripe().createPortalSession({ customerId: account.stripeCustomerId, returnUrl: input.returnUrl })
    },
  }

  subscriptions = {
    change: async (input: { accountId: string; planId: string; billingInterval: 'month' | 'year'; intent: 'upgrade' | 'downgrade'; successUrl?: string; cancelUrl?: string; userId?: string }) => {
      const store = await this.use()
      const account = await store.getAccount(input.accountId)
      const plan = await store.getPlan(input.planId)
      if (!plan || !plan.isActive) throw new PayvoraError('PLAN_NOT_FOUND')
      if (!account?.stripeSubscriptionId) {
        if (!input.successUrl || !input.cancelUrl) throw new PayvoraError('INVALID_INPUT', { field: 'successUrl' })
        const session = await this.checkout.createSubscription({
          accountId: input.accountId,
          planId: plan.id,
          billingInterval: input.billingInterval,
          successUrl: input.successUrl,
          cancelUrl: input.cancelUrl,
          userId: input.userId,
        })
        return { kind: 'checkout' as const, url: session.url, id: session.id }
      }
      const current = account.planId ? await store.getPlan(account.planId) : null
      if (current) {
        const higher = plan.displayOrder > current.displayOrder
        const lower = plan.displayOrder < current.displayOrder
        if (input.intent === 'upgrade' && !higher) throw new PayvoraError('INVALID_SUBSCRIPTION_CHANGE', { displayOrder: plan.displayOrder, current: current.displayOrder })
        if (input.intent === 'downgrade' && !lower) throw new PayvoraError('INVALID_SUBSCRIPTION_CHANGE', { displayOrder: plan.displayOrder, current: current.displayOrder })
      }
      const stripe = this.requireStripe()
      if (input.intent === 'downgrade') {
        const currentPrices = current ? await store.listPrices(current.id) : []
        const currentPrice = currentPrices.find((item) => item.interval === (account.billingInterval ?? input.billingInterval) && item.currency === current?.currency && item.stripePriceId)
        const nextPrice = (await store.listPrices(plan.id)).find((item) => item.interval === input.billingInterval && item.currency === plan.currency && item.stripePriceId)
        if (!currentPrice?.stripePriceId || !nextPrice?.stripePriceId) throw new PayvoraError('PRICE_NOT_FOUND')
        const subscription = await stripe.retrieveSubscription(account.stripeSubscriptionId)
        if (account.stripeScheduleId) await stripe.releaseSubscriptionSchedule(account.stripeScheduleId)
        const schedule = await stripe.createSubscriptionSchedule({
          subscriptionId: account.stripeSubscriptionId,
          currentPriceId: currentPrice.stripePriceId,
          nextPriceId: nextPrice.stripePriceId,
          currentPeriodEnd: subscription.current_period_end,
        })
        await store.updateAccount(account.accountId, { pendingDowngradePlanId: plan.id, pendingDowngradeInterval: input.billingInterval, stripeScheduleId: schedule.id })
        await store.audit({ accountId: account.accountId, action: 'downgrade_scheduled', payload: { planId: plan.id, planName: plan.name, interval: input.billingInterval, scheduleId: schedule.id } })
        return { kind: 'scheduled' as const, account: await this.billingView(account.accountId) }
      }
      if (account.stripeScheduleId) {
        await stripe.releaseSubscriptionSchedule(account.stripeScheduleId)
        await store.updateAccount(account.accountId, { pendingDowngradePlanId: null, pendingDowngradeInterval: null, stripeScheduleId: null })
      }
      const price = (await store.listPrices(plan.id)).find((item) => item.interval === input.billingInterval && item.currency === plan.currency && item.stripePriceId)
      if (!price?.stripePriceId) throw new PayvoraError('PRICE_NOT_FOUND')
      const updated = await stripe.updateSubscription({
        subscriptionId: account.stripeSubscriptionId,
        priceId: price.stripePriceId,
        billingCycleAnchor: 'now',
        prorationBehavior: 'none',
        metadata: { accountId: account.accountId, planId: plan.id, billingInterval: input.billingInterval },
        creditGrant: 'full',
      })
      if (updated.invoiceEvent) await this.webhooks.handleEvent(updated.invoiceEvent)
      return { kind: 'applied' as const, account: await this.billingView(account.accountId) }
    },
    cancelScheduledDowngrade: async (accountId: string) => {
      const store = await this.use()
      const account = await store.getAccount(accountId)
      if (!account?.pendingDowngradePlanId && !account?.stripeScheduleId) throw new PayvoraError('NO_SCHEDULED_DOWNGRADE')
      if (account.stripeScheduleId) await this.requireStripe().releaseSubscriptionSchedule(account.stripeScheduleId)
      await store.updateAccount(accountId, { pendingDowngradePlanId: null, pendingDowngradeInterval: null, stripeScheduleId: null })
      await store.audit({ accountId, action: 'downgrade_canceled', payload: {} })
      return this.billingView(accountId)
    },
    applyDueDowngrades: async () => {
      const store = await this.use()
      const due = await store.listAccountsDueDowngrade(nowIso(this.config.now()))
      const applied: string[] = []
      for (const account of due) {
        if (!account.pendingDowngradePlanId || !account.stripeSubscriptionId) continue
        const plan = await store.getPlan(account.pendingDowngradePlanId)
        if (!plan) continue
        const interval = account.pendingDowngradeInterval === 'year' ? 'year' : 'month'
        const price = (await store.listPrices(plan.id)).find((item) => item.interval === interval && item.currency === plan.currency && item.stripePriceId)
        if (price?.stripePriceId) {
          await this.requireStripe().updateSubscription({
            subscriptionId: account.stripeSubscriptionId,
            priceId: price.stripePriceId,
            prorationBehavior: 'none',
            metadata: { accountId: account.accountId, planId: plan.id, billingInterval: interval },
            creditGrant: 'none',
          })
        }
        if (account.stripeScheduleId) {
          try {
            await this.requireStripe().releaseSubscriptionSchedule(account.stripeScheduleId)
          } catch {
            // Schedule may already have released at period end.
          }
        }
        await store.updateAccount(account.accountId, { planId: plan.id, billingInterval: interval, pendingDowngradePlanId: null, pendingDowngradeInterval: null, stripeScheduleId: null })
        await store.audit({ accountId: account.accountId, action: 'downgrade_applied', payload: { planId: plan.id } })
        applied.push(account.accountId)
      }
      return { applied }
    },
  }

  admin = {
    listAccounts: async (query?: { q?: string; cursor?: string; limit?: number }) => (await this.use()).listAccounts(query),
    listPayments: async (accountIdOrQuery?: string | { accountId?: string; q?: string; cursor?: string; limit?: number; planId?: string; packageId?: string; oneTimePriceId?: string; type?: string; from?: string; to?: string }) => {
      const query = typeof accountIdOrQuery === 'string' ? { accountId: accountIdOrQuery } : accountIdOrQuery
      return (await this.use()).listPayments(query)
    },
    listAudit: async (accountIdOrQuery?: string | { accountId?: string; q?: string; cursor?: string; limit?: number }) => {
      const query = typeof accountIdOrQuery === 'string' ? { accountId: accountIdOrQuery } : accountIdOrQuery
      return (await this.use()).listAudit(query)
    },
    refund: async (input: { orderId?: string; purchaseId?: string; amountMinor?: number; reason?: string }) => {
      if (input.orderId) return this.refundOrder({ orderId: input.orderId, amountMinor: input.amountMinor, reason: input.reason, actor: 'admin' })
      if (input.purchaseId) return this.refundPurchase({ purchaseId: input.purchaseId, amountMinor: input.amountMinor, reason: input.reason })
      throw new PayvoraError('INVALID_INPUT', { field: 'orderId' })
    },
    grantCredits: async (input: { accountId: string; amount: number; reason: string; idempotencyKey: string }) => {
      const result = await this.credits.grant({ ...input, kind: 'admin_grant' })
      if (!result.replayed) {
        await (await this.use()).audit({ accountId: input.accountId, actorType: 'admin', action: 'admin_credit_grant', payload: { amount: input.amount, reason: input.reason, idempotencyKey: input.idempotencyKey } })
      }
      return result
    },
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

  quotes = {
    create: async (input: { serviceId?: string; oneTimePriceId?: string; input?: Record<string, unknown>; maxTotalMinor?: number; currency?: string; accountId?: string }) => {
      const hasService = Boolean(input.serviceId)
      const hasOffer = Boolean(input.oneTimePriceId)
      if (hasService === hasOffer) throw new PayvoraError('INVALID_INPUT', { field: 'serviceId' }, 'Provide serviceId or oneTimePriceId')
      if (hasOffer) return this.createCatalogQuote(input)
      const store = await this.use()
      const service = await store.getService(input.serviceId!)
      const handler = this.handlers.get(input.serviceId!)
      if (!service || !handler) throw new PayvoraError('SERVICE_NOT_FOUND')
      validateInput(service.inputSchema, input.input ?? {})
      let subtotal = 0
      let tax = 0
      let currency = this.config.currency
      if (handler.pricing.type === 'fixed') {
        subtotal = handler.pricing.amountMinor
        currency = handler.pricing.currency
      } else {
        let quoted: { amountMinor: number; taxMinor?: number }
        try {
          quoted = await handler.pricing.quote(input.input ?? {})
        } catch (error) {
          if (isPayvoraError(error)) throw error
          throw new PayvoraError('INVALID_INPUT', {}, error instanceof Error ? error.message : 'Quote failed')
        }
        subtotal = quoted.amountMinor
        tax = quoted.taxMinor ?? 0
        currency = handler.pricing.currency
      }
      positive(subtotal)
      nonNegative(tax)
      const total = subtotal + tax
      if (input.maxTotalMinor !== undefined && total > input.maxTotalMinor) throw new PayvoraError('BUDGET_EXCEEDED', { total, maxTotalMinor: input.maxTotalMinor })
      const id = createId('qt')
      const expiresAt = new Date(this.config.now().getTime() + this.config.quoteTtlSeconds * 1000).toISOString()
      await store.insertQuote({ id, serviceId: service.id, serviceVersion: service.version, input: input.input ?? {}, inputDigest: sha256(canonicalJson(input.input ?? {})), subtotal, tax, total, currency, expiresAt, quoteKind: 'service' })
      return { id, serviceId: service.id, serviceVersion: service.version, amountSubtotalMinor: subtotal, taxMinor: tax, amountTotalMinor: total, currency, expiresAt, paymentChannels: this.config.stripe.channels }
    },
  }

  orders = {
    create: async (input: { quoteId: string; idempotencyKey: string }) => {
      const store = await this.use()
      const digest = sha256(canonicalJson({ quoteId: input.quoteId }))
      const existing = await store.getIdempotency('order', input.idempotencyKey)
      if (existing) {
        if (existing.digest !== digest) throw new PayvoraError('IDEMPOTENCY_CONFLICT')
        return existing.response
      }
      const quote = await store.getQuote(input.quoteId)
      if (!quote) throw new PayvoraError('QUOTE_NOT_FOUND')
      if (quote.consumedByOrderId) throw new PayvoraError('QUOTE_CONSUMED')
      if (Date.parse(quote.expiresAt) <= this.config.now().getTime()) throw new PayvoraError('QUOTE_EXPIRED')
      const id = createId('ord')
      const accessToken = createSecret('oat')
      const response = { orderId: id, paymentStatus: 'unpaid' as const, fulfillmentStatus: 'not_started' as const, totalMinor: quote.total, currency: quote.currency, accessTokenReturned: false }
      await store.transaction(async () => {
        const current = await store.getQuote(input.quoteId)
        if (!current) throw new PayvoraError('QUOTE_NOT_FOUND')
        if (current.consumedByOrderId) throw new PayvoraError('QUOTE_CONSUMED')
        if (Date.parse(current.expiresAt) <= this.config.now().getTime()) throw new PayvoraError('QUOTE_EXPIRED')
        response.totalMinor = current.total
        response.currency = current.currency
        const consumed = await store.consumeQuote(current.id, id)
        if (!consumed) throw new PayvoraError('QUOTE_CONSUMED')
        await store.insertOrder({ id, quoteId: current.id, accessTokenHash: sha256(accessToken), idempotencyKey: input.idempotencyKey, total: current.total, currency: current.currency })
        await store.insertPurchase({ kind: current.oneTimePriceId ? 'one_time_catalog' : 'guest_order', orderId: id, accountId: current.accountId, targetId: current.oneTimePriceId ?? current.serviceId, amountMinor: current.total, currency: current.currency, state: 'attempting', idempotencyKey: input.idempotencyKey })
        await store.putIdempotency('order', input.idempotencyKey, digest, 201, response)
      })
      return { ...response, accessToken, accessTokenReturned: true }
    },
    get: async (input: { orderId: string; accessToken: string }) => this.authorizedOrder(input.orderId, input.accessToken),
    payCheckout: async (input: { orderId: string; accessToken: string; successUrl: string; cancelUrl: string; idempotencyKey: string }) => {
      if (!this.channelEnabled('checkout')) throw new PayvoraError('CHANNEL_UNAVAILABLE', { channel: 'checkout' })
      const order = await this.authorizedOrder(input.orderId, input.accessToken)
      if (order.paymentStatus === 'canceled') throw new PayvoraError('ORDER_NOT_CANCELABLE')
      if (order.paymentStatus === 'paid') return { alreadyPaid: true, orderId: order.id }
      const attempt = await this.reserveAttempt(order, 'checkout', input.idempotencyKey)
      if (attempt.checkoutSessionId) return { sessionId: attempt.checkoutSessionId, url: attempt.checkoutUrl, orderId: order.id }
      const customer = await this.requireStripe().createCustomer({ accountId: `order:${order.id}` })
      const oneTime = await this.ensureOrderPrice(order)
      const session = await this.requireStripe().createCheckoutSession({
        mode: 'payment',
        customerId: customer.id,
        priceId: oneTime,
        successUrl: input.successUrl,
        cancelUrl: input.cancelUrl,
        metadata: { kind: 'order', orderId: order.id, attemptId: attempt.id },
        idempotencyKey: input.idempotencyKey,
      })
      await (await this.use()).updateAttempt(attempt.id, { checkoutSessionId: session.id, checkoutUrl: session.url })
      return { sessionId: session.id, url: session.url, orderId: order.id }
    },
    paySpt: async (input: { orderId: string; accessToken: string; sharedPaymentToken: string; idempotencyKey: string }) => {
      if (!this.channelEnabled('spt')) throw new PayvoraError('CHANNEL_UNAVAILABLE', { channel: 'spt' })
      if (!input.sharedPaymentToken) throw new PayvoraError('INVALID_INPUT', { field: 'sharedPaymentToken' })
      const order = await this.authorizedOrder(input.orderId, input.accessToken)
      if (order.paymentStatus === 'canceled') throw new PayvoraError('ORDER_NOT_CANCELABLE')
      if (order.paymentStatus === 'paid') return this.publicOrder(order)
      return withLock(`order:${order.id}`, async () => {
        const current = await this.authorizedOrder(input.orderId, input.accessToken)
        if (current.paymentStatus === 'paid') return this.publicOrder(current)
        const attempt = await this.reserveAttempt(current, 'spt', input.idempotencyKey)
        const intent = await this.confirmMachineCharge(attempt, {
          token: input.sharedPaymentToken,
          amount: current.totalMinor,
          currency: current.currency,
          idempotencyKey: attempt.paymentIntentId ? attempt.idempotencyKey : input.idempotencyKey,
          metadata: { orderId: current.id },
        })
        await this.settleMachineCharge(current.id, attempt, intent, 'spt')
        return this.publicOrder(await this.authorizedOrder(current.id, input.accessToken))
      })
    },
    payMpp: async (input: { orderId: string; accessToken: string; paymentCredential?: string; challengeId?: string }) => {
      if (!this.channelEnabled('mpp')) throw new PayvoraError('CHANNEL_UNAVAILABLE', { channel: 'mpp' })
      const profileId = this.config.stripe.businessProfileId
      if (!profileId) throw new PayvoraError('CHANNEL_UNAVAILABLE', { channel: 'mpp', reason: 'profile' })
      const order = await this.authorizedOrder(input.orderId, input.accessToken)
      if (order.paymentStatus === 'canceled') throw new PayvoraError('ORDER_NOT_CANCELABLE')
      if (order.paymentStatus === 'paid') return this.paidMpp(order, input.challengeId)
      return withLock(`order:${order.id}`, async () => {
        const current = await this.authorizedOrder(input.orderId, input.accessToken)
        if (current.paymentStatus === 'paid') return this.paidMpp(current, input.challengeId)
        const reserved = await this.reserveAttempt(current, 'mpp', `mpp:${current.id}`)
        const store = await this.use()
        const challenge = await this.resolveMppChallenge(store, current, input).catch(async (error: unknown) => {
          if (isPayvoraError(error) && error.code === 'CHALLENGE_NOT_FOUND') await this.releaseUnusedAttempt(current.id, reserved)
          throw error
        })
        if (!input.paymentCredential) {
          return { status: 402 as const, challengeId: challenge.id, amountMinor: challenge.amount, currency: challenge.currency, expiresAt: challenge.expiresAt, profileId, method: 'stripe' as const, intent: 'charge' as const }
        }
        if (challenge.receipt) return { status: 200 as const, order: this.publicOrder(current), receipt: challenge.receipt }
        const attempt = await this.reserveAttempt(current, 'mpp', `mpp:${current.id}`)
        const intent = await this.confirmMachineCharge(attempt, {
          token: input.paymentCredential,
          amount: challenge.amount,
          currency: challenge.currency,
          idempotencyKey: `mpp:${challenge.id}`,
          metadata: { orderId: current.id, challengeId: challenge.id, profileId },
        }, current.id)
        await this.settleMachineCharge(current.id, attempt, intent, 'mpp')
        const receipt = { challengeId: challenge.id, paymentIntentId: intent.id, amountMinor: intent.amount, currency: intent.currency }
        await store.updateChallenge(challenge.id, { state: 'paid', receipt })
        return { status: 200 as const, order: this.publicOrder(await this.authorizedOrder(current.id, input.accessToken)), receipt }
      })
    },
    requestRefund: async (input: { orderId: string; accessToken: string; reason?: string; amountMinor?: number }) => {
      await this.authorizedOrder(input.orderId, input.accessToken)
      return this.refundOrder({ orderId: input.orderId, reason: input.reason, amountMinor: input.amountMinor })
    },
    cancel: async (input: { orderId: string; accessToken: string }) => {
      const order = await this.authorizedOrder(input.orderId, input.accessToken)
      if (['paid', 'partially_refunded', 'refunded', 'canceled'].includes(order.paymentStatus)) throw new PayvoraError('ORDER_NOT_CANCELABLE')
      const store = await this.use()
      const attempts = await store.listAttempts(order.id)
      if (attempts.some((attempt) => attempt.state === 'processing' || attempt.state === 'paid')) throw new PayvoraError('ORDER_NOT_CANCELABLE')
      for (const attempt of attempts) {
        if (attempt.state !== 'attempting') continue
        if (attempt.checkoutSessionId && this.stripe) {
          try {
            await this.stripe.expireCheckoutSession(attempt.checkoutSessionId)
          } catch {
            // The session may already be expired.
          }
        }
        await store.updateAttempt(attempt.id, { state: 'canceled' })
      }
      await store.updateOrder(order.id, { paymentStatus: 'canceled', orderStatus: 'closed' })
      const purchase = await store.findPurchaseByOrder(order.id)
      if (purchase && purchase.state !== 'paid') await store.updatePurchase(purchase.id, { state: 'canceled' })
      return this.publicOrder(await store.getOrder(order.id))
    },
    receipt: async (input: { orderId: string; accessToken: string }) => {
      const order = await this.authorizedOrder(input.orderId, input.accessToken)
      const attempts = await (await this.use()).listAttempts(order.id)
      const paid = attempts.find((attempt) => attempt.state === 'paid') ?? attempts.find((attempt) => attempt.paymentIntentId) ?? attempts.at(-1)
      return {
        orderId: order.id,
        amountMinor: order.totalMinor,
        refundedMinor: order.refundedMinor,
        currency: order.currency,
        channel: paid?.channel ?? null,
        paymentIntentId: paid?.paymentIntentId ?? null,
        checkoutSessionId: paid?.checkoutSessionId ?? null,
        paymentStatus: order.paymentStatus,
        createdAt: order.createdAt,
        updatedAt: order.updatedAt,
      }
    },
  }

  purchases = {
    payCreditPackage: async (input: { accountId: string; packageId: string; channel: 'checkout' | 'spt' | 'mpp'; currency?: string; successUrl?: string; cancelUrl?: string; promotionCode?: string; idempotencyKey: string; sharedPaymentToken?: string; paymentCredential?: string; challengeId?: string; userId?: string }) =>
      this.payPurchase({ ...input, kind: 'credit_package', targetId: input.packageId }),
    paySubscription: async (input: { accountId: string; planId: string; billingInterval: 'month' | 'year'; channel: 'checkout' | 'spt' | 'mpp'; currency?: string; successUrl?: string; cancelUrl?: string; promotionCode?: string; idempotencyKey: string; sharedPaymentToken?: string; paymentCredential?: string; challengeId?: string; userId?: string }) =>
      this.payPurchase({ ...input, kind: 'subscription', targetId: input.planId, billingInterval: input.billingInterval }),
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
    await withLock(`order:${orderId}`, () => this.applyOrderPayment(orderId, paymentIntentId, channel, attemptId))
  }

  private async applyOrderPayment(orderId: string, paymentIntentId: string | null, channel: string, attemptId?: string): Promise<void> {
    const store = await this.use()
    const order = await store.getOrder(orderId)
    if (!order || order.paymentStatus === 'paid') return
    const attempts = await store.listAttempts(orderId)
    const attempt =
      (attemptId ? attempts.find((item) => item.id === attemptId) : undefined) ??
      attempts.find((item) => item.channel === channel && item.state !== 'expired' && item.state !== 'failed') ??
      attempts[attempts.length - 1]
    if (attempt) await store.updateAttempt(attempt.id, { state: 'paid', paymentIntentId: paymentIntentId ?? undefined })
    await store.updateOrder(orderId, { paymentStatus: 'paid', orderStatus: 'paid' })
    const outboxId = await store.insertOutbox(orderId, 'ORDER_PAID', { orderId, channel })
    await store.publishOutbox(outboxId)
    const quote = await store.getQuote(order.quoteId)
    await store.insertPayment({ orderId, accountId: quote?.accountId ?? null, type: `order_${channel}`, amountCents: order.totalMinor, currency: order.currency, providerObjectId: paymentIntentId, channel, oneTimePriceId: quote?.oneTimePriceId ?? null, metadata: quote?.oneTimePriceId ? { priceId: quote.oneTimePriceId } : undefined })
    const purchase = await store.findPurchaseByOrder(orderId)
    if (purchase && purchase.state !== 'paid') await store.updatePurchase(purchase.id, { state: 'paid', paymentIntentId })
    await this.fulfill(orderId)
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
      await store.updateOrder(orderId, { fulfillmentStatus: 'failed', orderStatus: 'failed' })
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
      await store.updateOrder(orderId, { fulfillmentStatus: 'succeeded', orderStatus: 'fulfilled', result })
    } catch {
      await store.updateOrder(orderId, { fulfillmentStatus: 'failed', orderStatus: 'failed' })
    }
  }

  fulfillment = {
    runOnce: async () => {
      const store = await this.use()
      const job = await store.claimJob()
      if (!job) return { processed: false }
      const order = await store.getOrder(job.orderId)
      const quote = order ? await store.getQuote(order.quoteId) : null
      const handler = quote ? this.handlers.get(quote.serviceId) : undefined
      if (!order || !quote || !handler) {
        await store.updateJob(job.id, 'failed', 'HANDLER_NOT_REGISTERED', job.attemptToken)
        if (order) await store.updateOrder(order.id, { fulfillmentStatus: 'failed', orderStatus: 'failed' })
        return { processed: true, status: 'failed' }
      }
      if (order.paymentStatus !== 'paid') {
        await store.updateJob(job.id, 'queued', undefined, job.attemptToken)
        return { processed: false }
      }
      try {
        const result = await handler.fulfillment.handler(quote.input, { orderId: order.id })
        await store.updateOrder(order.id, { fulfillmentStatus: 'succeeded', orderStatus: 'fulfilled', result })
        await store.updateJob(job.id, 'succeeded', undefined, job.attemptToken)
        return { processed: true, status: 'succeeded', orderId: order.id }
      } catch {
        await store.updateJob(job.id, 'failed', 'failed', job.attemptToken)
        await store.updateOrder(order.id, { fulfillmentStatus: 'failed', orderStatus: 'failed' })
        return { processed: true, status: 'failed', orderId: order.id }
      }
    },
  }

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

  discovery = {
    paymentCapabilities: () => ({
      currency: this.config.currency,
      businessProfileId: this.config.stripe.businessProfileId ?? null,
      channels: (['checkout', 'spt', 'mpp'] as PaymentChannel[]).map((channel) => ({
        id: channel,
        supportedBySdk: true,
        configured: this.channelEnabled(channel) && (channel !== 'mpp' || Boolean(this.config.stripe.businessProfileId)),
        verifiedInTest: this.config.verifiedChannels.includes(channel),
        enabledLive: this.config.liveAuthorized && this.config.stripe.mode === 'live' && this.channelEnabled(channel) && (channel !== 'mpp' || Boolean(this.config.stripe.businessProfileId)),
      })),
    }),
    merchantLlms: async () => {
      const services = await this.services.list()
      const plans = await this.catalog.listPublicPlans()
      const packs = await this.catalog.listCreditPackages(true)
      const offers = await this.catalog.listOneTimePrices(true)
      const lines = ['# Merchant payments', '', 'Paid capabilities exposed by this Payvora host.', '', 'The host stores planId, packageId, and oneTimePriceId on its own products. Payvora does not list host products.', '']
      if (plans.length) {
        lines.push('## Plans')
        for (const plan of plans) lines.push(`- ${plan.slug} (${plan.id}): ${plan.name}; currencies ${plan.currencies.join(', ')}`)
        lines.push('')
      }
      if (packs.length) {
        lines.push('## Credit packages')
        for (const pack of packs) lines.push(`- ${pack.slug} (${pack.id}): ${pack.name}; ${pack.prices.map((price) => `${price.currency} ${price.amountCents}`).join(', ')}`)
        lines.push('')
      }
      if (offers.length) {
        lines.push('## One-time prices')
        for (const offer of offers) lines.push(`- ${offer.slug} (${offer.id}): ${offer.name}; ${offer.prices.map((price) => `${price.currency} ${price.amountCents}`).join(', ')}`)
        lines.push('')
      }
      if (services.length) {
        lines.push('## Services')
        for (const service of services) lines.push(`- ${service.id} (${service.version}): ${service.description}`)
        lines.push('')
      }
      lines.push('Use GET /v1/plans, GET /v1/credit-packages, GET /v1/one-time-prices, GET /v1/services, POST /v1/quotes, and POST /v1/orders.')
      lines.push('Plans and credit packages require an account. One-time catalog prices and services can be bought as a guest. The order access token stays valid for repeat result downloads.')
      lines.push('Agents do not send a new shared payment token for subscription renewals. Stripe invoices the customer.')
      return lines.join('\n')
    },
    openapi: () => buildOpenApi(),
  }

  async doctor(): Promise<{ ok: boolean; checks: Array<{ id: string; ok: boolean; level?: 'pass' | 'warn' | 'fail'; code?: string; detail?: string }>; config: Record<string, unknown> }> {
    await this.ready
    const checks: Array<{ id: string; ok: boolean; level?: 'pass' | 'warn' | 'fail'; code?: string; detail?: string }> = []
    const version = await this.store.schemaVersion()
    checks.push({
      id: 'migrations',
      ok: version >= REQUIRED_SCHEMA_VERSION,
      level: version >= REQUIRED_SCHEMA_VERSION ? 'pass' : 'fail',
      code: version >= REQUIRED_SCHEMA_VERSION ? undefined : 'MIGRATION_REQUIRED',
      detail: `version ${version}/${REQUIRED_SCHEMA_VERSION}`,
    })
    checks.push({ id: 'stripe', ok: this.config.stripe.mode === 'fake' || Boolean(this.config.stripe.secretKey), level: this.stripe ? 'pass' : 'fail', code: this.stripe ? undefined : 'STRIPE_NOT_CONFIGURED' })
    checks.push({ id: 'webhook_secret', ok: this.config.stripe.mode === 'fake' || Boolean(this.config.stripe.webhookSecret), level: this.config.stripe.webhookSecret || this.config.stripe.mode === 'fake' ? 'pass' : 'fail', code: this.config.stripe.webhookSecret ? undefined : 'WEBHOOK_SECRET_MISSING' })
    checks.push({ id: 'live_gate', ok: this.config.stripe.mode !== 'live' || this.config.liveAuthorized, level: this.config.stripe.mode === 'live' && !this.config.liveAuthorized ? 'fail' : 'pass', code: this.config.stripe.mode === 'live' && !this.config.liveAuthorized ? 'LIVE_MODE_NOT_AUTHORIZED' : undefined })
    checks.push({ id: 'channels', ok: true, level: 'pass', detail: this.config.stripe.channels.join(',') || 'none' })
    const mppWithoutProfile = this.config.stripe.channels.includes('mpp') && !this.config.stripe.businessProfileId
    checks.push({
      id: 'business_profile',
      ok: true,
      level: mppWithoutProfile ? 'warn' : 'pass',
      code: mppWithoutProfile ? 'BUSINESS_PROFILE_MISSING' : undefined,
      detail: this.config.stripe.businessProfileId ? 'present' : 'absent',
    })
    return { ok: checks.every((check) => check.ok), checks, config: redactConfig(this.config) }
  }

  async reconcile(input: { dryRun: boolean } = { dryRun: true }): Promise<{ dryRun: boolean; findings: Array<{ code: string; detail: string }>; appliedDowngrades: string[]; expiredAttempts: string[]; recoveredAttempts: string[]; recoveredPurchases: string[] }> {
    const store = await this.use()
    const cutoff = new Date(this.config.now().getTime() - 15 * 60 * 1000).toISOString()
    const stale = await store.countStaleAttempts(cutoff)
    const outbox = await store.listPendingOutbox()
    const due = await store.listAccountsDueDowngrade(nowIso(this.config.now()))
    const recoverable = await store.listAttemptsWithIntent(cutoff)
    const recovered = await this.recoverAttempts(recoverable, input.dryRun)
    const purchases = await this.recoverPurchases(await store.listPurchasesWithIntent(cutoff), input.dryRun)
    const findings = [
      ...stale.map((row: any) => ({ code: 'STALE_ATTEMPT', detail: `${row.id} ${row.channel} since ${row.updated_at}` })),
      ...recovered.findings,
      ...purchases.findings,
      ...outbox.map((row) => ({ code: 'UNPUBLISHED_OUTBOX', detail: `${row.id} ${row.kind}` })),
      ...due.map((account) => ({ code: 'DUE_DOWNGRADE', detail: `${account.accountId} -> ${account.pendingDowngradePlanId}` })),
    ]
    const expiredAttempts = input.dryRun ? [] : await store.expireStaleAttempts(cutoff)
    if (!input.dryRun) await this.expireStripeSessions(stale, expiredAttempts)
    const appliedDowngrades = !input.dryRun && due.length ? (await this.subscriptions.applyDueDowngrades()).applied : []
    return { dryRun: input.dryRun, findings, appliedDowngrades, expiredAttempts, recoveredAttempts: recovered.recoveredAttempts, recoveredPurchases: purchases.recoveredPurchases }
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

  private async onDispute(event: StripeEvent): Promise<void> {
    const object = event.data.object
    const paymentIntentId = typeof object?.payment_intent === 'string' ? object.payment_intent : ''
    const status = typeof object?.status === 'string' ? object.status : 'unknown'
    const store = await this.use()
    const attempt = paymentIntentId ? await store.findAttemptByPaymentIntent(paymentIntentId) : null
    if (!attempt) {
      await store.audit({ accountId: null, action: 'uncorrelated_dispute', payload: { eventId: event.id, paymentIntentId, status, type: event.type } })
      return
    }
    await store.updateOrder(attempt.orderId, { disputeStatus: status })
    await store.audit({ accountId: null, action: 'dispute_updated', payload: { eventId: event.id, orderId: attempt.orderId, status, type: event.type } })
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
    return { ...account, pendingDowngradePlanName: pending?.name ?? null }
  }

  static async fromEnv(env: NodeJS.ProcessEnv = process.env, deps?: PayvoraDeps): Promise<Payvora> {
    return new Payvora(configFromEnv(env), deps)
  }

  redactedConfig(): Record<string, unknown> {
    return redactConfig(this.config)
  }
}

function discountMinor(subtotal: number, discount: { percentOff?: number | null; amountOffCents?: number | null } | null): number {
  if (!discount) return 0
  if (discount.percentOff) return Math.floor((subtotal * discount.percentOff) / 100)
  if (discount.amountOffCents) return Math.min(subtotal, discount.amountOffCents)
  return 0
}

function publicPlan(plan: PlanRow) {
  return {
    id: plan.id,
    slug: plan.slug,
    name: plan.name,
    creditsPerPeriod: plan.creditsPerPeriod,
    currency: plan.currency,
    displayOrder: plan.displayOrder,
    monthly: { listAmountCents: plan.fullMonthlyListAmountCents, promotionalAmountCents: plan.discountedMonthlyAmountCents },
    yearly: { listAmountCents: plan.fullMonthlyListAmountCents, promotionalAmountCents: plan.annualDisplayMonthlyAmountCents, billedAmountCents: plan.annualDisplayMonthlyAmountCents * 12 },
    topUpPackCredits: plan.topUpPackCredits,
    topUpPackAmountCents: plan.topUpPackAmountCents,
  }
}

function ledgerResult(row: LedgerRow, replayed: boolean) {
  return { balanceAfter: row.balanceAfter, amount: row.amount, idempotencyKey: row.idempotencyKey, replayed, kind: row.kind }
}

function validateInput(schema: Record<string, any>, input: Record<string, unknown>): void {
  if (schema.type === 'object') {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new PayvoraError('INVALID_INPUT')
    for (const key of schema.required ?? []) {
      if (!(key in input)) throw new PayvoraError('INVALID_INPUT', { field: key })
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(input)) {
        if (!schema.properties?.[key]) throw new PayvoraError('INVALID_INPUT', { field: key })
      }
    }
    for (const [key, property] of Object.entries<any>(schema.properties ?? {})) {
      if (!(key in input) || !property) continue
      const value = input[key]
      if (property.type === 'string' && typeof value !== 'string') throw new PayvoraError('INVALID_INPUT', { field: key })
      if (property.type === 'string' && property.maxLength && String(value).length > property.maxLength) throw new PayvoraError('INVALID_INPUT', { field: key })
      if (property.type === 'integer' && !Number.isInteger(value)) throw new PayvoraError('INVALID_INPUT', { field: key })
      if (property.type === 'number' && typeof value !== 'number') throw new PayvoraError('INVALID_INPUT', { field: key })
    }
  }
}

function disputeBlocksRefund(status: string | null | undefined): boolean {
  if (!status) return false
  return !['won', 'lost', 'warning_closed', 'charge_refunded'].includes(status)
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
  { method: 'GET', path: '/v1/credit-packages', auth: 'public', summary: 'Public credit packages' },
  { method: 'GET', path: '/v1/one-time-prices', auth: 'public', summary: 'Public one-time prices' },
  { method: 'GET', path: '/v1/accounts/{accountId}', auth: 'owner', summary: 'Account billing state' },
  { method: 'PATCH', path: '/v1/accounts/{accountId}/settings', auth: 'owner', summary: 'Update auto top-up' },
  { method: 'POST', path: '/v1/checkout/subscription', auth: 'owner', summary: 'Start subscription Checkout' },
  { method: 'POST', path: '/v1/checkout/credit-package', auth: 'owner', summary: 'Start credit package Checkout' },
  { method: 'POST', path: '/v1/checkout/one-time', auth: 'owner', summary: 'Start one-time Checkout' },
  { method: 'POST', path: '/v1/credits/debit', auth: 'owner', summary: 'Debit credits' },
  { method: 'POST', path: '/v1/credits/debit-with-top-up', auth: 'owner', summary: 'Debit credits with auto top-up' },
  { method: 'POST', path: '/v1/portal', auth: 'owner', summary: 'Stripe Customer Portal' },
  { method: 'POST', path: '/v1/discounts/validate', auth: 'public', summary: 'Validate a discount code' },
  { method: 'POST', path: '/v1/subscriptions/change', auth: 'owner', summary: 'Upgrade or schedule downgrade' },
  { method: 'POST', path: '/v1/subscriptions/cancel-scheduled-downgrade', auth: 'owner', summary: 'Cancel scheduled downgrade' },
  { method: 'GET', path: '/v1/admin/discounts', auth: 'admin', summary: 'List discount codes' },
  { method: 'POST', path: '/v1/admin/discounts', auth: 'admin', summary: 'Create or update a discount code' },
  { method: 'POST', path: '/v1/admin/discounts/{discountId}/sync', auth: 'admin', summary: 'Sync a discount code to Stripe' },
  { method: 'POST', path: '/v1/admin/discounts/{discountId}/deactivate', auth: 'admin', summary: 'Deactivate a discount code' },
  { method: 'GET', path: '/v1/admin/discounts/{discountId}/redemptions', auth: 'admin', summary: 'List discount redemptions' },
  { method: 'GET', path: '/v1/admin/accounts', auth: 'admin', summary: 'Search billing accounts' },
  { method: 'GET', path: '/v1/admin/payments', auth: 'admin', summary: 'Search payment logs' },
  { method: 'GET', path: '/v1/admin/audit', auth: 'admin', summary: 'Search audit logs' },
  { method: 'POST', path: '/v1/admin/credits/grant', auth: 'admin', summary: 'Grant credits' },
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
  { method: 'POST', path: '/v1/accounts/{accountId}/purchases/credit-package', auth: 'owner', summary: 'Buy a credit package' },
  { method: 'POST', path: '/v1/accounts/{accountId}/purchases/subscription', auth: 'owner', summary: 'Start a subscription' },
  { method: 'POST', path: '/v1/admin/refunds', auth: 'admin', summary: 'Refund an order or purchase' },
  { method: 'POST', path: '/v1/admin/catalog/plans', auth: 'admin', summary: 'Create or update a plan' },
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
