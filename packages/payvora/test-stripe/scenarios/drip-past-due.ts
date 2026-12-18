import { forAccount, urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

const YEAR_MS = 370 * 24 * 60 * 60 * 1000

export const dripPastDue: Scenario = {
  id: 'drip-past-due',
  description: 'A monthly drip waits while the subscription is past due, then one drip is released after recovery.',
  features: ['catalog', 'subscriptions', 'credits', 'credit-drips'],
  capabilities: ['annualMonthlyDrips', 'creditLots'],
  realStripeMethods: ['retrieveSubscription'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    ctx.clock.noteShortestInterval('year')
    const plan = await ctx.payvora.catalog.upsertPlan({
      slug: ctx.ids.slug('drip-late'),
      name: 'Drip late',
      creditsPerPeriod: 100,
      displayOrder: 2000,
      fullMonthlyListAmountCents: 3000,
      discountedMonthlyAmountCents: 2000,
      annualDisplayMonthlyAmountCents: 1500,
      annualCreditReleaseMode: 'monthly_drip',
    })
    await ctx.payvora.catalog.syncPlan(plan.id)
    const accountId = ctx.ids.account('drip-late')
    const session = await ctx.payvora.checkout.createSubscription({ accountId, planId: plan.id, billingInterval: 'year', ...urls })
    await ctx.act.completeCheckout(session.id)
    const started = await ctx.payvora.accounts.get(accountId)
    if (!started?.stripeSubscriptionId || !started.stripeCustomerId || !ctx.payvora.stripe) {
      throw new Error('The annual subscription was not started')
    }
    const held = (await ctx.payvora.credits.getBalance(accountId)).available
    ctx.assert.equal(held, 100)
    const pastDue = ctx.events.waitForEvent('subscription.past_due', forAccount(accountId), 180000)
    await ctx.act.armRenewalDecline(started.stripeSubscriptionId)
    const dueAt = new Date(ctx.clock.now().getTime() + YEAR_MS)
    if (ctx.stripeBackend.kind === 'fake') {
      await ctx.act.enterPastDue(started.stripeSubscriptionId)
      await ctx.advanceClock(dueAt)
    } else {
      await ctx.clock.advance(dueAt)
      await ctx.act.collectDeclinedRenewal(started.stripeSubscriptionId)
      await ctx.events.runWorkerOnce()
    }
    await pastDue
    ctx.assert.equal((await ctx.payvora.accounts.get(accountId))?.status, 'past_due')
    ctx.assert.equal((await ctx.payvora.stripe.retrieveSubscription(started.stripeSubscriptionId)).status, 'past_due')
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, held)
    const recovered = ctx.events.waitForEvent('subscription.recovered', forAccount(accountId), 180000)
    await ctx.act.recoverPastDue(started.stripeCustomerId, started.stripeSubscriptionId)
    await recovered
    ctx.assert.equal((await ctx.payvora.accounts.get(accountId))?.status, 'active')
    await ctx.events.runWorkerOnce()
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, held + 100)
  },
}
