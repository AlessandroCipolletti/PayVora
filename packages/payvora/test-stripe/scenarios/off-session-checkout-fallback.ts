import { paidPlan, subscribe, urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const offSessionCheckoutFallback: Scenario = {
  id: 'off-session-checkout-fallback',
  description: 'A failed off-session pack charge opens a Checkout Session for the pack amount, currency, and account.',
  features: ['catalog', 'subscriptions', 'credits', 'account-purchases'],
  capabilities: ['offSessionCreditPacks', 'subscriptionCheckout'],
  realStripeMethods: ['createCheckoutSession', 'payOffSession'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const plan = await paidPlan(ctx, 'Fallback plan', 2000, 1500, 100)
    const accountId = ctx.ids.account('fallback')
    const started = await subscribe(ctx, accountId, plan.id)
    const pack = await ctx.payvora.catalog.upsertCreditPackage({ slug: ctx.ids.slug('fallback-pack'), name: 'Fallback pack', creditsAmount: 30, amountCents: 500 })
    await ctx.payvora.catalog.syncCreditPackage(pack.id)
    await ctx.act.armOffSessionDecline(started.stripeCustomerId ?? '', true)
    const bought = await ctx.payvora.purchases.buyCreditPackageOffSession({ accountId, packageId: pack.id, ...urls, idempotencyKey: ctx.ids.idempotency('fallback-pack') })
    ctx.assert.equal(bought.status, 'checkout')
    if (!('id' in bought) || !bought.id) {
      throw new Error('The fallback did not open a Checkout Session')
    }
    const fields = await ctx.act.checkoutFields(bought.id)
    ctx.assert.equal(fields.amountSubtotal, 500)
    ctx.assert.equal(fields.currency, 'usd')
    ctx.assert.equal(fields.metadata.kind, 'credit_package')
    ctx.assert.equal(fields.metadata.accountId, accountId)
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).byBucket.topup, 0)
  },
}
