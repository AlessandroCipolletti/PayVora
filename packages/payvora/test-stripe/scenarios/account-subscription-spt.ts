import { assertCharge, forAccount, paidPlan, paymentOf, rejectionCode, stripeTokenExpiry } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const accountSubscriptionSpt: Scenario = {
  id: 'account-subscription-spt',
  description: 'Pay the first subscription period with a Shared Payment Token, verify trial_end prevents double-billing, and renew via test clock.',
  features: ['catalog', 'subscriptions', 'credits', 'account-purchases', 'agent-payments'],
  capabilities: ['accountSubscriptionSpt'],
  realStripeMethods: ['verifySpt', 'confirmSptPayment', 'createSubscriptionFromCharge', 'retrieveSubscription'],
  revalidates: [],
  requires: ['spt-access'],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    ctx.clock.noteShortestInterval('month')
    const plan = await paidPlan(ctx, 'Spt sub plan', 2000, 1500, 100)
    const accountId = ctx.ids.account('spt-sub')
    const beforeUnix = Math.floor(ctx.clock.now().getTime() / 1000)

    const token = await ctx.act.issueGrantedToken({ amountCap: 2000, currency: 'usd', expiresAt: stripeTokenExpiry() })
    const stripe = ctx.payvora.stripe
    if (!stripe) {
      throw new Error('Stripe is not configured')
    }
    const verified = await stripe.verifySpt(token)
    ctx.assert.equal(verified.amountCap, 2000)
    ctx.assert.equal(verified.currency, 'usd')
    ctx.assert.equal(verified.used, false)

    const activated = ctx.events.waitForEvent('subscription.created', forAccount(accountId), 180000)
    const subscribed = await ctx.payvora.purchases.paySubscription({
      accountId,
      planId: plan.id,
      billingInterval: 'month',
      channel: 'spt',
      idempotencyKey: ctx.ids.idempotency('spt-sub-first'),
      sharedPaymentToken: token,
    })
    ctx.assert.equal(subscribed.status, 'paid')
    await activated

    const initial = await paymentOf(ctx, accountId, 'initial')
    ctx.assert.equal(initial.channel, 'spt')
    assertCharge(ctx, initial, 2000)
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 100)

    const account = await ctx.payvora.accounts.get(accountId)
    const subscriptionId = account?.stripeSubscriptionId
    if (!subscriptionId) {
      throw new Error('The SPT subscription was not started')
    }

    const trialEnd = await ctx.act.subscriptionTrialEnd(subscriptionId)
    ctx.assert.ok(trialEnd !== null && trialEnd >= beforeUnix + 25 * 24 * 60 * 60)

    const liveSub = await stripe.retrieveSubscription(subscriptionId)
    ctx.assert.equal(liveSub.id, subscriptionId)

    const duplicateToken = await ctx.act.issueGrantedToken({ amountCap: 2000, currency: 'usd', expiresAt: stripeTokenExpiry() })
    ctx.assert.equal(await rejectionCode(() => ctx.payvora.purchases.paySubscription({
      accountId,
      planId: plan.id,
      billingInterval: 'month',
      channel: 'spt',
      idempotencyKey: ctx.ids.idempotency('spt-sub-second'),
      sharedPaymentToken: duplicateToken,
    })), 'INVALID_SUBSCRIPTION_CHANGE')

    const renewed = ctx.events.waitForEvent('subscription.renewed', forAccount(accountId), 180000)
    await ctx.act.renew(subscriptionId)
    await renewed

    const renewal = await paymentOf(ctx, accountId, 'renewal')
    ctx.assert.equal(renewal.channel, 'invoice')
    assertCharge(ctx, renewal, 2000)
    ctx.assert.equal((await ctx.payvora.store.listPayments({ accountId, type: 'initial', limit: 20 })).items.length, 1)
    ctx.assert.equal((await ctx.payvora.store.listPayments({ accountId, type: 'renewal', limit: 20 })).items.length, 1)
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 200)
  },
}
