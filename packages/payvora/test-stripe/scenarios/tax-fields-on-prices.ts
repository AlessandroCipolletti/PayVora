import type { Scenario } from '../types.js'

export const taxFieldsOnPrices: Scenario = {
  id: 'tax-fields-on-prices',
  description: 'A price created without a tax behavior reads unspecified, and a behavior change creates a new price.',
  features: ['catalog'],
  capabilities: ['planCatalog', 'doctor'],
  realStripeMethods: ['retrievePrice', 'ensureProduct', 'ensureRecurringPrice'],
  revalidates: ['tax_behavior: unspecified'],
  requires: ['tax'],
  tier: 'api',
  backends: ['fake', 'stripe'],
  tax: { mode: 'stripe_tax', defaultTaxBehavior: 'exclusive' },
  async run(ctx) {
    const plan = await ctx.payvora.catalog.upsertPlan({
      slug: ctx.ids.slug('taxed'),
      name: 'Taxed plan',
      creditsPerPeriod: 0,
      displayOrder: 1,
      fullMonthlyListAmountCents: 3000,
      discountedMonthlyAmountCents: 2000,
      annualDisplayMonthlyAmountCents: 1500,
      taxCode: 'txcd_10000000',
    })
    await ctx.payvora.catalog.syncPlan(plan.id)
    const month = (await ctx.payvora.catalog.listPlanPrices(plan.id)).find((price) => price.interval === 'month')
    const productId = (await ctx.payvora.catalog.getPlan(plan.id))?.stripeProductId
    if (!ctx.payvora.stripe || !month?.id || !productId) {
      throw new Error('The synced price was not recorded')
    }
    const bare = await ctx.payvora.stripe.ensureRecurringPrice({
      productId,
      unitAmount: month.promotionalAmountCents,
      currency: month.currency,
      interval: 'month',
      lookupKey: `${plan.id}:unspecified`,
    })
    await ctx.payvora.store.markPriceSynced(month.id, bare.id, month.promotionalAmountCents)
    ctx.assert.equal((await ctx.payvora.stripe.retrievePrice(bare.id)).taxBehavior, 'unspecified')
    ctx.assert.equal(await ctx.act.productTaxCode(productId), 'txcd_10000000')
    const report = await ctx.payvora.doctor() as { checks: Array<{ id: string; level?: string }> }
    ctx.assert.equal(report.checks.find((check) => check.id === 'tax_prices')?.level, 'warn')
    await ctx.payvora.catalog.upsertPlanPrice({ planId: plan.id, currency: 'usd', interval: 'month', promotionalAmountCents: 2000, listAmountCents: 3000, taxBehavior: 'inclusive' })
    await ctx.payvora.catalog.syncPlan(plan.id)
    const next = (await ctx.payvora.catalog.listPlanPrices(plan.id)).find((price) => price.interval === 'month')
    if (!next?.stripePriceId || next.stripePriceId === bare.id) {
      throw new Error('A tax behavior change did not create a new price')
    }
    ctx.assert.equal((await ctx.payvora.stripe.retrievePrice(next.stripePriceId)).taxBehavior, 'inclusive')
  },
}
