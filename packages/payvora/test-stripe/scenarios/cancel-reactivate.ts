import { forAccount, paidPlan, postJson, subscribe } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const cancelReactivate: Scenario = {
  id: 'cancel-reactivate',
  description: 'Cancel at period end stores the reason, reactivate clears it, and an immediate cancel ends the subscription.',
  features: ['catalog', 'subscriptions', 'credits'],
  capabilities: ['directSubscriptionCancel'],
  realStripeMethods: ['cancelSubscription', 'updateSubscription'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const plan = await paidPlan(ctx, 'Cancel plan', 2000, 1500, 25)
    const accountId = ctx.ids.account('cancel')
    const started = await subscribe(ctx, accountId, plan.id)
    if (!ctx.payvora.stripe) {
      throw new Error('Stripe is not configured')
    }
    const scheduledEvent = ctx.events.waitForEvent('subscription.cancel_scheduled', forAccount(accountId), 15000)
    const scheduled = await postJson(ctx, '/v1/subscriptions/cancel', accountId, { mode: 'at_period_end', reasonCode: 'too_expensive', customReason: 'Later' })
    await scheduledEvent
    const scheduledStripe = await ctx.payvora.stripe.retrieveSubscription(started.stripeSubscriptionId ?? '')
    ctx.assert.equal(scheduled.status, 200)
    ctx.assert.equal(scheduled.json?.cancelAtPeriodEnd, true)
    ctx.assert.equal(scheduled.json?.canceledReasonCode, 'too_expensive')
    ctx.assert.equal(scheduled.json?.canceledCustomReason, 'Later')
    ctx.assert.equal(scheduledStripe.cancel_at_period_end, true)
    const reactivatedEvent = ctx.events.waitForEvent('subscription.reactivated', forAccount(accountId), 15000)
    const reactivated = await postJson(ctx, '/v1/subscriptions/reactivate', accountId)
    await reactivatedEvent
    const reactivatedStripe = await ctx.payvora.stripe.retrieveSubscription(started.stripeSubscriptionId ?? '')
    ctx.assert.equal(reactivated.status, 200)
    ctx.assert.equal(reactivated.json?.cancelAtPeriodEnd, false)
    ctx.assert.equal(reactivated.json?.canceledReasonCode, null)
    ctx.assert.equal(reactivated.json?.canceledCustomReason, null)
    ctx.assert.equal(reactivatedStripe.cancel_at_period_end, false)
    const ended = ctx.events.waitForEvent('subscription.canceled', forAccount(accountId), 15000)
    const immediate = await ctx.payvora.subscriptions.cancel({ accountId, mode: 'immediate', reasonCode: 'admin' })
    await ended
    ctx.assert.equal(immediate?.status, 'canceled')
    ctx.assert.equal(immediate?.canceledReasonCode, 'admin')
    ctx.assert.equal(immediate?.creditsBalance, 0)
    const otherId = ctx.ids.account('cancel-webhook')
    const other = await subscribe(ctx, otherId, plan.id)
    const deletedEvent = ctx.events.waitForEvent('subscription.canceled', forAccount(otherId), 15000)
    const deleted = await ctx.act.subscriptionEvent(other.stripeSubscriptionId ?? '', 'customer.subscription.deleted')
    await deletedEvent
    const removed = await ctx.payvora.accounts.get(otherId)
    ctx.assert.equal(removed?.status, 'canceled')
    ctx.assert.equal(removed?.creditsBalance, 0)
    ctx.assert.equal(await ctx.payvora.store.webhookInboxStatus(deleted), 'handled')
  },
}
