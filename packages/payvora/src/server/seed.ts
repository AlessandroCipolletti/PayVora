import { isPayvoraError } from '../errors.js'
import { defineService, type Payvora } from './payvora.js'

/** Placeholder catalog for a new host. Replace amounts before live charges. */
export async function seedStarterCatalog(payvora: Payvora): Promise<{ planId: string; packageId: string; oneTimePriceId: string; serviceId: string; synced: { plans: Array<string | undefined>; packages: Array<string | undefined>; oneTime: Array<string | undefined> } | null }> {
  const plan = await payvora.catalog.upsertPlan({
    slug: 'starter',
    name: 'Starter',
    creditsPerPeriod: 1000,
    fullMonthlyListAmountCents: 2900,
    discountedMonthlyAmountCents: 900,
    annualDisplayMonthlyAmountCents: 700,
    currency: 'usd',
    topUpPackCredits: 500,
    topUpPackAmountCents: 500,
  })
  await payvora.catalog.upsertPlanPrice({ planId: plan.id, currency: 'eur', interval: 'month', promotionalAmountCents: 800, listAmountCents: 2700 })
  await payvora.catalog.upsertPlanPrice({ planId: plan.id, currency: 'eur', interval: 'year', promotionalAmountCents: 7000, listAmountCents: 27000 })
  await payvora.catalog.upsertPlanTopUp({ planId: plan.id, currency: 'eur', amountCents: 450, credits: 500 })
  const pack = await payvora.catalog.upsertCreditPackage({ slug: 'starter-pack', name: 'Starter pack', creditsAmount: 1000, amountCents: 1000, currency: 'usd' })
  await payvora.catalog.upsertCreditPackagePrice({ packageId: pack.id, currency: 'eur', amountCents: 900 })
  const offer = await payvora.catalog.upsertOneTimePrice({ slug: 'starter-export', name: 'Starter export', amountCents: 500, currency: 'usd', creditsGranted: 0 })
  await payvora.catalog.upsertOneTimeCurrency({ offerId: offer.id, currency: 'eur', amountCents: 450 })
  await payvora.registerService(defineService({
    id: 'starter-document',
    version: '1.0.0',
    description: 'Example document. Replace this service before live charges.',
    inputSchema: { type: 'object', additionalProperties: false, properties: { name: { type: 'string' } }, required: ['name'] },
    pricing: { type: 'fixed', amountMinor: 500, currency: 'usd' },
    fulfillment: { mode: 'sync', handler: async (input) => ({ name: input.name, starter: true }) },
  }))
  let synced: { plans: Array<string | undefined>; packages: Array<string | undefined>; oneTime: Array<string | undefined> } | null = null
  try {
    synced = await payvora.catalog.syncAll()
  } catch (error) {
    if (!isPayvoraError(error) || (error.code !== 'STRIPE_NOT_CONFIGURED' && error.code !== 'LIVE_MODE_NOT_AUTHORIZED')) throw error
  }
  return { planId: plan.id, packageId: pack.id, oneTimePriceId: offer.id, serviceId: 'starter-document', synced }
}
