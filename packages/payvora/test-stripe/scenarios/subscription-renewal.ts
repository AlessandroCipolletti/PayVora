import { assertCharge, assertInvoiceEvent, forAccount, paidPlan, paymentOf, subscribe } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const subscriptionRenewal: Scenario = {
  id: 'subscription-renewal',
  description: 'A renewal records the invoice. Plan credits roll, and a plan with no credits writes no lot.',
  features: ['catalog', 'subscriptions', 'credits'],
  capabilities: ['subscriptionCheckout', 'creditRollover'],
  realStripeMethods: ['createCheckoutSession'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const plan = await paidPlan(ctx, 'Renew plan', 2000, 1500, 100)
    const empty = await paidPlan(ctx, 'Empty plan', 2000, 1500, 0)
    const accountId = ctx.ids.account('renew')
    const emptyId = ctx.ids.account('renew-empty')
    const started = await subscribe(ctx, accountId, plan.id)
    await subscribe(ctx, emptyId, empty.id)
    ctx.clock.noteShortestInterval('month')
    const paid = ctx.events.waitForEvent('invoice.paid', forAccount(accountId), 180000)
    const renewed = ctx.events.waitForEvent('subscription.renewed', forAccount(accountId), 180000)
    await ctx.act.renew(started.stripeSubscriptionId ?? '')
    const paidEvent = await paid
    await renewed
    const renewal = await paymentOf(ctx, accountId, 'renewal')
    const rolled = await ctx.payvora.accounts.get(accountId)
    assertInvoiceEvent(ctx, paidEvent, 2000)
    assertCharge(ctx, renewal, 2000)
    ctx.assert.equal(rolled?.credits.available, 200)
    ctx.assert.equal(rolled?.credits.byBucket.rollover, 100)
    ctx.assert.equal(rolled?.credits.byBucket.plan, 100)
    const emptyAccount = await ctx.payvora.accounts.get(emptyId)
    const emptyPaid = ctx.events.waitForEvent('invoice.paid', forAccount(emptyId), 180000)
    await ctx.act.renew(emptyAccount?.stripeSubscriptionId ?? '')
    assertInvoiceEvent(ctx, await emptyPaid, 2000)
    const quiet = await ctx.payvora.accounts.get(emptyId)
    ctx.assert.equal(quiet?.credits.available, 0)
    ctx.assert.equal(quiet?.credits.lots.length, 0)
    assertCharge(ctx, await paymentOf(ctx, emptyId, 'renewal'), 2000)
  },
}
