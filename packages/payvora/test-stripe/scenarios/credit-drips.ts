import { assertCharge, forAccount, monthLater, paymentOf, urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const creditDrips: Scenario = {
  id: 'credit-drips',
  description: 'An annual plan releases one month of credits at a time, including after the next renewal, and cancellation stops later drips.',
  features: ['catalog', 'subscriptions', 'credits', 'credit-drips'],
  capabilities: ['annualMonthlyDrips', 'creditLots'],
  realStripeMethods: ['cancelSubscription'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    ctx.clock.noteShortestInterval('year')
    const plan = await ctx.payvora.catalog.upsertPlan({
      slug: ctx.ids.slug('drip-plan'),
      name: 'Drip plan',
      creditsPerPeriod: 100,
      displayOrder: 2000,
      fullMonthlyListAmountCents: 3000,
      discountedMonthlyAmountCents: 2000,
      annualDisplayMonthlyAmountCents: 1500,
      annualCreditReleaseMode: 'monthly_drip',
    })
    await ctx.payvora.catalog.syncPlan(plan.id)
    const accountId = ctx.ids.account('drips')
    const session = await ctx.payvora.checkout.createSubscription({ accountId, planId: plan.id, billingInterval: 'year', ...urls })
    await ctx.act.completeCheckout(session.id)
    const started = await ctx.payvora.accounts.get(accountId)
    if (!started?.stripeSubscriptionId) {
      throw new Error('The annual subscription was not started')
    }
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 100)

    const first = ctx.events.waitForEvent('credit.drip_issued', forAccount(accountId), 180000)
    await ctx.advanceClock(monthLater(ctx.clock.now()))
    const issued = await first
    ctx.assert.equal(issued.data?.amount, 100)
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 200)
    const second = ctx.events.waitForEvent('credit.drip_issued', forAccount(accountId), 180000)
    await ctx.advanceClock(monthLater(ctx.clock.now()))
    await second
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 300)
    const previous = await ctx.payvora.store.getActiveCreditDrip(accountId)

    const renewed = ctx.events.waitForEvent('subscription.renewed', forAccount(accountId), 180000)
    await ctx.act.renew(started.stripeSubscriptionId)
    await renewed
    assertCharge(ctx, await paymentOf(ctx, accountId, 'renewal'), 18000)
    const next = await ctx.payvora.store.getActiveCreditDrip(accountId)
    ctx.assert.ok(next && next.id !== previous?.id)
    const before = (await ctx.payvora.credits.getBalance(accountId)).available
    const later = ctx.events.waitForEvent('credit.drip_issued', forAccount(accountId), 180000)
    await ctx.advanceClock(monthLater(ctx.clock.now()))
    await later
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, before + 100)

    await ctx.payvora.subscriptions.cancel({ accountId, mode: 'immediate' })
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 0)
    ctx.assert.equal(await ctx.payvora.store.getActiveCreditDrip(accountId), null)
    await ctx.advanceClock(monthLater(ctx.clock.now()))
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 0)
    ctx.assert.equal(await ctx.payvora.store.getActiveCreditDrip(accountId), null)
  },
}
