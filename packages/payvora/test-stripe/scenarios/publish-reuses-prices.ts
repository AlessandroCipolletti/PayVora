import type { Scenario } from '../types.js'

export const publishReusesPrices: Scenario = {
  id: 'publish-reuses-prices',
  description: 'A published catalog reuses Stripe prices whose terms match, including tax behavior, and creates a price only when terms change.',
  features: ['catalog', 'subscriptions', 'catalog-versions'],
  capabilities: ['versionedCatalogs', 'planCatalog'],
  realStripeMethods: ['ensureRecurringPrice', 'deactivatePrice'],
  revalidates: [],
  requires: ['tax'],
  tier: 'api',
  backends: ['fake', 'stripe'],
  tax: { mode: 'stripe_tax', defaultTaxBehavior: 'exclusive' },
  async run(ctx) {
    const plan = await ctx.payvora.catalog.upsertPlan({
      slug: ctx.ids.slug('published'),
      name: 'Published plan',
      creditsPerPeriod: 0,
      displayOrder: 1,
      fullMonthlyListAmountCents: 4000,
      discountedMonthlyAmountCents: 3000,
      annualDisplayMonthlyAmountCents: 2000,
    })
    await ctx.payvora.catalog.syncPlan(plan.id)
    const synced = (await ctx.payvora.catalog.listPlanPrices(plan.id)).find((price: { interval: string }) => price.interval === 'month')
    const draft = await ctx.payvora.catalogs.createDraft({ name: 'August' })
    if (!draft.catalog) {
      throw new Error('Draft catalog was not created')
    }
    await ctx.payvora.catalogs.upsertEntry(draft.catalog.id, prices(plan.id, 3000))
    const published = await ctx.payvora.catalogs.publish(draft.catalog.id)
    const month = (await ctx.payvora.catalogs.resolveForAccount({})).entries[0]?.prices.find((price: { interval: string }) => price.interval === 'month')
    ctx.assert.equal(published?.status, 'published')
    ctx.assert.equal(month?.stripePriceId, synced?.stripePriceId)
    const copy = await ctx.payvora.catalogs.createDraft({ name: 'August copy', fromCatalogId: published!.id })
    if (!copy.catalog) {
      throw new Error('Copied catalog was not created')
    }
    const again = await ctx.payvora.catalogs.publish(copy.catalog.id)
    ctx.assert.equal(again?.configHash, published?.configHash)
    const changed = await ctx.payvora.catalogs.createDraft({ name: 'Inclusive' })
    if (!changed.catalog) {
      throw new Error('Changed catalog was not created')
    }
    const inclusive = prices(plan.id, 3000)
    inclusive.prices = inclusive.prices.map((price) => ({ ...price, taxBehavior: 'inclusive' as const }))
    await ctx.payvora.catalogs.upsertEntry(changed.catalog.id, inclusive)
    const next = await ctx.payvora.catalogs.publish(changed.catalog.id)
    const nextMonth = (await ctx.payvora.catalogs.resolveForAccount({})).entries[0]?.prices.find((price: { interval: string }) => price.interval === 'month')
    ctx.assert.ok(next?.configHash && next.configHash !== published?.configHash)
    ctx.assert.ok(nextMonth?.stripePriceId && nextMonth.stripePriceId !== month?.stripePriceId)
  },
}

function prices(planId: string, monthly: number) {
  return {
    planId,
    creditsPerPeriod: 0,
    prices: [
      { currency: 'usd', interval: 'year' as const, promotionalAmountCents: monthly * 10, listAmountCents: monthly * 12 },
      { currency: 'usd', interval: 'month' as const, promotionalAmountCents: monthly, listAmountCents: monthly + 1000 },
    ],
  }
}
