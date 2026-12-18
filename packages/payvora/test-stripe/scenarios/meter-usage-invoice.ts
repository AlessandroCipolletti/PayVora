import { assertCharge, paymentOf, urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const meterUsageInvoice: Scenario = {
  id: 'meter-usage-invoice',
  description: 'Usage past the included credits is sent to the meter and appears on the renewal invoice.',
  features: ['catalog', 'subscriptions', 'credits', 'metered-overage'],
  capabilities: ['meteredOverage', 'billingMeters'],
  realStripeMethods: ['recordMeterEvent'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const plan = await ctx.payvora.catalog.upsertPlan({
      slug: ctx.ids.slug('usage-plan'),
      name: 'Usage plan',
      creditsPerPeriod: 100,
      displayOrder: 2000,
      fullMonthlyListAmountCents: 3000,
      discountedMonthlyAmountCents: 2000,
      annualDisplayMonthlyAmountCents: 1500,
      overageMode: 'metered',
      billingThresholdMinor: 1000000,
    })
    await ctx.payvora.catalog.upsertPlanOveragePrice({ planId: plan.id, currency: 'usd', interval: 'month', unitAmountMinor: 100 })
    const synced = await ctx.payvora.catalog.syncPlan(plan.id)
    const overage = (await ctx.payvora.store.listPlanOveragePrices(plan.id)).find((price) => price.stripePriceId)
    if (!synced?.stripeMeterId || !synced.stripeMeterEventName || !overage?.stripePriceId) {
      throw new Error('The metered price was not synced')
    }
    const shape = await ctx.act.meteredPrice(overage.stripePriceId)
    ctx.assert.equal(shape.metered, true)
    ctx.assert.equal(shape.meterId, synced.stripeMeterId)
    const accountId = ctx.ids.account('usage')
    await ctx.payvora.accounts.ensure(accountId)
    await ctx.payvora.accounts.updateSettings({ accountId, overageEnabled: true })
    const session = await ctx.payvora.checkout.createSubscription({ accountId, planId: plan.id, billingInterval: 'month', ...urls })
    await ctx.act.completeCheckout(session.id)
    const started = await ctx.payvora.accounts.get(accountId)
    if (!started?.stripeSubscriptionId || !started.stripeCustomerId) {
      throw new Error('The metered subscription was not started')
    }
    ctx.clock.noteShortestInterval('month')
    ctx.assert.equal(await ctx.act.billingThreshold(started.stripeSubscriptionId), 1000000)
    const usageKey = ctx.ids.idempotency('usage')
    const debit = await ctx.payvora.credits.tryDebit({ accountId, amount: 104, reason: 'use', idempotencyKey: usageKey })
    ctx.assert.equal(debit.kind, 'metered_debit')
    const replay = await ctx.payvora.credits.tryDebit({ accountId, amount: 104, reason: 'use', idempotencyKey: usageKey })
    ctx.assert.equal(replay.kind, 'metered_debit')
    ctx.assert.equal((await ctx.payvora.accounts.get(accountId))?.meteredOverageCredits, 4)
    const events = await ctx.act.meterEvents(started.stripeCustomerId)
    if (ctx.stripeBackend.kind === 'fake') {
      ctx.assert.equal(events.filter((event) => event.value === 4).length, 1)
    }
    ctx.assert.equal(await ctx.act.meterSummary(synced.stripeMeterId, started.stripeCustomerId, synced.stripeMeterEventName, ctx.clock.now()), 4)
    await ctx.act.renew(started.stripeSubscriptionId)
    let renewal = await paymentOf(ctx, accountId, 'renewal')
    const deadline = Date.now() + 15000
    while (renewal.subtotalMinor !== 2400 && ctx.stripeBackend.kind === 'stripe' && Date.now() < deadline) {
      await ctx.events.deliverPendingEvents()
      await new Promise((resolve) => setTimeout(resolve, 1000))
      renewal = await paymentOf(ctx, accountId, 'renewal')
    }
    assertCharge(ctx, renewal, 2400)
    ctx.assert.equal((await ctx.payvora.accounts.get(accountId))?.meteredOverageCredits, 0)
  },
}
