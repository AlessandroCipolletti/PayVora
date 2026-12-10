import { codeOf, subscribe } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const autoTopUpFailure: Scenario = {
  id: 'auto-top-up-failure',
  description: 'A failing off-session card voids the top-up invoice and leaves the balance unchanged.',
  features: ['catalog', 'subscriptions', 'credits', 'auto-top-up'],
  capabilities: ['autoTopUp'],
  realStripeMethods: ['payOffSession', 'voidOpenInvoices'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const plan = await ctx.payvora.catalog.upsertPlan({
      slug: ctx.ids.slug('topup-fail-plan'),
      name: 'Top-up fail plan',
      creditsPerPeriod: 100,
      displayOrder: 2000,
      fullMonthlyListAmountCents: 3000,
      discountedMonthlyAmountCents: 2000,
      annualDisplayMonthlyAmountCents: 1500,
      topUpPackCredits: 50,
      topUpPackAmountCents: 800,
    })
    await ctx.payvora.catalog.syncPlan(plan.id)
    const accountId = ctx.ids.account('topup-fail')
    const started = await subscribe(ctx, accountId, plan.id)
    await ctx.act.armOffSessionDecline(started.stripeCustomerId ?? '', true)
    let reason = ''
    try {
      await ctx.payvora.credits.tryDebitWithAutoTopUp({ accountId, amount: 101, reason: 'topup', idempotencyKey: ctx.ids.idempotency('topup-fail') })
    } catch (error) {
      ctx.assert.equal(codeOf(error), 'INSUFFICIENT_CREDITS_RECOVERABLE')
      reason = error && typeof error === 'object' && 'details' in error && typeof (error as { details?: { reasonCode?: unknown } }).details?.reasonCode === 'string'
        ? (error as { details: { reasonCode: string } }).details.reasonCode
        : ''
    }
    ctx.assert.equal(reason, 'TOP_UP_FAILED')
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 100)
    ctx.assert.equal(await ctx.act.offSessionVoided(started.stripeCustomerId ?? ''), true)
    const invoices = await ctx.payvora.invoices.list({ accountId, status: 'void', limit: 10 })
    const voided = invoices.find((invoice) => invoice.subtotal === 800)
    ctx.assert.equal(voided?.status, 'void')
    ctx.assert.equal(voided?.tax, 0)
    ctx.assert.equal(voided?.total, 800)
    ctx.assert.equal(voided?.amountPaid, 0)
  },
}
