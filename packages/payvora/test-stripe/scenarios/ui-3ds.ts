import { completeHostedCheckout, testCardNumber } from '../checkout-browser.js'
import { assertCharge, paidPlan, paymentOf, urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const ui3ds: Scenario = {
  id: 'ui-3ds',
  description: 'Hosted Checkout completes the test 3D Secure challenge and starts the subscription.',
  features: ['catalog', 'subscriptions'],
  capabilities: ['subscriptionCheckout'],
  realStripeMethods: ['createCheckoutSession'],
  revalidates: [],
  requires: [],
  tier: 'checkout-ui',
  backends: ['stripe'],
  backendsReason: 'Hosted Checkout is a Stripe page.',
  async run(ctx) {
    const accountId = ctx.ids.account('ui-3ds')
    const plan = await paidPlan(ctx, 'UI 3ds', 2000, 1500)
    const session = await ctx.payvora.checkout.createSubscription({ accountId, planId: plan.id, billingInterval: 'month', ...urls })
    await completeHostedCheckout(ctx, {
      scenarioId: 'ui-3ds',
      sessionId: session.id,
      url: session.url,
      cardNumber: testCardNumber(ctx.cards.threeDSecure),
      threeDSecure: true,
    }, async () => (await ctx.payvora.accounts.get(accountId))?.status === 'active')
    assertCharge(ctx, await paymentOf(ctx, accountId, 'initial'), 2000)
  },
}