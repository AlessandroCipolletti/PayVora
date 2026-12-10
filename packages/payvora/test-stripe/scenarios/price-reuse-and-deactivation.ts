import { paidPlan } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const priceReuseAndDeactivation: Scenario = {
  id: 'price-reuse-and-deactivation',
  description: 'An unchanged price is reused, and an amount change creates a new price and deactivates the old one.',
  features: ['catalog'],
  capabilities: ['planCatalog', 'catalogSyncAll'],
  realStripeMethods: ['ensureRecurringPrice', 'deactivatePrice'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const plan = await paidPlan(ctx, 'Reuse plan', 2000, 1500)
    const first = monthPrice(await ctx.payvora.catalog.listPlanPrices(plan.id))
    await ctx.payvora.catalog.syncPlan(plan.id)
    const reused = monthPrice(await ctx.payvora.catalog.listPlanPrices(plan.id))
    ctx.assert.equal(reused, first)
    await ctx.payvora.catalog.upsertPlan({
      slug: plan.slug,
      name: plan.name,
      creditsPerPeriod: 0,
      displayOrder: 3000,
      fullMonthlyListAmountCents: 4000,
      discountedMonthlyAmountCents: 3000,
      annualDisplayMonthlyAmountCents: 1500,
    })
    await ctx.payvora.catalog.syncPlan(plan.id)
    const next = monthPrice(await ctx.payvora.catalog.listPlanPrices(plan.id))
    ctx.assert.ok(next && next !== first)
    if (!ctx.payvora.stripe || !first || !next) {
      throw new Error('Stripe prices were not recorded')
    }
    const oldPrice = await ctx.payvora.stripe.retrievePrice(first)
    const newPrice = await ctx.payvora.stripe.retrievePrice(next)
    ctx.assert.ok(oldPrice.lookupKey !== newPrice.lookupKey)
    ctx.assert.equal(await ctx.act.priceActive(first), false)
    ctx.assert.equal(await ctx.act.priceActive(next), true)
  },
}

function monthPrice(prices: Array<{ interval: string; stripePriceId?: string | null }>): string | null {
  return prices.find((price) => price.interval === 'month')?.stripePriceId ?? null
}
