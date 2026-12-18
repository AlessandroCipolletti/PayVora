import { codeOf, urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const seatAddonInterval: Scenario = {
  id: 'seat-addon-interval',
  description: 'Raising seats prorates the quantity, and a monthly add-on is rejected on an annual subscription.',
  features: ['catalog', 'subscriptions', 'credits', 'seats', 'addons'],
  capabilities: ['seatSubscriptions', 'recurringAddons'],
  realStripeMethods: ['updateSubscription', 'retrieveSubscription'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const monthly = await ctx.payvora.catalog.upsertPlan({
      slug: ctx.ids.slug('seat-month'),
      name: 'Seat month',
      creditsPerPeriod: 100,
      displayOrder: 2000,
      fullMonthlyListAmountCents: 3000,
      discountedMonthlyAmountCents: 2000,
      annualDisplayMonthlyAmountCents: 1500,
      creditsScaleWithSeats: true,
    })
    await ctx.payvora.catalog.syncPlan(monthly.id)
    const accountId = ctx.ids.account('seat-month')
    const session = await ctx.payvora.checkout.createSubscription({ accountId, planId: monthly.id, billingInterval: 'month', quantity: 2, ...urls })
    await ctx.act.completeCheckout(session.id)
    ctx.clock.noteShortestInterval('month')
    const started = await ctx.payvora.accounts.get(accountId)
    if (!started?.stripeSubscriptionId || !ctx.payvora.stripe) {
      throw new Error('The seat subscription was not started')
    }
    await ctx.payvora.subscriptions.updateSeats({ accountId, quantity: 4, prorationMode: 'stripe_proration' })
    ctx.assert.equal((await ctx.payvora.accounts.get(accountId))?.seatQuantity, 4)
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 400)
    const subscription = await ctx.payvora.stripe.retrieveSubscription(started.stripeSubscriptionId)
    ctx.assert.equal(subscription.items.data[0]?.quantity, 4)

    const annual = await ctx.payvora.catalog.upsertPlan({
      slug: ctx.ids.slug('seat-year'),
      name: 'Seat year',
      creditsPerPeriod: 100,
      displayOrder: 2001,
      fullMonthlyListAmountCents: 3000,
      discountedMonthlyAmountCents: 2000,
      annualDisplayMonthlyAmountCents: 1500,
    })
    await ctx.payvora.catalog.syncPlan(annual.id)
    const yearlyAccount = ctx.ids.account('seat-year')
    const yearly = await ctx.payvora.checkout.createSubscription({ accountId: yearlyAccount, planId: annual.id, billingInterval: 'year', ...urls })
    await ctx.act.completeCheckout(yearly.id)
    const addon = await ctx.payvora.catalog.upsertAddon({ slug: ctx.ids.slug('monthly-addon'), name: 'Monthly', creditsPerPeriod: 10, amountCents: 100, interval: 'month' })
    ctx.assert.equal(await refused(() => ctx.payvora.subscriptions.attachAddon({ accountId: yearlyAccount, addonId: addon.id })), 'INVALID_INPUT')
    ctx.assert.equal(await refused(() => ctx.payvora.checkout.createSubscription({
      accountId: ctx.ids.account('seat-mismatch'),
      planId: annual.id,
      billingInterval: 'year',
      addons: [{ addonId: addon.id }],
      ...urls,
    })), 'INVALID_INPUT')
  },
}

async function refused(run: () => Promise<unknown>): Promise<string> {
  try {
    await run()
    return ''
  } catch (error) {
    return codeOf(error)
  }
}
