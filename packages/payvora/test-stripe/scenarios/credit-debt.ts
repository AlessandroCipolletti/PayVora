import { STRIPE_API_VERSION } from '../../dist/stripe/version.js'
import { forAccount, ownerHeaders, paidPlan, paymentOf, rejectionCode, subscribe } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const creditDebt: Scenario = {
  id: 'credit-debt',
  description: 'A lost dispute after the credits were spent creates debt, the next grant repays it first, and an admin can forgive the rest.',
  features: ['catalog', 'subscriptions', 'credits', 'credit-debt'],
  capabilities: ['creditDebtTracking', 'creditLedger'],
  realStripeMethods: [],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  creditClawback: 'unspent_full',
  allowNegativeCreditBalance: true,
  async run(ctx) {
    const plan = await paidPlan(ctx, 'Debt plan', 2000, 1500, 100)
    const accountId = ctx.ids.account('debt')
    const started = await subscribe(ctx, accountId, plan.id)
    ctx.clock.noteShortestInterval('month')
    await ctx.act.renew(started.stripeSubscriptionId ?? '')
    await ctx.payvora.credits.tryDebit({ accountId, amount: 140, reason: 'spend', idempotencyKey: ctx.ids.idempotency('debt-spend') })
    const renewal = await paymentOf(ctx, accountId, 'renewal')
    const incurred = ctx.events.waitForEvent('credit.debt_incurred', forAccount(accountId), 15000)
    const posted = await ctx.act.postWebhook({
      id: `evt_${ctx.runId}_lost`.replace(/[^A-Za-z0-9_]/g, '_'),
      object: 'event',
      api_version: STRIPE_API_VERSION,
      type: 'charge.dispute.closed',
      data: {
        object: {
          id: `dp_${ctx.runId}_lost`.replace(/[^A-Za-z0-9_]/g, '_'),
          object: 'dispute',
          payment_intent: '',
          invoice: renewal.providerObjectId,
          status: 'lost',
          amount: renewal.amountCents,
          currency: 'usd',
        },
      },
    })
    if (posted.status >= 400) {
      throw new Error(posted.text || 'Dispute webhook failed')
    }
    await incurred
    const indebted = await ctx.payvora.credits.getBalance(accountId)
    ctx.assert.equal(indebted.available, 0)
    ctx.assert.equal(indebted.debt, 40)
    ctx.assert.equal(await rejectionCode(() => ctx.payvora.credits.tryDebit({ accountId, amount: 1, reason: 'blocked', idempotencyKey: ctx.ids.idempotency('debt-block') })), 'CREDIT_DEBT_OUTSTANDING')

    const repaid = ctx.events.waitForEvent('credit.debt_repaid', forAccount(accountId), 15000)
    await ctx.payvora.credits.grant({ accountId, amount: 10, reason: 'repay', idempotencyKey: ctx.ids.idempotency('debt-repay'), kind: 'grant' })
    await repaid
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).debt, 30)
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 0)

    const forgiven = ctx.events.waitForEvent('credit.debt_forgiven', forAccount(accountId), 15000)
    const response = await fetch(`${ctx.http.baseUrl}/v1/admin/accounts/${accountId}/credits/forgive-debt`, {
      method: 'POST',
      headers: { ...ownerHeaders(accountId, 'admin'), 'idempotency-key': ctx.ids.idempotency('debt-forgive') },
      body: JSON.stringify({ reason: 'close', idempotencyKey: ctx.ids.idempotency('debt-forgive') }),
    })
    if (response.status >= 400) {
      throw new Error(await response.text())
    }
    await forgiven
    const cleared = await ctx.payvora.credits.getBalance(accountId)
    ctx.assert.equal(cleared.debt, 0)
    ctx.assert.equal(cleared.available, 0)
  },
}
