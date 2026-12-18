import { assertCharge, paidPlan, paymentOf, registerGuestService, stripeTokenExpiry } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const sptCharges: Scenario = {
  id: 'spt-charges',
  description: 'A granted token pays a guest order, a credit pack, and the first subscription period once.',
  features: ['catalog', 'subscriptions', 'credits', 'account-purchases', 'guest-orders', 'agent-payments'],
  capabilities: ['sptPayment', 'sptVerifyMocked'],
  realStripeMethods: ['verifySpt', 'confirmSptPayment', 'createSubscriptionFromCharge'],
  revalidates: [],
  requires: ['spt-access'],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    ctx.clock.noteShortestInterval('month')
    await registerGuestService(ctx, 'doc', 500)
    const quote = await ctx.payvora.quotes.create({ serviceId: 'doc', input: { name: 'spt' } })
    const order = await ctx.payvora.orders.create({ quoteId: quote.id, idempotencyKey: ctx.ids.idempotency('spt-order') })
    if (!order.accessToken) {
      throw new Error('The order access token was not returned')
    }
    const guestToken = await ctx.act.issueGrantedToken({ amountCap: 500, currency: 'usd', expiresAt: stripeTokenExpiry() })
    await expectToken(ctx, guestToken, 500)
    const paid = await ctx.payvora.orders.paySpt({ orderId: order.orderId, accessToken: order.accessToken, sharedPaymentToken: guestToken, idempotencyKey: ctx.ids.idempotency('spt-guest') })
    ctx.assert.equal(paid.paymentStatus, 'paid')

    const plan = await paidPlan(ctx, 'Spt plan', 2000, 1500, 100)
    const accountId = ctx.ids.account('spt')
    const subscriptionToken = await ctx.act.issueGrantedToken({ amountCap: 2000, currency: 'usd', expiresAt: stripeTokenExpiry() })
    await expectToken(ctx, subscriptionToken, 2000)
    const subscribed = await ctx.payvora.purchases.paySubscription({ accountId, planId: plan.id, billingInterval: 'month', channel: 'spt', idempotencyKey: ctx.ids.idempotency('spt-sub'), sharedPaymentToken: subscriptionToken })
    ctx.assert.equal(subscribed.status, 'paid')
    const initial = await paymentOf(ctx, accountId, 'initial')
    ctx.assert.equal(initial.channel, 'spt')
    assertCharge(ctx, initial, 2000)
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 100)
    const subscriptionId = (await ctx.payvora.accounts.get(accountId))?.stripeSubscriptionId
    if (!subscriptionId) {
      throw new Error('The SPT subscription was not started')
    }
    await ctx.act.renew(subscriptionId)
    const renewal = await paymentOf(ctx, accountId, 'renewal')
    ctx.assert.equal(renewal.channel, 'invoice')
    assertCharge(ctx, renewal, 2000)
    ctx.assert.equal((await ctx.payvora.store.listPayments({ accountId, type: 'initial', limit: 20 })).items.length, 1)
    ctx.assert.equal((await ctx.payvora.store.listPayments({ accountId, type: 'renewal', limit: 20 })).items.length, 1)
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 200)

    const pack = await ctx.payvora.catalog.upsertCreditPackage({ slug: ctx.ids.slug('spt-pack'), name: 'Spt pack', creditsAmount: 40, amountCents: 800 })
    await ctx.payvora.catalog.syncCreditPackage(pack.id)
    const packToken = await ctx.act.issueGrantedToken({ amountCap: 800, currency: 'usd', expiresAt: stripeTokenExpiry() })
    await expectToken(ctx, packToken, 800)
    const bought = await ctx.payvora.purchases.payCreditPackage({ accountId, packageId: pack.id, channel: 'spt', idempotencyKey: ctx.ids.idempotency('spt-pack'), sharedPaymentToken: packToken })
    ctx.assert.equal(bought.status, 'paid')
    const packPayment = await paymentOf(ctx, accountId, 'credit_package')
    ctx.assert.equal(packPayment.channel, 'spt')
    assertCharge(ctx, packPayment, 800)
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 240)
  },
}

async function expectToken(ctx: Parameters<Scenario['run']>[0], token: string, amountCap: number) {
  const stripe = ctx.payvora.stripe
  if (!stripe) {
    throw new Error('Stripe is not configured')
  }
  const verified = await stripe.verifySpt(token)
  ctx.assert.equal(verified.amountCap, amountCap)
  ctx.assert.equal(verified.currency, 'usd')
  ctx.assert.equal(verified.profileId, ctx.stripeBackend.kind === 'fake' ? 'profile_test' : verified.profileId)
  ctx.assert.ok(verified.profileId)
  ctx.assert.equal(verified.used, false)
}
