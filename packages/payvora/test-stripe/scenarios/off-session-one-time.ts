import { assertCharge, paidPlan, paymentOf, subscribe, urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const offSessionOneTime: Scenario = {
  id: 'off-session-one-time',
  description: 'A customer with a saved card buys a one-time price and receives the credits on that price.',
  features: ['catalog', 'subscriptions', 'credits', 'account-purchases'],
  capabilities: ['oneTimePrices', 'offSessionCreditPacks'],
  realStripeMethods: ['createCheckoutSession', 'ensureOneTimePrice'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const plan = await paidPlan(ctx, 'Once plan', 2000, 1500, 100)
    const accountId = ctx.ids.account('once')
    const started = await subscribe(ctx, accountId, plan.id)
    const offer = await ctx.payvora.catalog.upsertOneTimePrice({ slug: ctx.ids.slug('once-price'), name: 'Once price', amountCents: 900, currency: 'usd', creditsGranted: 15 })
    await ctx.payvora.catalog.syncOneTimePrice(offer.id)
    const session = await ctx.payvora.checkout.createOneTime({ accountId, priceId: offer.id, ...urls, idempotencyKey: ctx.ids.idempotency('once-price') })
    if (!ctx.payvora.stripe) {
      throw new Error('Stripe is not configured')
    }
    const remote = await ctx.payvora.stripe.retrieveCheckoutSession(session.id)
    ctx.assert.equal(remote.customer, started.stripeCustomerId)
    await ctx.act.completeCheckout(session.id)
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 115)
    assertCharge(ctx, await paymentOf(ctx, accountId, 'one_time'), 900)
  },
}
