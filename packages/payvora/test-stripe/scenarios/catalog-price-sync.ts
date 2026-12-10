import { paidPlan } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const catalogPriceSync: Scenario = {
  id: 'catalog-price-sync',
  description: 'Month, year, custom interval, credit package, and one-time prices each get a Stripe product and price.',
  features: ['catalog', 'credits'],
  capabilities: ['planCatalog', 'creditPackages', 'oneTimePrices', 'catalogSyncAll'],
  realStripeMethods: ['ensureProduct', 'ensureRecurringPrice', 'ensureOneTimePrice'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const plan = await paidPlan(ctx, 'Sync plan', 2000, 1500)
    await ctx.payvora.catalog.upsertPlanPrice({ planId: plan.id, currency: 'usd', interval: 'week', intervalCount: 2, promotionalAmountCents: 900, listAmountCents: 1200 })
    await ctx.payvora.catalog.syncPlan(plan.id)
    const prices = await ctx.payvora.catalog.listPlanPrices(plan.id)
    ctx.assert.ok(prices.find((price) => price.interval === 'month' && price.stripePriceId))
    ctx.assert.ok(prices.find((price) => price.interval === 'year' && price.stripePriceId))
    ctx.assert.ok(prices.find((price) => price.interval === 'week' && price.intervalCount === 2 && price.stripePriceId))
    ctx.assert.ok((await ctx.payvora.catalog.getPlan(plan.id))?.stripeProductId)
    const pack = await ctx.payvora.catalog.upsertCreditPackage({ slug: ctx.ids.slug('pack'), name: 'Pack', creditsAmount: 50, amountCents: 2500 })
    const syncedPack = await ctx.payvora.catalog.syncCreditPackage(pack.id)
    ctx.assert.ok(syncedPack?.stripeProductId)
    ctx.assert.ok((await ctx.payvora.catalog.listCreditPackagePrices(pack.id)).some((price) => price.stripePriceId))
    const offer = await ctx.payvora.catalog.upsertOneTimePrice({ slug: ctx.ids.slug('once'), name: 'Once', amountCents: 800, creditsGranted: 0 })
    await ctx.payvora.catalog.upsertOneTimeCurrency({ offerId: offer.id, currency: 'eur', amountCents: 700, creditsGranted: 0 })
    const syncedOffer = await ctx.payvora.catalog.syncOneTimePrice(offer.id)
    const amounts = await ctx.payvora.store.listOneTimeAmounts(offer.id)
    ctx.assert.equal(amounts.filter((price) => price.stripePriceId).length, 2)
    ctx.assert.ok(syncedOffer?.stripeProductId)
  },
}
