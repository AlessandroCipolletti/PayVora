import { assertCharge, getJson, paidPlan, paymentOf, subscribe } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const refundClawback: Scenario = {
  id: 'refund-clawback',
  description: 'A full refund removes the unspent credits from that grant and leaves credits that were already spent.',
  features: ['catalog', 'subscriptions', 'credits'],
  capabilities: ['creditLedger', 'adminRefund', 'amountCappedRefund'],
  realStripeMethods: ['refundPayment', 'createCreditNote'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  creditClawback: 'unspent_full',
  async run(ctx) {
    const plan = await paidPlan(ctx, 'Claw plan', 2000, 1500, 100)
    const accountId = ctx.ids.account('claw')
    const started = await subscribe(ctx, accountId, plan.id)
    ctx.clock.noteShortestInterval('month')
    await ctx.act.renew(started.stripeSubscriptionId ?? '')
    const renewal = await paymentOf(ctx, accountId, 'renewal')
    assertCharge(ctx, renewal, 2000)
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 200)
    await ctx.payvora.credits.tryDebit({ accountId, amount: 40, reason: 'spend', idempotencyKey: ctx.ids.idempotency('claw-spend') })
    const clawed = ctx.events.waitForEvent('credit.debited', (event) => event.accountId === accountId && event.data?.reason === 'refund_clawback', 15000)
    await ctx.payvora.admin.refund({ paymentLogId: renewal.id, creditClawback: 'unspent_full' })
    ctx.assert.equal((await clawed).data?.amount, 100)
    const balance = await ctx.payvora.credits.getBalance(accountId)
    ctx.assert.equal(balance.available, 60)
    const http = await getJson(ctx, `/v1/accounts/${accountId}/credits/balance`, accountId)
    ctx.assert.equal(http.json?.available, 60)
    const ledger = await ctx.payvora.credits.listLedger({ accountId, limit: 20 })
    ctx.assert.ok(ledger.items.some((item) => item.reason === 'refund_clawback'))
  },
}
