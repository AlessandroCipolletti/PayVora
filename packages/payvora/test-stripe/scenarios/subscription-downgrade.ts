import { forAccount, paidPlan, subscribe } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const subscriptionDowngrade: Scenario = {
  id: 'subscription-downgrade',
  description: 'A downgrade waits for period end, and release and cancel both clear the schedule.',
  features: ['catalog', 'subscriptions'],
  capabilities: ['scheduledDowngrade', 'stripeSubscriptionSchedules'],
  realStripeMethods: ['createSubscriptionSchedule', 'releaseSubscriptionSchedule'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const high = await paidPlan(ctx, 'High plan', 5000, 4000)
    const low = await paidPlan(ctx, 'Low plan', 2000, 1500)
    const accountId = ctx.ids.account('downgrade')
    await subscribe(ctx, accountId, high.id)
    if (!ctx.payvora.stripe) {
      throw new Error('Stripe is not configured')
    }
    const stripe = ctx.payvora.stripe
    const canceled = await ctx.payvora.subscriptions.change({ accountId, planId: low.id, billingInterval: 'month', intent: 'downgrade' })
    const canceledId = (await ctx.payvora.accounts.get(accountId))?.stripeScheduleId ?? ''
    ctx.assert.equal(canceled.kind, 'scheduled')
    ctx.assert.equal((await ctx.payvora.accounts.get(accountId))?.pendingDowngradePlanId, low.id)
    const canceledEvent = await ctx.act.scheduleEvent(canceledId, 'subscription_schedule.canceled')
    ctx.assert.equal((await ctx.payvora.accounts.get(accountId))?.planId, high.id)
    ctx.assert.equal((await ctx.payvora.accounts.get(accountId))?.pendingDowngradePlanId, null)
    ctx.assert.equal((await ctx.payvora.accounts.get(accountId))?.stripeScheduleId, null)
    ctx.assert.equal(await ctx.payvora.store.webhookInboxStatus(canceledEvent), 'handled')
    ctx.assert.ok((await ctx.act.scheduleStatus(canceledId)) !== 'released')
    await stripe.releaseSubscriptionSchedule(canceledId)
    ctx.assert.equal(await ctx.act.scheduleStatus(canceledId), 'released')
    const released = await ctx.payvora.subscriptions.change({ accountId, planId: low.id, billingInterval: 'month', intent: 'downgrade' })
    const releasedId = (await ctx.payvora.accounts.get(accountId))?.stripeScheduleId ?? ''
    ctx.assert.equal(released.kind, 'scheduled')
    await ctx.payvora.subscriptions.cancelScheduledDowngrade(accountId)
    const releasedEvent = await ctx.act.scheduleEvent(releasedId, 'subscription_schedule.released')
    ctx.assert.equal(await ctx.act.scheduleStatus(releasedId), 'released')
    ctx.assert.equal((await ctx.payvora.accounts.get(accountId))?.planId, high.id)
    ctx.assert.equal((await ctx.payvora.accounts.get(accountId))?.stripeScheduleId, null)
    ctx.assert.equal(await ctx.payvora.store.webhookInboxStatus(releasedEvent), 'handled')
    const scheduled = await ctx.payvora.subscriptions.change({ accountId, planId: low.id, billingInterval: 'month', intent: 'downgrade' })
    const scheduleId = (await ctx.payvora.accounts.get(accountId))?.stripeScheduleId ?? ''
    const periodEnd = Date.parse((await ctx.payvora.accounts.get(accountId))?.currentPeriodEnd ?? '')
    ctx.assert.equal(scheduled.kind, 'scheduled')
    ctx.clock.noteShortestInterval('month')
    const downgraded = ctx.events.waitForEvent('subscription.downgraded', forAccount(accountId), 180000)
    await ctx.advanceClock(new Date(periodEnd + 1000))
    await downgraded
    const finished = await ctx.act.scheduleStatus(scheduleId)
    const completed = await ctx.act.scheduleEvent(scheduleId, 'subscription_schedule.completed')
    const applied = await ctx.payvora.accounts.get(accountId)
    ctx.assert.ok(finished === 'released' || finished === 'completed')
    ctx.assert.equal(applied?.planId, low.id)
    ctx.assert.equal(applied?.pendingDowngradePlanId, null)
    ctx.assert.equal(await ctx.payvora.store.webhookInboxStatus(completed), 'handled')
  },
}
