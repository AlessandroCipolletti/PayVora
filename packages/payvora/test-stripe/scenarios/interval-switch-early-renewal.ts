import { assertCharge, paidPlan, paymentIds, paymentOf, subscribe } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const intervalSwitchEarlyRenewal: Scenario = {
  id: 'interval-switch-early-renewal',
  description: 'The same plan can switch month to year, and an early renewal grants another period.',
  features: ['catalog', 'subscriptions', 'credits'],
  capabilities: ['subscriptionUpgrade'],
  realStripeMethods: ['updateSubscription'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const plan = await paidPlan(ctx, 'Switch plan', 2000, 1500, 80)
    const accountId = ctx.ids.account('switch')
    await subscribe(ctx, accountId, plan.id)
    ctx.assert.equal((await ctx.payvora.accounts.get(accountId))?.credits.available, 80)
    const beforeSwitch = await paymentIds(ctx, accountId, 'upgrade')
    const preview = await ctx.payvora.subscriptions.previewChange({ accountId, planId: plan.id, interval: 'year', prorationMode: 'none' })
    const yearly = await ctx.payvora.subscriptions.change({ accountId, planId: plan.id, billingInterval: 'year', intent: 'upgrade' })
    const switched = await paymentOf(ctx, accountId, 'upgrade', beforeSwitch)
    ctx.assert.equal(yearly.kind, 'applied')
    ctx.assert.equal((await ctx.payvora.accounts.get(accountId))?.billingInterval, 'year')
    ctx.assert.equal(switched.totalMinor, preview.total)
    ctx.assert.equal(switched.taxMinor, preview.tax)
    ctx.assert.equal(switched.subtotalMinor, preview.subtotal)
    ctx.assert.equal(switched.discountMinor, preview.discount)
    ctx.assert.equal(switched.taxStatus, 'not_applicable')
    const before = (await ctx.payvora.accounts.get(accountId))?.credits.available ?? 0
    const renewed = await ctx.payvora.subscriptions.renewEarly({ accountId })
    ctx.assert.equal(renewed.kind, 'renewed')
    ctx.assert.ok(((await ctx.payvora.accounts.get(accountId))?.credits.available ?? 0) > before)
    assertCharge(ctx, await paymentOf(ctx, accountId, 'renewal'), 1500 * 12)
    if (!ctx.payvora.stripe) {
      throw new Error('Stripe is not configured')
    }
    const subscription = await ctx.payvora.stripe.retrieveSubscription((await ctx.payvora.accounts.get(accountId))?.stripeSubscriptionId ?? '')
    ctx.assert.equal(subscription.items.data[0]?.price.recurring?.interval, 'year')
  },
}
