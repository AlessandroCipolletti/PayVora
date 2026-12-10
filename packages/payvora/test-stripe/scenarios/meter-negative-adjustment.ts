import { urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const meterNegativeAdjustment: Scenario = {
  id: 'meter-negative-adjustment',
  description: 'A plan swap and an immediate cancel send a negative meter adjustment for usage that has not been billed.',
  features: ['catalog', 'subscriptions', 'credits', 'metered-overage'],
  capabilities: ['meteredOverage', 'billingMeters'],
  realStripeMethods: ['cancelSubscription', 'updateSubscription'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const plan = await ctx.payvora.catalog.upsertPlan({
      slug: ctx.ids.slug('adjust-plan'),
      name: 'Adjust plan',
      creditsPerPeriod: 100,
      displayOrder: 2000,
      fullMonthlyListAmountCents: 3000,
      discountedMonthlyAmountCents: 2000,
      annualDisplayMonthlyAmountCents: 1500,
      overageMode: 'metered',
      billingThresholdMinor: 1000000,
    })
    const higher = await ctx.payvora.catalog.upsertPlan({
      slug: ctx.ids.slug('adjust-higher'),
      name: 'Adjust higher',
      creditsPerPeriod: 200,
      displayOrder: 4000,
      fullMonthlyListAmountCents: 5000,
      discountedMonthlyAmountCents: 4000,
      annualDisplayMonthlyAmountCents: 3000,
      overageMode: 'metered',
      billingThresholdMinor: 1000000,
    })
    await ctx.payvora.catalog.upsertPlanOveragePrice({ planId: plan.id, currency: 'usd', interval: 'month', unitAmountMinor: 100 })
    await ctx.payvora.catalog.upsertPlanOveragePrice({ planId: higher.id, currency: 'usd', interval: 'month', unitAmountMinor: 80 })
    await ctx.payvora.catalog.syncPlan(plan.id)
    await ctx.payvora.catalog.syncPlan(higher.id)
    const accountId = ctx.ids.account('adjust')
    await ctx.payvora.accounts.ensure(accountId)
    await ctx.payvora.accounts.updateSettings({ accountId, overageEnabled: true })
    const session = await ctx.payvora.checkout.createSubscription({ accountId, planId: plan.id, billingInterval: 'month', ...urls })
    await ctx.act.completeCheckout(session.id)
    const started = await ctx.payvora.accounts.get(accountId)
    if (!started?.stripeSubscriptionId || !started.stripeCustomerId) {
      throw new Error('The metered subscription was not started')
    }
    await ctx.payvora.credits.tryDebit({ accountId, amount: 104, reason: 'use', idempotencyKey: ctx.ids.idempotency('adjust-1') })
    await ctx.act.armAuthentication(started.stripeSubscriptionId, true)
    const blocked = await ctx.payvora.subscriptions.change({ accountId, planId: higher.id, billingInterval: 'month', intent: 'upgrade' })
    ctx.assert.equal(blocked.kind, 'requires_action')
    ctx.assert.equal((await ctx.payvora.accounts.get(accountId))?.meteredOverageCredits, 4)
    await ctx.act.armAuthentication(started.stripeSubscriptionId, false)
    const changed = await ctx.payvora.subscriptions.change({ accountId, planId: higher.id, billingInterval: 'month', intent: 'upgrade' })
    ctx.assert.equal(changed.kind, 'applied')
    ctx.assert.equal((await ctx.payvora.accounts.get(accountId))?.meteredOverageCredits, 0)
    if (ctx.stripeBackend.kind === 'fake') {
      const swapped = await ctx.act.meterEvents(started.stripeCustomerId)
      ctx.assert.ok(swapped.some((event) => event.value === -4 && event.identifier.startsWith('meter-reset:')))
    }
    await ctx.payvora.credits.tryDebit({ accountId, amount: 10000, reason: 'use', idempotencyKey: ctx.ids.idempotency('adjust-2') })
    const unbilled = (await ctx.payvora.accounts.get(accountId))?.meteredOverageCredits ?? 0
    ctx.assert.ok(unbilled > 0)
    await ctx.payvora.subscriptions.cancel({ accountId, mode: 'immediate' })
    ctx.assert.equal((await ctx.payvora.accounts.get(accountId))?.meteredOverageCredits, 0)
    if (ctx.stripeBackend.kind === 'fake') {
      const canceled = await ctx.act.meterEvents(started.stripeCustomerId)
      ctx.assert.ok(canceled.some((event) => event.value === -unbilled && event.identifier.startsWith('meter-reset:')))
    }
  },
}
