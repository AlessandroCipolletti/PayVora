import { completeHostedCheckout, testCardNumber } from '../checkout-browser.js'
import { paidPlan, paymentOf, urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const uiSubscriptionPromo: Scenario = {
  id: 'ui-subscription-promo',
  description: 'Hosted Checkout applies a promotion code and the payment stores the discount.',
  features: ['catalog', 'subscriptions', 'discounts'],
  capabilities: ['subscriptionCheckout', 'discountCodes'],
  realStripeMethods: ['createCheckoutSession', 'createCoupon', 'createPromotionCode'],
  revalidates: [],
  requires: [],
  tier: 'checkout-ui',
  backends: ['stripe'],
  backendsReason: 'Hosted Checkout is a Stripe page.',
  async run(ctx) {
    const code = `P${ctx.runId.replace(/[^A-Za-z0-9]/g, '').slice(-12).toUpperCase()}`
    const discount = await ctx.payvora.discounts.upsert({ code, kind: 'percent', percentOff: 10, duration: 'once', usageMode: 'single_global' })
    if (!discount) {
      throw new Error('The discount was not saved')
    }
    const synced = await ctx.payvora.discounts.sync(discount.id)
    if (!synced?.stripePromotionCodeId) {
      throw new Error('The promotion code was not synced')
    }
    const accountId = ctx.ids.account('ui-promo')
    const plan = await paidPlan(ctx, 'UI promo', 2000, 1500)
    const session = await ctx.payvora.checkout.createSubscription({
      accountId,
      planId: plan.id,
      billingInterval: 'month',
      allowPromotionCodes: true,
      ...urls,
    })
    await completeHostedCheckout(ctx, {
      scenarioId: 'ui-subscription-promo',
      sessionId: session.id,
      url: session.url,
      cardNumber: testCardNumber(ctx.cards.success),
      promotionCode: code,
    }, async () => (await ctx.payvora.accounts.get(accountId))?.status === 'active')
    const payment = await paymentOf(ctx, accountId, 'initial')
    ctx.assert.equal(payment.subtotalMinor, 2000)
    ctx.assert.equal(payment.discountMinor, 200)
    ctx.assert.equal(payment.taxMinor, 0)
    ctx.assert.equal(payment.totalMinor, 1800)
    ctx.assert.equal(payment.taxStatus, 'not_applicable')
  },
}
