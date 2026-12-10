import { completeHostedCheckout, testCardNumber } from '../checkout-browser.js'
import { paidPlan, urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const uiSubscriptionTrial: Scenario = {
  id: 'ui-subscription-trial',
  description: 'Hosted Checkout starts a native trial and the account can spend the trial credits.',
  features: ['catalog', 'subscriptions', 'credits', 'trials'],
  capabilities: ['subscriptionCheckout', 'nativeTrials'],
  realStripeMethods: ['createCheckoutSession'],
  revalidates: [],
  requires: [],
  tier: 'checkout-ui',
  backends: ['stripe'],
  backendsReason: 'Hosted Checkout is a Stripe page.',
  async run(ctx) {
    const accountId = ctx.ids.account('ui-trial')
    const plan = await paidPlan(ctx, 'UI trial', 2000, 1500, 100)
    const session = await ctx.payvora.checkout.createSubscription({
      accountId,
      planId: plan.id,
      billingInterval: 'month',
      trialPeriodDays: 14,
      ...urls,
    })
    await completeHostedCheckout(ctx, {
      scenarioId: 'ui-subscription-trial',
      sessionId: session.id,
      url: session.url,
      cardNumber: testCardNumber(ctx.cards.success),
    }, async () => (await ctx.payvora.accounts.get(accountId))?.status === 'trialing')
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 100)
    await ctx.payvora.credits.tryDebit({ accountId, amount: 1, reason: 'ui-trial', idempotencyKey: ctx.ids.idempotency('ui-trial') })
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 99)
  },
}
