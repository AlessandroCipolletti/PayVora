import { paidPlan, rejectionCode, urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const accountBlocks: Scenario = {
  id: 'account-blocks',
  description: 'A blocked account cannot open Checkout or debit, and unblocking restores both.',
  features: ['catalog', 'subscriptions', 'credits', 'account-purchases'],
  capabilities: ['adminAccountOps'],
  realStripeMethods: [],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const accountId = ctx.ids.account('blocked')
    const plan = await paidPlan(ctx, 'Blocked plan', 2000, 1500, 100)
    const session = await ctx.payvora.checkout.createSubscription({ accountId, planId: plan.id, billingInterval: 'month', ...urls })
    await ctx.act.completeCheckout(session.id)
    await ctx.payvora.admin.blockAccount({ accountId, reason: 'review' })
    ctx.assert.equal(await rejectionCode(() => ctx.payvora.checkout.createSubscription({ accountId, planId: plan.id, billingInterval: 'month', ...urls })), 'ACCOUNT_BLOCKED')
    ctx.assert.equal(await rejectionCode(() => ctx.payvora.credits.tryDebit({ accountId, amount: 10, reason: 'blocked', idempotencyKey: ctx.ids.idempotency('blocked-debit') })), 'ACCOUNT_BLOCKED')
    await ctx.payvora.admin.unblockAccount({ accountId, reason: 'cleared' })
    const debit = await ctx.payvora.credits.tryDebit({ accountId, amount: 10, reason: 'open', idempotencyKey: ctx.ids.idempotency('open-debit') })
    ctx.assert.equal(debit.amount, 10)
    const offer = await ctx.payvora.catalog.upsertOneTimePrice({ slug: ctx.ids.slug('open'), name: 'Open', amountCents: 500, creditsGranted: 0 })
    await ctx.payvora.catalog.syncOneTimePrice(offer.id)
    const again = await ctx.payvora.checkout.createOneTime({ accountId, priceId: offer.id, ...urls })
    ctx.assert.ok(again.url)
  },
}
