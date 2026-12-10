import { urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const subscribersStayOnEntry: Scenario = {
  id: 'subscribers-stay-on-entry',
  description: 'Existing subscribers stay on their entry after a new default, and an overlay then a cohort resolve in that order.',
  features: ['catalog', 'subscriptions', 'catalog-versions', 'credits'],
  capabilities: ['versionedCatalogs', 'subscriptionCheckout'],
  realStripeMethods: ['createCheckoutSession'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const plan = await ctx.payvora.catalog.upsertPlan({
      slug: ctx.ids.slug('grandfather'),
      name: 'Grandfather plan',
      creditsPerPeriod: 100,
      displayOrder: 1,
      fullMonthlyListAmountCents: 4000,
      discountedMonthlyAmountCents: 3000,
      annualDisplayMonthlyAmountCents: 2000,
    })
    await ctx.payvora.catalog.syncPlan(plan.id)
    const first = await ctx.payvora.catalogs.createDraft({ name: 'v1' })
    if (!first.catalog) {
      throw new Error('Draft catalog was not created')
    }
    await ctx.payvora.catalogs.upsertEntry(first.catalog.id, entry(plan.id, 80, 3000))
    const published = await ctx.payvora.catalogs.publish(first.catalog.id)
    const accountId = ctx.ids.account('grandfather')
    const session = await ctx.payvora.checkout.createSubscription({ accountId, planId: plan.id, billingInterval: 'month', ...urls })
    await ctx.act.completeCheckout(session.id)
    const bound = await ctx.payvora.accounts.get(accountId)
    ctx.assert.equal(bound.catalogId, published?.id)
    ctx.assert.equal(bound.credits.available, 80)
    const next = await ctx.payvora.catalogs.createDraft({ name: 'v2' })
    if (!next.catalog) {
      throw new Error('Replacement catalog was not created')
    }
    await ctx.payvora.catalogs.upsertEntry(next.catalog.id, entry(plan.id, 5, 5000))
    await ctx.payvora.catalogs.publish(next.catalog.id)
    const still = await ctx.payvora.accounts.get(accountId)
    ctx.assert.equal(still.catalogEntryId, bound.catalogEntryId)
    ctx.clock.noteShortestInterval('month')
    await ctx.act.renew(bound.stripeSubscriptionId)
    ctx.assert.equal((await ctx.payvora.accounts.get(accountId)).credits.available, 160)
    ctx.assert.equal((await ctx.payvora.catalogs.resolveForAccount({ accountId })).source, 'bound')
    const start = ctx.clock.now().toISOString()
    const end = new Date(ctx.clock.now().getTime() + 2 * 24 * 60 * 60 * 1000).toISOString()
    const overlay = await ctx.payvora.catalogs.createDraft({ name: 'Overlay', isOverlay: true, overlayStartsAt: start, overlayEndsAt: end })
    if (!overlay.catalog) {
      throw new Error('Overlay catalog was not created')
    }
    await ctx.payvora.catalogs.upsertEntry(overlay.catalog.id, entry(plan.id, 40, 1500))
    const live = await ctx.payvora.catalogs.publish(overlay.catalog.id)
    ctx.assert.equal((await ctx.payvora.catalogs.resolveForAccount({ accountId })).source, 'overlay')
    ctx.assert.equal((await ctx.payvora.accounts.get(accountId)).credits.available, 160)
    await ctx.advanceClock(new Date(ctx.clock.now().getTime() + 3 * 24 * 60 * 60 * 1000))
    ctx.assert.equal((await ctx.payvora.catalogs.resolveForAccount({ accountId })).source, 'bound')
    ctx.assert.equal((await ctx.payvora.catalogs.resolveForAccount({ accountId, cohortCatalogId: live!.id })).source, 'cohort')
    ctx.assert.equal((await ctx.payvora.catalogs.resolveForAccount({ cohortCatalogId: published!.id })).catalog?.id, published?.id)
  },
}

function entry(planId: string, credits: number, monthly: number) {
  return {
    planId,
    creditsPerPeriod: credits,
    prices: [
      { currency: 'usd', interval: 'year' as const, promotionalAmountCents: monthly * 10, listAmountCents: monthly * 12 },
      { currency: 'usd', interval: 'month' as const, promotionalAmountCents: monthly, listAmountCents: monthly + 1000 },
    ],
  }
}
