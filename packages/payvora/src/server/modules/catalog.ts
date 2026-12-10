import { effectiveTaxBehavior, effectiveTaxCode, type TaxBehavior } from '../../config.js'
import { PayvoraError } from '../../errors.js'
import { hasFeature, requireFeature } from '../../features/runtime.js'
import type { PlanRow } from '../../storage/store.js'
import type { StripePort } from '../../stripe/types.js'
import { nonNegative, positive, publicPlan } from './helpers.js'
import type { ModuleHost } from './host.js'

const TAX_CODE = /^txcd_[0-9]+$/

function acceptedBehavior(value: string | null | undefined): TaxBehavior | null | undefined {
  if (value === undefined) return undefined
  if (value === null || value === 'inclusive' || value === 'exclusive') return value
  throw new PayvoraError('INVALID_INPUT', { field: 'taxBehavior' })
}

function requireCatalogFeature(host: ModuleHost, feature: 'auto-top-up' | 'metered-overage', field: string): void {
  if (host.config.features.includes(feature)) {
    return
  }
  throw new PayvoraError('INVALID_CONFIG', { field, feature }, `${field} requires "${feature}". Add '${feature}' to features.`)
}

function acceptedCode(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined
  if (value === null || TAX_CODE.test(value)) return value
  throw new PayvoraError('INVALID_INPUT', { field: 'taxCode' })
}

async function placePrice(stripe: StripePort, taxOn: boolean, existingId: string | null | undefined, amountMatches: boolean, create: () => Promise<{ id: string }>): Promise<string> {
  if (!taxOn && existingId && amountMatches) {
    return existingId
  }
  if (taxOn && existingId && amountMatches) {
    const created = await create()
    if (created.id !== existingId) {
      await stripe.deactivatePrice(existingId)
    }
    return created.id
  }
  if (existingId) {
    await stripe.deactivatePrice(existingId)
  }
  const created = await create()
  return created.id
}

export function createCatalog(host: ModuleHost) {
  return {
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
      rolloverPolicy?: { enabled: boolean; maxRolloverCredits?: number | null; expiresAfterPeriods?: number | null } | null
      overageMode?: 'none' | 'auto_top_up' | 'metered'
      billingThresholdMinor?: number | null
      visibility?: 'public' | 'private'
      annualCreditReleaseMode?: 'upfront' | 'monthly_drip'
      creditsScaleWithSeats?: boolean
      taxCode?: string | null
    }): Promise<PlanRow> => {
      const store = await host.use()
      nonNegative(input.creditsPerPeriod)
      nonNegative(input.fullMonthlyListAmountCents)
      nonNegative(input.discountedMonthlyAmountCents)
      nonNegative(input.annualDisplayMonthlyAmountCents)
      if (!input.slug || !input.name) throw new PayvoraError('INVALID_INPUT', { field: 'slug' })
      if (input.annualCreditReleaseMode !== undefined && input.annualCreditReleaseMode !== 'upfront' && input.annualCreditReleaseMode !== 'monthly_drip') {
        throw new PayvoraError('INVALID_INPUT', { field: 'annualCreditReleaseMode' })
      }
      if (input.overageMode === 'metered' || input.billingThresholdMinor !== undefined) {
        requireCatalogFeature(host, 'metered-overage', input.overageMode === 'metered' ? 'overageMode' : 'billingThresholdMinor')
      }
      if (input.overageMode === 'auto_top_up' || input.topUpPackCredits !== undefined || input.topUpPackAmountCents !== undefined) {
        let field = 'overageMode'
        if (input.topUpPackCredits !== undefined) {
          field = 'topUpPackCredits'
        } else if (input.topUpPackAmountCents !== undefined) {
          field = 'topUpPackAmountCents'
        }
        requireCatalogFeature(host, 'auto-top-up', field)
      }
      if (input.creditsPerPeriod > 0) requireFeature(host, 'credits')
      return store.upsertPlan({
        slug: input.slug,
        name: input.name,
        creditsPerPeriod: input.creditsPerPeriod,
        fullMonthlyListAmountCents: input.fullMonthlyListAmountCents,
        discountedMonthlyAmountCents: input.discountedMonthlyAmountCents,
        annualDisplayMonthlyAmountCents: input.annualDisplayMonthlyAmountCents,
        currency: (input.currency ?? host.config.currency).toLowerCase(),
        displayOrder: input.displayOrder ?? 0,
        isActive: input.isActive ?? true,
        topUpPackCredits: input.topUpPackCredits ?? 1000,
        topUpPackAmountCents: input.topUpPackAmountCents ?? null,
        rolloverPolicy: input.rolloverPolicy,
        overageMode: input.overageMode,
        billingThresholdMinor: input.billingThresholdMinor,
        visibility: input.visibility,
        annualCreditReleaseMode: input.annualCreditReleaseMode,
        creditsScaleWithSeats: input.creditsScaleWithSeats,
        taxCode: acceptedCode(input.taxCode),
      })
    },
    listPlans: async () => (await host.use()).listPlans(),
    getPlan: async (idOrSlug: string) => {
      const store = await host.use()
      return (await store.getPlan(idOrSlug)) ?? (await store.getPlanBySlug(idOrSlug))
    },
    listPublicPlans: async () => {
      const store = await host.use()
      const plans = await store.listPlans()
      const visible = []
      for (const plan of plans) {
        if (!plan.isActive || plan.visibility !== 'public') continue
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
      const store = await host.use()
      const stripe = host.requireStripe()
      const plan = await store.getPlan(planId)
      if (!plan) throw new PayvoraError('PLAN_NOT_FOUND')
      const taxed = host.config.stripe.tax.mode === 'stripe_tax'
      const product = await stripe.ensureProduct({ name: plan.name, existingId: plan.stripeProductId, metadata: { plan_id: plan.id, slug: plan.slug }, taxCode: effectiveTaxCode(host.config.stripe.tax, plan.taxCode) })
      await store.markPlanStripe(plan.id, { stripeProductId: product.id })
      const prices = await store.listPrices(plan.id)
      for (const price of prices) {
        const interval = price.interval === 'year' || price.interval === 'week' || price.interval === 'day' ? price.interval : 'month'
        const createdId = await placePrice(stripe, taxed, price.stripePriceId, price.syncedAmountCents === price.promotionalAmountCents, () => stripe.ensureRecurringPrice({
          productId: product.id,
          unitAmount: price.promotionalAmountCents,
          currency: price.currency,
          interval,
          intervalCount: price.intervalCount,
          lookupKey: `${plan.id}:${price.currency}:${interval}:${price.intervalCount}:${price.promotionalAmountCents}`,
          taxBehavior: effectiveTaxBehavior(host.config.stripe.tax, price.taxBehavior),
        }))
        if (createdId !== price.stripePriceId) await store.markPriceSynced(price.id, createdId, price.promotionalAmountCents)
      }
      if (hasFeature(host, 'auto-top-up')) {
      const topUps = await store.listPlanTopUps(plan.id)
      for (const topUp of topUps) {
        if (!topUp.active) continue
        const createdId = await placePrice(stripe, taxed, topUp.stripePriceId, topUp.syncedAmountCents === topUp.amountCents, () => stripe.ensureOneTimePrice({
          productId: product.id,
          unitAmount: topUp.amountCents,
          currency: topUp.currency,
          lookupKey: `${plan.id}:topup:${topUp.currency}:${topUp.amountCents}`,
          nickname: `${topUp.creditsGranted.toLocaleString('en-US')} credits top-up pack`,
          taxBehavior: effectiveTaxBehavior(host.config.stripe.tax, topUp.taxBehavior),
        }))
        if (createdId !== topUp.stripePriceId) await store.markPlanTopUpSynced(topUp.id, createdId, topUp.amountCents)
        if (topUp.currency === plan.currency) await store.markPlanStripe(plan.id, { stripeTopUpPriceId: createdId, topUpSyncedAmountCents: topUp.amountCents })
      }
      }
      if (plan.overageMode === 'metered' && hasFeature(host, 'metered-overage')) {
        const eventName = plan.stripeMeterEventName ?? `payvora_${plan.slug}_overage`
        const meter = await stripe.ensureMeter({ displayName: `${plan.name} overage`, eventName, existingId: plan.stripeMeterId })
        await store.markPlanMeter(plan.id, meter.id, eventName)
        for (const overage of await store.listPlanOveragePrices(plan.id)) {
          if (!overage.active) continue
          const interval = overage.interval === 'year' ? 'year' : 'month'
          const createdId = await placePrice(stripe, taxed, overage.stripePriceId, overage.syncedAmountMinor === overage.unitAmountMinor, () => stripe.ensureMeteredRecurringPrice({
            productId: product.id,
            unitAmount: overage.unitAmountMinor,
            currency: overage.currency,
            interval,
            meterId: meter.id,
            lookupKey: `${plan.id}:overage:${overage.currency}:${interval}:${overage.unitAmountMinor}`,
            taxBehavior: effectiveTaxBehavior(host.config.stripe.tax, overage.taxBehavior),
          }))
          if (createdId !== overage.stripePriceId) await store.markPlanOverageSynced(overage.id, createdId, overage.unitAmountMinor)
        }
      }
      await store.audit({ accountId: null, action: 'plan_synced', payload: { planId: plan.id } })
      return store.getPlan(plan.id)
    },
    upsertCreditPackage: async (input: { slug: string; name: string; creditsAmount: number; amountCents: number; currency?: string; displayOrder?: number; isActive?: boolean; taxCode?: string | null; taxBehavior?: string | null }) => {
      const store = await host.use()
      positive(input.creditsAmount)
      requireFeature(host, 'credits')
      positive(input.amountCents)
      return store.upsertPackage({
        slug: input.slug,
        name: input.name,
        creditsAmount: input.creditsAmount,
        amountCents: input.amountCents,
        currency: (input.currency ?? host.config.currency).toLowerCase(),
        displayOrder: input.displayOrder ?? 0,
        isActive: input.isActive ?? true,
        taxCode: acceptedCode(input.taxCode),
        taxBehavior: acceptedBehavior(input.taxBehavior),
      })
    },
    listCreditPackages: async (publicOnly = false) => {
      const store = await host.use()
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
      const store = await host.use()
      const stripe = host.requireStripe()
      const pack = await store.getPackage(packageId)
      if (!pack) throw new PayvoraError('PACKAGE_NOT_FOUND')
      const taxed = host.config.stripe.tax.mode === 'stripe_tax'
      const product = await stripe.ensureProduct({ name: pack.name, existingId: pack.stripeProductId, taxCode: effectiveTaxCode(host.config.stripe.tax, pack.taxCode) })
      if (pack.stripeProductId !== product.id && pack.stripePriceId) await store.markPackageStripe(pack.id, product.id, pack.stripePriceId, pack.syncedAmountCents ?? pack.amountCents)
      for (const price of await store.listPackagePrices(pack.id)) {
        if (!price.active) continue
        const createdId = await placePrice(stripe, taxed, price.stripePriceId, price.syncedAmountCents === price.amountCents, () => stripe.ensureOneTimePrice({
          productId: product.id,
          unitAmount: price.amountCents,
          currency: price.currency,
          lookupKey: `pack:${pack.id}:${price.currency}:${price.amountCents}`,
          taxBehavior: effectiveTaxBehavior(host.config.stripe.tax, price.taxBehavior ?? pack.taxBehavior),
        }))
        if (createdId !== price.stripePriceId) await store.markPackagePriceSynced(price.id, createdId, price.amountCents)
        if (price.currency === pack.currency) await store.markPackageStripe(pack.id, product.id, createdId, price.amountCents)
      }
      return store.getPackage(pack.id)
    },
    upsertOneTimePrice: async (input: { slug: string; name: string; amountCents: number; currency?: string; creditsGranted?: number; isActive?: boolean; taxCode?: string | null; taxBehavior?: string | null }) => {
      const store = await host.use()
      positive(input.amountCents)
      nonNegative(input.creditsGranted ?? 0)
      if ((input.creditsGranted ?? 0) > 0) requireFeature(host, 'credits')
      return store.upsertOneTime({
        slug: input.slug,
        name: input.name,
        amountCents: input.amountCents,
        currency: (input.currency ?? host.config.currency).toLowerCase(),
        creditsGranted: input.creditsGranted ?? 0,
        isActive: input.isActive ?? true,
        taxCode: acceptedCode(input.taxCode),
        taxBehavior: acceptedBehavior(input.taxBehavior),
      })
    },
    listOneTimePrices: async (publicOnly = false) => {
      const store = await host.use()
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
      const store = await host.use()
      const stripe = host.requireStripe()
      const offer = (await store.getOneTime(priceId)) ?? (await store.getOneTimeBySlug(priceId))
      if (!offer) throw new PayvoraError('PRICE_NOT_FOUND')
      const taxed = host.config.stripe.tax.mode === 'stripe_tax'
      const product = await stripe.ensureProduct({ name: offer.name, existingId: offer.stripeProductId, taxCode: effectiveTaxCode(host.config.stripe.tax, offer.taxCode) })
      for (const price of await store.listOneTimeAmounts(offer.id)) {
        if (!price.active) continue
        const createdId = await placePrice(stripe, taxed, price.stripePriceId, price.syncedAmountCents === price.amountCents, () => stripe.ensureOneTimePrice({
          productId: product.id,
          unitAmount: price.amountCents,
          currency: price.currency,
          lookupKey: `once:${offer.id}:${price.currency}:${price.amountCents}`,
          taxBehavior: effectiveTaxBehavior(host.config.stripe.tax, price.taxBehavior ?? offer.taxBehavior),
        }))
        if (createdId !== price.stripePriceId) await store.markOneTimeAmountSynced(price.id, createdId, price.amountCents)
        if (price.currency === offer.currency) await store.markOneTimeStripe(offer.id, product.id, createdId, price.amountCents)
      }
      return store.getOneTime(offer.id)
    },
    upsertPlanPrice: async (input: { planId: string; currency: string; interval: 'day' | 'week' | 'month' | 'year'; intervalCount?: number; promotionalAmountCents: number; listAmountCents: number; taxBehavior?: string | null }) => {
      const store = await host.use()
      const plan = (await store.getPlan(input.planId)) ?? (await store.getPlanBySlug(input.planId))
      if (!plan) throw new PayvoraError('PLAN_NOT_FOUND')
      nonNegative(input.promotionalAmountCents)
      nonNegative(input.listAmountCents)
      const count = input.intervalCount ?? 1
      if (!Number.isInteger(count) || count < 1 || count > 365) throw new PayvoraError('INVALID_INPUT', { field: 'intervalCount' })
      await store.upsertPriceRow(plan.id, input.currency.toLowerCase(), input.interval, input.promotionalAmountCents, input.listAmountCents, count, acceptedBehavior(input.taxBehavior))
      return (await store.listPrices(plan.id)).find((price) => price.currency === input.currency.toLowerCase() && price.interval === input.interval)
    },
    upsertPlanOveragePrice: async (input: { planId: string; currency: string; interval: 'month' | 'year'; unitAmountMinor: number; taxBehavior?: string | null }) => {
      requireCatalogFeature(host, 'metered-overage', 'overagePrice')
      const store = await host.use()
      const plan = (await store.getPlan(input.planId)) ?? (await store.getPlanBySlug(input.planId))
      if (!plan) throw new PayvoraError('PLAN_NOT_FOUND')
      positive(input.unitAmountMinor)
      if (input.interval !== 'month' && input.interval !== 'year') throw new PayvoraError('INVALID_INPUT', { field: 'interval' })
      return store.upsertPlanOveragePrice(plan.id, input.currency.toLowerCase(), input.interval, input.unitAmountMinor, acceptedBehavior(input.taxBehavior))
    },
    listPlanPrices: async (planId: string) => {
      const store = await host.use()
      const plan = (await store.getPlan(planId)) ?? (await store.getPlanBySlug(planId))
      if (!plan) throw new PayvoraError('PLAN_NOT_FOUND')
      return store.listPrices(plan.id)
    },
    upsertPlanTopUp: async (input: { planId: string; currency: string; amountCents: number; credits?: number; taxBehavior?: string | null }) => {
      requireCatalogFeature(host, 'auto-top-up', 'topUp')
      const store = await host.use()
      const plan = (await store.getPlan(input.planId)) ?? (await store.getPlanBySlug(input.planId))
      if (!plan) throw new PayvoraError('PLAN_NOT_FOUND')
      positive(input.amountCents)
      return store.upsertPlanTopUp(plan.id, input.currency.toLowerCase(), input.amountCents, input.credits ?? plan.topUpPackCredits, acceptedBehavior(input.taxBehavior))
    },
    upsertCreditPackagePrice: async (input: { packageId: string; currency: string; amountCents: number; taxBehavior?: string | null }) => {
      const store = await host.use()
      const pack = (await store.getPackage(input.packageId)) ?? (await store.getPackageBySlug(input.packageId))
      if (!pack) throw new PayvoraError('PACKAGE_NOT_FOUND')
      positive(input.amountCents)
      const row = await store.upsertPackagePrice(pack.id, input.currency.toLowerCase(), input.amountCents, acceptedBehavior(input.taxBehavior))
      if (row.currency === pack.currency) {
        await store.upsertPackage({ slug: pack.slug, name: pack.name, creditsAmount: pack.creditsAmount, amountCents: input.amountCents, currency: pack.currency, isActive: pack.isActive, displayOrder: pack.displayOrder })
      }
      return row
    },
    listCreditPackagePrices: async (packageId: string) => {
      const store = await host.use()
      const pack = (await store.getPackage(packageId)) ?? (await store.getPackageBySlug(packageId))
      if (!pack) throw new PayvoraError('PACKAGE_NOT_FOUND')
      return store.listPackagePrices(pack.id)
    },
    upsertOneTimeCurrency: async (input: { offerId: string; currency: string; amountCents: number; creditsGranted?: number; taxBehavior?: string | null }) => {
      const store = await host.use()
      const offer = (await store.getOneTime(input.offerId)) ?? (await store.getOneTimeBySlug(input.offerId))
      if (!offer) throw new PayvoraError('PRICE_NOT_FOUND')
      positive(input.amountCents)
      nonNegative(input.creditsGranted ?? offer.creditsGranted)
      if ((input.creditsGranted ?? offer.creditsGranted) > 0) requireFeature(host, 'credits')
      return store.upsertOneTimeAmount(offer.id, input.currency.toLowerCase(), input.amountCents, input.creditsGranted ?? offer.creditsGranted, acceptedBehavior(input.taxBehavior))
    },
    upsertAddon: async (input: { slug: string; name: string; description?: string | null; creditsPerPeriod?: number; currency?: string; amountCents: number; interval: 'month' | 'year'; intervalCount?: number; visibility?: 'public' | 'private'; isActive?: boolean; taxCode?: string | null; taxBehavior?: string | null }) => {
      const store = await host.use()
      if (!input.slug || !input.name) throw new PayvoraError('INVALID_INPUT', { field: 'slug' })
      if (input.interval !== 'month' && input.interval !== 'year') throw new PayvoraError('INVALID_INPUT', { field: 'interval' })
      nonNegative(input.amountCents)
      nonNegative(input.creditsPerPeriod ?? 0)
      if ((input.creditsPerPeriod ?? 0) > 0) requireFeature(host, 'credits')
      const intervalCount = input.intervalCount ?? 1
      if (!Number.isSafeInteger(intervalCount) || intervalCount < 1) throw new PayvoraError('INVALID_INPUT', { field: 'intervalCount' })
      return store.upsertAddon({
        slug: input.slug,
        name: input.name,
        description: input.description,
        creditsPerPeriod: input.creditsPerPeriod ?? 0,
        currency: (input.currency ?? host.config.currency).toLowerCase(),
        amountCents: input.amountCents,
        interval: input.interval,
        intervalCount,
        visibility: input.visibility,
        isActive: input.isActive,
        taxCode: acceptedCode(input.taxCode),
        taxBehavior: acceptedBehavior(input.taxBehavior),
      })
    },
    listAddons: async (activeOnly = false) => (await host.use()).listAddons(activeOnly),
    syncAddon: async (addonId: string) => {
      const store = await host.use()
      const stripe = host.requireStripe()
      const addon = (await store.getAddon(addonId)) ?? (await store.getAddonBySlug(addonId))
      if (!addon || !addon.isActive) throw new PayvoraError('ADDON_NOT_FOUND')
      const taxed = host.config.stripe.tax.mode === 'stripe_tax'
      const product = await stripe.ensureProduct({ name: addon.name, existingId: addon.stripeProductId, metadata: { addon_id: addon.id, slug: addon.slug }, taxCode: effectiveTaxCode(host.config.stripe.tax, addon.taxCode) })
      const price = await stripe.ensureRecurringPrice({
        productId: product.id,
        unitAmount: addon.amountCents,
        currency: addon.currency,
        interval: addon.interval === 'year' ? 'year' : 'month',
        intervalCount: addon.intervalCount,
        lookupKey: `${addon.id}:${addon.currency}:${addon.interval}:${addon.intervalCount}:${addon.amountCents}`,
        taxBehavior: effectiveTaxBehavior(host.config.stripe.tax, addon.taxBehavior),
      })
      if (taxed && addon.stripePriceId && addon.stripePriceId !== price.id) await stripe.deactivatePrice(addon.stripePriceId)
      await store.markAddonStripe(addon.id, { stripeProductId: product.id, stripePriceId: price.id, syncedAmountCents: addon.amountCents })
      return store.getAddon(addon.id)
    },
    syncAll: async () => {
      const store = await host.use()
      const plans = []
      for (const plan of await store.listPlans()) {
        if (plan.isActive) plans.push((await host.catalog.syncPlan(plan.id))?.id)
      }
      const packages = []
      for (const pack of await store.listPackages()) {
        if (pack.isActive) packages.push((await host.catalog.syncCreditPackage(pack.id))?.id)
      }
      const oneTime = []
      for (const offer of await store.listOneTime(false)) {
        if (offer.isActive) oneTime.push((await host.catalog.syncOneTimePrice(offer.id))?.id)
      }
      const addons = []
      if (hasFeature(host, 'addons')) {
        for (const addon of await store.listAddons()) {
          if (addon.isActive) addons.push((await host.catalog.syncAddon(addon.id))?.id)
        }
      }
      return { plans, packages, oneTime, addons }
    },
    deactivatePlan: async (planId: string) => host.deactivateCatalog('plan', planId),
    deactivateCreditPackage: async (packageId: string) => host.deactivateCatalog('package', packageId),
    deactivateOneTime: async (offerId: string) => host.deactivateCatalog('one_time', offerId),
  }
}
