import { urls } from '../scenario-kit.js'
import type { Scenario, ScenarioContext } from '../types.js'

export const multiCurrency: Scenario = {
  id: 'multi-currency',
  description: 'One price row exists per currency, and an upgrade stays on the subscription currency.',
  features: ['catalog', 'subscriptions'],
  capabilities: ['multiCurrencyCatalog', 'subscriptionCheckout'],
  realStripeMethods: ['updateSubscription', 'retrieveSubscription'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const starter = await plan(ctx, 'starter', 1, 2000, 1500)
    const higher = await plan(ctx, 'higher', 2, 4000, 3000)
    const accountId = ctx.ids.account('currency')
    const starterPrices = await ctx.payvora.catalog.listPlanPrices(starter.id)
    ctx.assert.equal(starterPrices.filter((price) => price.currency === 'usd').length, 2)
    ctx.assert.equal(starterPrices.filter((price) => price.currency === 'eur').length, 2)
    const session = await ctx.payvora.checkout.createSubscription({ accountId, planId: starter.id, billingInterval: 'month', currency: 'usd', ...urls })
    await ctx.act.completeCheckout(session.id)
    const subscribed = await ctx.payvora.accounts.get(accountId)
    await ctx.payvora.subscriptions.change({ accountId, planId: higher.id, billingInterval: 'month', intent: 'upgrade' })
    const account = await ctx.payvora.accounts.get(accountId)
    ctx.assert.equal(account.stripeSubscriptionId, subscribed.stripeSubscriptionId)
    if (!ctx.payvora.stripe || !account.stripeSubscriptionId) {
      throw new Error('The upgraded subscription was not recorded')
    }
    const subscription = await ctx.payvora.stripe.retrieveSubscription(account.stripeSubscriptionId)
    const usd = (await ctx.payvora.catalog.listPlanPrices(higher.id)).find((price) => price.currency === 'usd' && price.interval === 'month')
    ctx.assert.equal(subscription.items.data[0]?.price.id, usd?.stripePriceId)
    ctx.assert.equal(subscription.items.data[0]?.price.currency, 'usd')
  },
}

async function plan(ctx: ScenarioContext, name: string, order: number, monthly: number, yearly: number) {
  const created = await ctx.payvora.catalog.upsertPlan({
    slug: ctx.ids.slug(name),
    name,
    creditsPerPeriod: 0,
    displayOrder: order,
    fullMonthlyListAmountCents: monthly + 1000,
    discountedMonthlyAmountCents: monthly,
    annualDisplayMonthlyAmountCents: yearly,
  })
  await ctx.payvora.catalog.upsertPlanPrice({ planId: created.id, currency: 'eur', interval: 'month', promotionalAmountCents: monthly + 100, listAmountCents: monthly + 1100 })
  await ctx.payvora.catalog.upsertPlanPrice({ planId: created.id, currency: 'eur', interval: 'year', promotionalAmountCents: yearly * 12, listAmountCents: (yearly + 200) * 12 })
  await ctx.payvora.catalog.syncPlan(created.id)
  return created
}
