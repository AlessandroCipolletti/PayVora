import { assertCharge, forAccount, paidPlan, paymentOf, postJson, rejectionCode, subscribe } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const pauseResume: Scenario = {
  id: 'pause-resume',
  description: 'A pause holds one cycle, then resume bills and clears it.',
  features: ['catalog', 'subscriptions', 'credits'],
  capabilities: ['subscriptionPause'],
  realStripeMethods: ['updateSubscription', 'voidOpenInvoices'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const plan = await paidPlan(ctx, 'Pause plan', 2000, 1500, 40)
    const accountId = ctx.ids.account('pause')
    const started = await subscribe(ctx, accountId, plan.id)
    if (!ctx.payvora.stripe) {
      throw new Error('Stripe is not configured')
    }
    const pausedEvent = ctx.events.waitForEvent('subscription.paused', forAccount(accountId), 180000)
    const paused = await postJson(ctx, '/v1/subscriptions/pause', accountId, { cycles: 1 })
    await pausedEvent
    const updated = await ctx.act.subscriptionEvent(started.stripeSubscriptionId ?? '', 'customer.subscription.updated')
    const held = await ctx.payvora.stripe.retrieveSubscription(started.stripeSubscriptionId ?? '')
    ctx.assert.equal(paused.status, 200)
    ctx.assert.ok(paused.json?.pauseStartsAt)
    ctx.assert.equal(held.pause_collection?.behavior, 'void')
    ctx.assert.ok(held.pause_collection?.resumes_at)
    ctx.assert.equal(await ctx.payvora.store.webhookInboxStatus(updated), 'handled')
    const start = Date.parse(String(paused.json?.pauseStartsAt))
    ctx.clock.noteShortestInterval('month')
    await ctx.advanceClock(new Date(start + 1000))
    ctx.assert.equal(await rejectionCode(() => ctx.payvora.credits.tryDebit({ accountId, amount: 1, reason: 'paused', idempotencyKey: ctx.ids.idempotency('paused') })), 'SUBSCRIPTION_PAUSED')
    const resumedEvent = ctx.events.waitForEvent('subscription.resumed', forAccount(accountId), 180000)
    const resumed = await ctx.payvora.subscriptions.resume({ accountId })
    await resumedEvent
    const account = await ctx.payvora.accounts.get(accountId)
    const cleared = await ctx.payvora.stripe.retrieveSubscription(started.stripeSubscriptionId ?? '')
    ctx.assert.equal(resumed.kind, 'billed')
    ctx.assert.equal(account?.pauseStartsAt, null)
    ctx.assert.equal(account?.status, 'active')
    ctx.assert.equal(cleared.pause_collection ?? null, null)
    assertCharge(ctx, await paymentOf(ctx, accountId, 'renewal'), 2000)
    ctx.assert.equal((await ctx.payvora.credits.tryDebit({ accountId, amount: 1, reason: 'after', idempotencyKey: ctx.ids.idempotency('after') })).amount, 1)
  },
}
