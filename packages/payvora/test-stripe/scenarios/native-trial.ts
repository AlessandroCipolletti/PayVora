import { forAccount, paidPlan, urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const nativeTrial: Scenario = {
  id: 'native-trial',
  description: 'A Checkout trial can spend credits, warns before it ends, and converts after the trial end.',
  features: ['catalog', 'subscriptions', 'credits', 'trials'],
  capabilities: ['nativeTrials'],
  realStripeMethods: ['createCheckoutSession'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    ctx.clock.noteShortestInterval('month')
    const accountId = ctx.ids.account('native')
    const plan = await paidPlan(ctx, 'Native trial', 2000, 1500, 100)
    const session = await ctx.payvora.checkout.createSubscription({ accountId, planId: plan.id, billingInterval: 'month', trialPeriodDays: 14, ...urls })
    await ctx.act.completeCheckout(session.id)
    const started = await ctx.payvora.accounts.get(accountId)
    ctx.assert.equal(started?.status, 'trialing')
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 100)
    await ctx.payvora.credits.tryDebit({ accountId, amount: 1, reason: 'trial-use', idempotencyKey: ctx.ids.idempotency('native-debit') })
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 99)
    const subscriptionId = started?.stripeSubscriptionId
    if (!subscriptionId) {
      throw new Error('Trial subscription was not started')
    }
    const ending = ctx.events.waitForEvent('trial.ending_soon', forAccount(accountId), 15000)
    await ctx.act.trialWillEnd(subscriptionId)
    await ending
    ctx.assert.equal((await ctx.payvora.accounts.get(accountId))?.status, 'trialing')
    await ctx.advanceClock(new Date(ctx.clock.now().getTime() + 15 * 24 * 60 * 60 * 1000))
    await ctx.act.finishNativeTrial(subscriptionId)
    const converted = await ctx.payvora.accounts.get(accountId)
    ctx.assert.equal(converted?.status, 'active')
    ctx.assert.equal(converted?.stripeSubscriptionId, subscriptionId)
  },
}
