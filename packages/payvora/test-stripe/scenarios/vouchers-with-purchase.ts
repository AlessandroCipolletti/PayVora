import { paidPlan, subscribe } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const vouchersWithPurchase: Scenario = {
  id: 'vouchers-with-purchase',
  description: 'A voucher lot is spent only after the subscription purchase is used up.',
  features: ['catalog', 'subscriptions', 'credits', 'vouchers'],
  capabilities: ['creditVouchers', 'subscriptionCheckout'],
  realStripeMethods: ['createCheckoutSession'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const accountId = ctx.ids.account('voucher')
    const created = await ctx.payvora.admin.vouchers.createBatch({ name: 'Launch', kind: 'shared', code: 'launch-2026', creditsAmount: 40, maxRedemptions: 1 })
    await ctx.payvora.vouchers.redeem({ accountId, code: created.codes[0]?.code ?? '', idempotencyKey: ctx.ids.idempotency('redeem') })
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).byBucket.promo, 40)
    const plan = await paidPlan(ctx, 'Voucher plan', 2000, 1500, 100)
    await subscribe(ctx, accountId, plan.id)
    const before = await ctx.payvora.credits.getBalance(accountId)
    ctx.assert.equal(before.byBucket.plan, 100)
    ctx.assert.equal(before.byBucket.promo, 40)
    await ctx.payvora.credits.tryDebit({ accountId, amount: 110, reason: 'use', idempotencyKey: ctx.ids.idempotency('spend') })
    const after = await ctx.payvora.credits.getBalance(accountId)
    ctx.assert.equal(after.byBucket.plan, 0)
    ctx.assert.equal(after.byBucket.promo, 30)
  },
}
