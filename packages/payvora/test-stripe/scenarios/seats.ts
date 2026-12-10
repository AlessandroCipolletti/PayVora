import { forAccount, invoiceWithTotal, paymentOf, urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const seats: Scenario = {
  id: 'seats',
  description: 'Raising seats grants the extra credits and prorates, lowering seats keeps the balance, and the renewal invoice bills the seat quantity.',
  features: ['catalog', 'subscriptions', 'credits', 'seats'],
  capabilities: ['seatSubscriptions', 'creditLedger'],
  realStripeMethods: ['updateSubscription'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const plan = await ctx.payvora.catalog.upsertPlan({
      slug: ctx.ids.slug('seat-plan'),
      name: 'Seat plan',
      creditsPerPeriod: 100,
      displayOrder: 2000,
      fullMonthlyListAmountCents: 3000,
      discountedMonthlyAmountCents: 2000,
      annualDisplayMonthlyAmountCents: 1500,
      creditsScaleWithSeats: true,
    })
    await ctx.payvora.catalog.syncPlan(plan.id)
    const accountId = ctx.ids.account('seats')
    const session = await ctx.payvora.checkout.createSubscription({ accountId, planId: plan.id, billingInterval: 'month', quantity: 2, ...urls })
    await ctx.act.completeCheckout(session.id)
    const started = await ctx.payvora.accounts.get(accountId)
    if (!started?.stripeSubscriptionId) {
      throw new Error('The seat subscription was not started')
    }
    ctx.clock.noteShortestInterval('month')
    ctx.assert.equal(started.seatQuantity, 2)
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 200)
    const raised = ctx.events.waitForEvent('subscription.seats_updated', forAccount(accountId), 15000)
    await ctx.payvora.subscriptions.updateSeats({ accountId, quantity: 4, prorationMode: 'stripe_proration' })
    const raisedEvent = await raised
    ctx.assert.equal(raisedEvent.data?.quantity, 4)
    ctx.assert.equal(raisedEvent.data?.previousQuantity, 2)
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 400)
    await invoiceWithTotal(ctx, accountId, 4000)
    await ctx.payvora.subscriptions.updateSeats({ accountId, quantity: 3, prorationMode: 'stripe_proration' })
    ctx.assert.equal((await ctx.payvora.accounts.get(accountId))?.seatQuantity, 3)
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 400)
    await invoiceWithTotal(ctx, accountId, 0)
    if (!ctx.payvora.stripe) {
      throw new Error('Stripe is not configured')
    }
    const subscription = await ctx.payvora.stripe.retrieveSubscription(started.stripeSubscriptionId)
    ctx.assert.equal(subscription.items.data[0]?.quantity, 3)
    await ctx.act.renew(started.stripeSubscriptionId)
    const renewal = await paymentOf(ctx, accountId, 'renewal')
    ctx.assert.equal(renewal.subtotalMinor, 6000)
    ctx.assert.equal(renewal.discountMinor, 0)
    ctx.assert.equal(renewal.taxMinor, 0)
    ctx.assert.equal(renewal.totalMinor, 6000)
    ctx.assert.equal(renewal.taxStatus, 'not_applicable')
  },
}
