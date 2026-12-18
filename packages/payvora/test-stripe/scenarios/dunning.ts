import { STRIPE_API_VERSION } from '../../dist/stripe/version.js'
import { paidPlan, rejectionCode, subscribe } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const dunning: Scenario = {
  id: 'dunning',
  description: 'A failed renewal goes past due and blocks debits, a new card recovers, and an uncollectible invoice cancels.',
  features: ['catalog', 'subscriptions', 'credits'],
  capabilities: ['pastDueDunning'],
  realStripeMethods: ['listPastDueSubscriptions', 'payLatestOpenInvoice', 'retrieveSubscription'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const plan = await paidPlan(ctx, 'Dunning plan', 2000, 1500, 30)
    const accountId = ctx.ids.account('dunning')
    const started = await subscribe(ctx, accountId, plan.id)
    const subscriptionId = started.stripeSubscriptionId ?? ''
    const stale = await ctx.act.stalePastDue(subscriptionId)
    ctx.assert.equal(await ctx.payvora.store.webhookInboxStatus(stale), 'handled')
    ctx.assert.equal((await ctx.payvora.accounts.get(accountId))?.status, 'active')
    ctx.assert.equal((await ctx.payvora.credits.tryDebit({ accountId, amount: 1, reason: 'stale', idempotencyKey: ctx.ids.idempotency('stale') })).amount, 1)
    await ctx.act.armRenewalDecline(subscriptionId)
    ctx.clock.noteShortestInterval('month')
    const failed = ctx.events.waitForEvent('invoice.payment_failed', (event) => event.type === 'invoice.payment_failed', 180000)
    await ctx.act.renew(subscriptionId)
    await failed
    if (!ctx.payvora.stripe) {
      throw new Error('Stripe is not configured')
    }
    const pastDue = await ctx.payvora.stripe.listPastDueSubscriptions(started.stripeCustomerId ?? '')
    ctx.assert.equal(pastDue.length, 1)
    ctx.assert.equal((await ctx.payvora.accounts.get(accountId))?.status, 'past_due')
    ctx.assert.equal(await rejectionCode(() => ctx.payvora.credits.tryDebit({ accountId, amount: 1, reason: 'past', idempotencyKey: ctx.ids.idempotency('past') })), 'SUBSCRIPTION_PAST_DUE')
    const recovered = ctx.events.waitForEvent('subscription.recovered', (event) => event.type === 'subscription.recovered', 180000)
    await ctx.act.recoverPastDue(started.stripeCustomerId ?? '', subscriptionId)
    await recovered
    ctx.assert.equal((await ctx.payvora.accounts.get(accountId))?.status, 'active')
    ctx.assert.equal((await ctx.payvora.credits.tryDebit({ accountId, amount: 1, reason: 'back', idempotencyKey: ctx.ids.idempotency('back') })).amount, 1)
    const uncollectible = ctx.events.waitForEvent('invoice.uncollectible', (event) => event.type === 'invoice.uncollectible', 180000)
    const posted = await ctx.act.postWebhook({
      id: ctx.ids.idempotency('uncollectible'),
      object: 'event',
      api_version: STRIPE_API_VERSION,
      type: 'invoice.marked_uncollectible',
      data: { object: { id: ctx.ids.idempotency('bad-invoice'), object: 'invoice', subscription: subscriptionId } },
    })
    await uncollectible
    const canceled = await ctx.payvora.accounts.get(accountId)
    ctx.assert.equal(posted.status, 200)
    ctx.assert.equal(canceled?.status, 'canceled')
    ctx.assert.equal(canceled?.creditsBalance, 0)
    ctx.assert.equal((await ctx.payvora.stripe.retrieveSubscription(subscriptionId)).id, subscriptionId)
  },
}
