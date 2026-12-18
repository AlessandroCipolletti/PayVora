import { isPayvoraError } from '../errors.js'
import type { FeatureId } from '../features/registry.js'
import { defineService, type Payvora } from './payvora.js'

type SeedCatalog = Pick<
  Payvora['catalog'],
  | 'upsertPlan'
  | 'upsertPlanPrice'
  | 'upsertCreditPackage'
  | 'upsertCreditPackagePrice'
  | 'upsertOneTimePrice'
  | 'upsertOneTimeCurrency'
  | 'syncAll'
> &
  Partial<Pick<Payvora['catalog'], 'upsertPlanTopUp'>>

/** A client with catalog. Credit packs, top-ups, and the sample service are written only when those features are on. */
export type SeedClient = Pick<Payvora, 'config'> & {
  catalog: SeedCatalog
  registerService?: Payvora['registerService']
}

type SeedResult = {
  planId: string
  packageId: string | null
  oneTimePriceId: string
  serviceId: string | null
  synced: { plans: Array<string | undefined>; packages: Array<string | undefined>; oneTime: Array<string | undefined> } | null
}

function selected(payvora: SeedClient): Set<FeatureId> {
  return new Set(payvora.config.features)
}

/** Placeholder catalog for a new host. Replace amounts before live charges. */
export async function seedStarterCatalog(payvora: SeedClient): Promise<SeedResult> {
  const features = selected(payvora)
  const topUp = features.has('auto-top-up')
  const plan = await payvora.catalog.upsertPlan({
    slug: 'starter',
    name: 'Starter',
    creditsPerPeriod: features.has('credits') ? 1000 : 0,
    fullMonthlyListAmountCents: 2900,
    discountedMonthlyAmountCents: 900,
    annualDisplayMonthlyAmountCents: 700,
    currency: 'usd',
    ...(topUp ? { topUpPackCredits: 500, topUpPackAmountCents: 500 } : {}),
  })
  await payvora.catalog.upsertPlanPrice({ planId: plan.id, currency: 'eur', interval: 'month', promotionalAmountCents: 800, listAmountCents: 2700 })
  await payvora.catalog.upsertPlanPrice({ planId: plan.id, currency: 'eur', interval: 'year', promotionalAmountCents: 7000, listAmountCents: 27000 })
  if (topUp && payvora.catalog.upsertPlanTopUp) {
    await payvora.catalog.upsertPlanTopUp({ planId: plan.id, currency: 'eur', amountCents: 450, credits: 500 })
  }
  let packageId: string | null = null
  if (features.has('credits')) {
    const pack = await payvora.catalog.upsertCreditPackage({ slug: 'starter-pack', name: 'Starter pack', creditsAmount: 1000, amountCents: 1000, currency: 'usd' })
    await payvora.catalog.upsertCreditPackagePrice({ packageId: pack.id, currency: 'eur', amountCents: 900 })
    packageId = pack.id
  }
  const offer = await payvora.catalog.upsertOneTimePrice({ slug: 'starter-export', name: 'Starter export', amountCents: 500, currency: 'usd', creditsGranted: 0 })
  await payvora.catalog.upsertOneTimeCurrency({ offerId: offer.id, currency: 'eur', amountCents: 450 })
  let serviceId: string | null = null
  if (features.has('guest-orders') && payvora.registerService) {
    await payvora.registerService(defineService({
      id: 'starter-document',
      version: '1.0.0',
      description: 'Example document. Replace this service before live charges.',
      inputSchema: { type: 'object', additionalProperties: false, properties: { name: { type: 'string' } }, required: ['name'] },
      pricing: { type: 'fixed', amountMinor: 500, currency: 'usd' },
      fulfillment: { mode: 'sync', handler: async (input) => ({ name: input.name, starter: true }) },
    }))
    serviceId = 'starter-document'
  }
  let synced: SeedResult['synced'] = null
  try {
    synced = await payvora.catalog.syncAll()
  } catch (error) {
    if (!isPayvoraError(error) || (error.code !== 'STRIPE_NOT_CONFIGURED' && error.code !== 'LIVE_MODE_NOT_AUTHORIZED')) throw error
  }
  return { planId: plan.id, packageId, oneTimePriceId: offer.id, serviceId, synced }
}
