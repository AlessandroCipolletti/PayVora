import { assertCharge, paymentOf, subscribe } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const autoTopUpPaid: Scenario = {
  id: 'auto-top-up-paid',
  description: 'A debit below the balance buys an off-session top-up pack, records the payment, and then spends the credits.',
  features: ['catalog', 'subscriptions', 'credits', 'auto-top-up'],
  capabilities: ['autoTopUp', 'creditLedger'],
  realStripeMethods: ['payOffSession'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const plan = await ctx.payvora.catalog.upsertPlan({
      slug: ctx.ids.slug('topup-plan'),
      name: 'Top-up plan',
      creditsPerPeriod: 100,
      displayOrder: 2000,
      fullMonthlyListAmountCents: 3000,
      discountedMonthlyAmountCents: 2000,
      annualDisplayMonthlyAmountCents: 1500,
      topUpPackCredits: 50,
      topUpPackAmountCents: 800,
    })
    await ctx.payvora.catalog.syncPlan(plan.id)
    const accountId = ctx.ids.account('topup')
    await subscribe(ctx, accountId, plan.id)
    const key = ctx.ids.idempotency('topup-paid')
    await ctx.payvora.credits.tryDebitWithAutoTopUp({ accountId, amount: 151, reason: 'topup', idempotencyKey: key })
    await ctx.payvora.credits.tryDebitWithAutoTopUp({ accountId, amount: 151, reason: 'topup', idempotencyKey: key })
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 49)
    const payment = await paymentOf(ctx, accountId, 'auto_top_up')
    assertCharge(ctx, payment, 1600)
    ctx.assert.equal((await paymentOf(ctx, accountId, 'auto_top_up')).id, payment.id)
    const ledger = await ctx.payvora.credits.listLedger({ accountId, limit: 20 })
    ctx.assert.equal(ledger.items.find((item) => item.reason === 'auto_top_up')?.amount, 100)
  },
}
