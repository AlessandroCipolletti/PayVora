import { urls } from '../scenario-kit.js'
import type { Scenario, ScenarioContext } from '../types.js'

export const disputes: Scenario = {
  id: 'disputes',
  description: 'The dispute card opens a dispute, and winning or losing evidence reaches the documented status.',
  features: ['catalog', 'credits', 'credit-debt', 'account-purchases'],
  capabilities: ['disputeWebhook', 'creditDebit'],
  realStripeMethods: [],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  creditClawback: 'unspent_full',
  allowNegativeCreditBalance: true,
  async run(ctx) {
    const accountId = ctx.ids.account('disputes')
    const lost = await charge(ctx, accountId, 'lost-export', 100)
    await ctx.payvora.credits.tryDebit({ accountId, amount: 40, reason: 'spent', idempotencyKey: ctx.ids.idempotency('spend') })
    const won = await charge(ctx, accountId, 'won-export', 0)
    await ctx.act.closeDispute(won.providerObjectId, 'won', ctx.cards.winningDisputeEvidence.evidence ?? 'winning_evidence', won.amountCents)
    await ctx.act.closeDispute(lost.providerObjectId, 'lost', ctx.cards.losingDisputeEvidence.evidence ?? 'losing_evidence', lost.amountCents)
    const page = await ctx.payvora.admin.listPayments({ accountId })
    ctx.assert.equal(page.items.find((item: { id: string }) => item.id === won.id)?.disputeStatus, 'won')
    ctx.assert.equal(page.items.find((item: { id: string }) => item.id === lost.id)?.disputeStatus, 'lost')
    const balance = await ctx.payvora.credits.getBalance(accountId)
    ctx.assert.equal(balance.available, 0)
    ctx.assert.equal(balance.debt, 40)
  },
}

async function charge(ctx: ScenarioContext, accountId: string, name: string, credits: number) {
  const offer = await ctx.payvora.catalog.upsertOneTimePrice({ slug: ctx.ids.slug(name), name, amountCents: 2000, creditsGranted: credits })
  await ctx.payvora.catalog.syncOneTimePrice(offer.id)
  const opened = ctx.events.waitForEvent('dispute.created', (event) => event.type === 'dispute.created', 15000)
  const session = await ctx.payvora.checkout.createOneTime({ accountId, priceId: offer.id, ...urls })
  await ctx.act.completeCheckout(session.id, { card: 'dispute' })
  await opened
  const paid = (await ctx.payvora.admin.listPayments({ accountId })).items.find((item: { oneTimePriceId?: string; providerObjectId?: string }) => item.oneTimePriceId === offer.id && item.providerObjectId)
  if (!paid?.providerObjectId) {
    throw new Error('Disputed payment was not recorded')
  }
  return paid as { id: string; providerObjectId: string; amountCents: number }
}
