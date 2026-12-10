import { assertCharge, paidPlan, paymentOf, subscribe, urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const offSessionPack: Scenario = {
  id: 'off-session-pack',
  description: 'A saved card buys a credit pack off session and the credits land in the top-up bucket.',
  features: ['catalog', 'subscriptions', 'credits', 'account-purchases'],
  capabilities: ['offSessionCreditPacks', 'accountPackSpt'],
  realStripeMethods: ['payOffSession'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const plan = await paidPlan(ctx, 'Pack plan', 2000, 1500, 100)
    const accountId = ctx.ids.account('pack')
    await subscribe(ctx, accountId, plan.id)
    const pack = await ctx.payvora.catalog.upsertCreditPackage({ slug: ctx.ids.slug('session-pack'), name: 'Session pack', creditsAmount: 30, amountCents: 500 })
    await ctx.payvora.catalog.syncCreditPackage(pack.id)
    const bought = await ctx.payvora.purchases.buyCreditPackageOffSession({ accountId, packageId: pack.id, ...urls, idempotencyKey: ctx.ids.idempotency('session-pack') })
    ctx.assert.equal(bought.status, 'paid')
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).byBucket.topup, 30)
    assertCharge(ctx, await paymentOf(ctx, accountId, 'credit_package'), 500)
  },
}
