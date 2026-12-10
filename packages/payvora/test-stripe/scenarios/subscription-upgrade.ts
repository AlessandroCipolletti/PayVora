import { assertCharge, paidPlan, paymentIds, paymentOf, subscribe } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const subscriptionUpgrade: Scenario = {
  id: 'subscription-upgrade',
  description: 'Each proration mode charges the preview total, and a 3DS card returns an action without going past due.',
  features: ['catalog', 'subscriptions', 'credits'],
  capabilities: ['subscriptionUpgrade', 'subscriptionProration', 'inlineThreeDSecure'],
  realStripeMethods: ['updateSubscription', 'previewUpcomingInvoice', 'retrieveSubscription', 'createCoupon'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const starter = await paidPlan(ctx, 'Starter upgrade', 2000, 1500, 10)
    const pro = await paidPlan(ctx, 'Pro upgrade', 5000, 4000, 20)
    const ultra = await paidPlan(ctx, 'Ultra upgrade', 8000, 6000, 30)
    const accountId = ctx.ids.account('upgrade')
    await subscribe(ctx, accountId, starter.id)
    await ctx.act.armAuthentication((await ctx.payvora.accounts.get(accountId))?.stripeSubscriptionId ?? '', true)
    const challenged = await ctx.payvora.subscriptions.change({ accountId, planId: pro.id, billingInterval: 'month', intent: 'upgrade' })
    const held = await ctx.payvora.accounts.get(accountId)
    const attempts = await ctx.payvora.store.listUpgradeAttempts(accountId)
    ctx.assert.equal(challenged.kind, 'requires_action')
    ctx.assert.equal(held?.planId, starter.id)
    ctx.assert.equal(held?.status, 'active')
    ctx.assert.equal(attempts.length, 1)
    ctx.assert.equal(attempts[0]?.failure_code, 'authentication_required')
    ctx.assert.equal(attempts[0]?.resolved_at, null)
    await ctx.act.armAuthentication(held?.stripeSubscriptionId ?? '', false)
    const beforeFull = await paymentIds(ctx, accountId, 'upgrade')
    const full = await ctx.payvora.subscriptions.previewChange({ accountId, planId: pro.id, interval: 'month', prorationMode: 'none' })
    const applied = await ctx.payvora.subscriptions.change({ accountId, planId: pro.id, billingInterval: 'month', intent: 'upgrade', prorationMode: 'none' })
    ctx.assert.equal(applied.kind, 'applied')
    ctx.assert.ok((await ctx.payvora.store.listUpgradeAttempts(accountId)).every((attempt) => attempt.resolved_at))
    const fullPayment = await paymentOf(ctx, accountId, 'upgrade', beforeFull)
    assertCharge(ctx, fullPayment, full.subtotal)
    ctx.assert.equal(fullPayment.totalMinor, full.total)
    const beforeProrated = await paymentIds(ctx, accountId, 'upgrade')
    const prorated = await ctx.payvora.subscriptions.previewChange({ accountId, planId: ultra.id, interval: 'month', prorationMode: 'stripe_proration' })
    const moved = await ctx.payvora.subscriptions.change({ accountId, planId: ultra.id, billingInterval: 'month', intent: 'upgrade', prorationMode: 'stripe_proration' })
    ctx.assert.equal(moved.kind, 'applied')
    const proratedPayment = await paymentOf(ctx, accountId, 'upgrade', beforeProrated)
    ctx.assert.equal(proratedPayment.totalMinor, prorated.total)
    ctx.assert.equal(proratedPayment.taxMinor, prorated.tax)
    ctx.assert.equal(proratedPayment.subtotalMinor, prorated.subtotal)
    ctx.assert.equal(proratedPayment.discountMinor, prorated.discount)
    ctx.assert.equal(proratedPayment.taxStatus, 'not_applicable')
    const beforeCoupon = await paymentIds(ctx, accountId, 'upgrade')
    const yearly = await ctx.payvora.subscriptions.previewChange({ accountId, planId: ultra.id, interval: 'year', prorationMode: 'unspent_credit_coupon' })
    const coupon = await ctx.payvora.subscriptions.change({ accountId, planId: ultra.id, billingInterval: 'year', intent: 'upgrade', prorationMode: 'unspent_credit_coupon' })
    const discounted = await paymentOf(ctx, accountId, 'upgrade', beforeCoupon)
    const subscriptionId = (await ctx.payvora.accounts.get(accountId))?.stripeSubscriptionId ?? ''
    if (!ctx.payvora.stripe) {
      throw new Error('Stripe is not configured')
    }
    const subscription = await ctx.payvora.stripe.retrieveSubscription(subscriptionId)
    ctx.assert.equal(coupon.kind, 'applied')
    ctx.assert.equal((await ctx.payvora.accounts.get(accountId))?.billingInterval, 'year')
    ctx.assert.equal(subscription.items.data[0]?.price.id, (await ctx.payvora.store.listPrices(ultra.id)).find((price) => price.interval === 'year' && price.currency === 'usd')?.stripePriceId)
    ctx.assert.ok((discounted.discountMinor ?? 0) > 0)
    ctx.assert.ok((discounted.totalMinor ?? 0) < yearly.total)
    ctx.assert.equal(discounted.taxStatus, 'not_applicable')
  },
}
