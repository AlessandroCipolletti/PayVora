import { suiteAddress } from '../address.js'
import { completeHostedCheckout, testCardNumber } from '../checkout-browser.js'
import { paidPlan, paymentOf, urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

const taxId = '12-3456789'

export const uiSubscriptionTax: Scenario = {
  id: 'ui-subscription-tax',
  description: 'Hosted Checkout collects the suite address and a tax id, and the paid subscription stores the tax.',
  features: ['catalog', 'subscriptions'],
  capabilities: ['subscriptionCheckout', 'automaticTax'],
  realStripeMethods: ['createCheckoutSession', 'listTaxIds'],
  revalidates: [],
  requires: ['tax'],
  tier: 'checkout-ui',
  backends: ['stripe'],
  backendsReason: 'Hosted Checkout is a Stripe page.',
  tax: { mode: 'stripe_tax', defaultTaxBehavior: 'exclusive', defaultTaxCode: 'txcd_10000000' },
  async run(ctx) {
    const accountId = ctx.ids.account('ui-tax')
    const plan = await paidPlan(ctx, 'UI tax', 2000, 1500)
    const session = await ctx.payvora.checkout.createSubscription({ accountId, planId: plan.id, billingInterval: 'month', ...urls })
    await completeHostedCheckout(ctx, {
      scenarioId: 'ui-subscription-tax',
      sessionId: session.id,
      url: session.url,
      cardNumber: testCardNumber(ctx.cards.success),
      taxId,
    }, async () => (await ctx.payvora.accounts.get(accountId))?.status === 'active')
    const account = await ctx.payvora.accounts.get(accountId)
    if (!account?.stripeCustomerId) {
      throw new Error('Customer was not created')
    }
    const address = await ctx.act.customerAddress(account.stripeCustomerId)
    ctx.assert.equal(address.line1, suiteAddress.line1)
    ctx.assert.equal(address.city, suiteAddress.city)
    ctx.assert.equal(address.state, suiteAddress.state)
    ctx.assert.equal(address.postalCode, suiteAddress.postalCode)
    ctx.assert.equal(address.country, suiteAddress.country)
    const ids = await ctx.payvora.accounts.listTaxIds(accountId)
    ctx.assert.ok(ids.some((item) => item.type === 'us_ein' && item.value.replace(/\D/g, '') === '123456789'))
    const payment = await paymentOf(ctx, accountId, 'initial')
    const subtotal = payment.subtotalMinor ?? 0
    const discount = payment.discountMinor ?? 0
    const tax = payment.taxMinor ?? 0
    ctx.assert.equal(payment.taxStatus, 'taxed')
    ctx.assert.equal(payment.taxBehavior, 'exclusive')
    ctx.assert.equal(payment.taxEstimated, false)
    ctx.assert.ok(tax > 0)
    ctx.assert.equal(payment.totalMinor, subtotal - discount + tax)
  },
}
