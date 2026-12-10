import { sendInvoiceContract } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const contractIntervalAndEnd: Scenario = {
  id: 'contract-interval-and-end',
  description: 'A contract bills every three months and ends after its fixed end date.',
  features: ['catalog', 'subscriptions', 'credits', 'custom-contracts'],
  capabilities: ['customContracts'],
  realStripeMethods: ['createSendInvoiceSubscription'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    ctx.clock.noteShortestInterval('month', 3)
    const accountId = ctx.ids.account('term')
    const contract = await sendInvoiceContract(ctx, accountId, { intervalCount: 3, fixedEndDate: '2026-07-15T00:00:00.000Z', autoConvertToCardOnPay: true })
    ctx.assert.equal(contract.intervalCount, 3)
    await ctx.act.payContract(contract.invoiceId, 'card')
    const stripe = ctx.payvora.stripe
    if (!stripe) {
      throw new Error('Stripe is not configured')
    }
    const subscription = await stripe.retrieveSubscription(contract.subscriptionId)
    ctx.assert.equal(subscription.items.data[0]?.price.recurring?.interval, 'month')
    ctx.assert.equal(subscription.items.data[0]?.price.recurring?.interval_count, 3)
    ctx.assert.equal(subscription.cancel_at, Math.floor(Date.parse('2026-07-15T00:00:00.000Z') / 1000))
    await ctx.advanceClock(new Date('2026-07-16T00:00:00.000Z'))
    await ctx.act.subscriptionEvent(contract.subscriptionId, 'customer.subscription.deleted')
    ctx.assert.equal((await stripe.retrieveSubscription(contract.subscriptionId)).status, 'canceled')
    const account = await ctx.payvora.accounts.get(accountId)
    ctx.assert.equal(account?.status, 'canceled')
    ctx.assert.equal(account?.planId, null)
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 0)
  },
}
