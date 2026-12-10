import type { Scenario } from '../types.js'

export const meterPriceCreate: Scenario = {
  id: 'meter-price-create',
  description: 'A metered plan syncs a billing meter and an overage price.',
  features: ['catalog', 'subscriptions', 'credits', 'metered-overage'],
  capabilities: ['meteredOverage', 'billingMeters', 'overagePrices'],
  realStripeMethods: ['ensureMeter', 'ensureMeteredRecurringPrice'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const plan = await ctx.payvora.catalog.upsertPlan({
      slug: ctx.ids.slug('meter-plan'),
      name: 'Meter plan',
      creditsPerPeriod: 100,
      displayOrder: 2000,
      fullMonthlyListAmountCents: 3000,
      discountedMonthlyAmountCents: 2000,
      annualDisplayMonthlyAmountCents: 1500,
      overageMode: 'metered',
      billingThresholdMinor: 1000000,
    })
    await ctx.payvora.catalog.upsertPlanOveragePrice({ planId: plan.id, currency: 'usd', interval: 'month', unitAmountMinor: 100 })
    const synced = await ctx.payvora.catalog.syncPlan(plan.id)
    ctx.assert.ok(synced?.stripeMeterId)
    ctx.assert.ok(synced?.stripeMeterEventName)
    const prices = await ctx.payvora.store.listPlanOveragePrices(plan.id)
    ctx.assert.ok(prices.some((price) => price.stripePriceId))
  },
}
