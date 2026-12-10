import { urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const privatePlans: Scenario = {
  id: 'private-plans',
  description: 'A private plan stays out of the public catalog and discovery, and can still be sold to one account.',
  features: ['catalog', 'subscriptions'],
  capabilities: ['privatePlans', 'subscriptionCheckout'],
  realStripeMethods: ['createCheckoutSession'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const hidden = await ctx.payvora.catalog.upsertPlan({
      slug: ctx.ids.slug('private'),
      name: 'Private plan',
      creditsPerPeriod: 0,
      displayOrder: 1,
      fullMonthlyListAmountCents: 3000,
      discountedMonthlyAmountCents: 2000,
      annualDisplayMonthlyAmountCents: 1500,
      visibility: 'private',
    })
    const visible = await ctx.payvora.catalog.upsertPlan({
      slug: ctx.ids.slug('public'),
      name: 'Public plan',
      creditsPerPeriod: 0,
      displayOrder: 2,
      fullMonthlyListAmountCents: 3000,
      discountedMonthlyAmountCents: 2000,
      annualDisplayMonthlyAmountCents: 1500,
    })
    await ctx.payvora.catalog.syncPlan(hidden.id)
    await ctx.payvora.catalog.syncPlan(visible.id)
    const listed = await ctx.payvora.catalog.listPublicPlans()
    ctx.assert.equal(listed.some((plan: { id: string }) => plan.id === hidden.id), false)
    ctx.assert.equal(listed.some((plan: { id: string }) => plan.id === visible.id), true)
    const discovery = await ctx.payvora.discovery.merchantLlms()
    ctx.assert.equal(discovery.includes(hidden.slug), false)
    ctx.assert.equal(discovery.includes(visible.slug), true)
    const session = await ctx.payvora.checkout.createSubscription({ accountId: ctx.ids.account('private'), planId: hidden.id, billingInterval: 'month', ...urls })
    ctx.assert.ok(session.url)
  },
}
