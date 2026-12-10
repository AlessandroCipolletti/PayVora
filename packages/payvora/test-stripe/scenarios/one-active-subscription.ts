import { paidPlan, rejectionCode, urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const oneActiveSubscription: Scenario = {
  id: 'one-active-subscription',
  description: 'An account with an active subscription cannot open a second subscription Checkout.',
  features: ['catalog', 'subscriptions'],
  capabilities: ['subscriptionCheckout', 'accountCustomerSync'],
  realStripeMethods: ['listOpenCheckoutSessions', 'listActiveSubscriptions'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const accountId = ctx.ids.account('single')
    const plan = await paidPlan(ctx, 'Single plan', 2000, 1500)
    const first = await ctx.payvora.checkout.createSubscription({ accountId, planId: plan.id, billingInterval: 'month', ...urls })
    const replacement = await ctx.payvora.checkout.createSubscription({ accountId, planId: plan.id, billingInterval: 'month', ...urls })
    if (!ctx.payvora.stripe) {
      throw new Error('Stripe is not configured')
    }
    ctx.assert.equal((await ctx.payvora.stripe.retrieveCheckoutSession(first.id)).status, 'expired')
    await ctx.act.completeCheckout(replacement.id)
    const account = await ctx.payvora.accounts.get(accountId)
    ctx.assert.equal((await ctx.payvora.stripe.listActiveSubscriptions(account.stripeCustomerId)).length, 1)
    await ctx.payvora.accounts.transferOwnership({ accountId, email: `buyer+${ctx.runId}@example.com`, name: 'Buyer Example' })
    ctx.assert.equal(await rejectionCode(() => ctx.payvora.checkout.createSubscription({ accountId, planId: plan.id, billingInterval: 'year', ...urls })), 'INVALID_SUBSCRIPTION_CHANGE')
  },
}
