import { assertCharge, forAccount, paymentOf, urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const subscriptionCreate: Scenario = {
  id: 'subscription-create',
  description: 'An off-session charge on a saved card starts the subscription, and Checkout keeps the session fields.',
  features: ['catalog', 'subscriptions', 'credits', 'metered-overage', 'discounts', 'trials'],
  capabilities: ['subscriptionCheckout', 'nativeTrials', 'meteredOverage'],
  realStripeMethods: ['createSubscriptionOffSession', 'createCheckoutSession', 'retrieveCheckoutSession'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const accountId = ctx.ids.account('off-session')
    const plan = await ctx.payvora.catalog.upsertPlan({
      slug: ctx.ids.slug('metered'),
      name: 'Metered plan',
      creditsPerPeriod: 100,
      displayOrder: 2,
      fullMonthlyListAmountCents: 3000,
      discountedMonthlyAmountCents: 2000,
      annualDisplayMonthlyAmountCents: 1500,
      overageMode: 'metered',
      billingThresholdMinor: 500,
    })
    await ctx.payvora.catalog.upsertPlanOveragePrice({ planId: plan.id, currency: 'usd', interval: 'month', unitAmountMinor: 100 })
    await ctx.payvora.catalog.syncPlan(plan.id)
    await ctx.payvora.accounts.ensure(accountId)
    await ctx.payvora.accounts.updateSettings({ accountId, overageEnabled: true })
    const session = await ctx.payvora.checkout.createSubscription({
      accountId,
      planId: plan.id,
      billingInterval: 'month',
      trialPeriodDays: 14,
      allowPromotionCodes: true,
      ...urls,
    })
    if (!ctx.payvora.stripe) {
      throw new Error('Stripe is not configured')
    }
    const opened = await ctx.payvora.stripe.retrieveCheckoutSession(session.id)
    const fields = await ctx.act.checkoutFields(session.id)
    const overage = (await ctx.payvora.store.listPlanOveragePrices(plan.id)).find((price) => price.interval === 'month' && price.currency === 'usd')
    ctx.assert.equal(opened.status, 'open')
    ctx.assert.equal(opened.metadata?.kind, 'subscription')
    ctx.assert.equal(opened.metadata?.accountId, accountId)
    ctx.assert.equal(fields.metadata.accountId, accountId)
    ctx.assert.equal(fields.allowPromotionCodes, true)
    ctx.assert.equal(fields.trialPeriodDays, 14)
    ctx.assert.equal(fields.additionalPriceId, overage?.stripePriceId)
    const setup = await ctx.payvora.trials.createSetupIntent({ accountId, targetPlanId: plan.id, targetInterval: 'month' })
    await ctx.act.confirmSetup(setup.setupIntentId)
    await ctx.payvora.trials.start({
      accountId,
      setupIntentId: setup.setupIntentId,
      trialCredits: 5,
      durationHours: 1,
      targetPlanId: plan.id,
      targetInterval: 'month',
    })
    const converted = ctx.events.waitForEvent('trial.converted', forAccount(accountId), 180000)
    await ctx.advanceClock(new Date(ctx.clock.now().getTime() + 2 * 60 * 60 * 1000))
    await converted
    const account = await ctx.payvora.accounts.get(accountId)
    const subscription = await ctx.payvora.stripe.retrieveSubscription(account?.stripeSubscriptionId ?? '')
    const stillOpen = await ctx.payvora.stripe.retrieveCheckoutSession(session.id)
    ctx.assert.equal(account?.status, 'active')
    ctx.assert.equal(account?.planId, plan.id)
    ctx.assert.equal(account?.credits.available, 100)
    ctx.assert.equal(stillOpen.status, 'open')
    ctx.assert.equal(stillOpen.subscription ?? null, null)
    ctx.assert.equal(typeof subscription.default_payment_method, 'string')
    ctx.assert.ok(subscription.default_payment_method)
    ctx.assert.equal(await ctx.act.billingThreshold(subscription.id), 500)
    assertCharge(ctx, await paymentOf(ctx, accountId, 'initial'), 0)
  },
}
