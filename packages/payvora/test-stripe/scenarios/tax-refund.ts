import { paidPlan, paymentOf, subscribeTaxed } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const taxRefund: Scenario = {
  id: 'tax-refund',
  description: 'Refunding a taxed invoice reverses the tax on a credit note.',
  features: ['catalog', 'subscriptions'],
  capabilities: ['adminRefund', 'automaticTax'],
  realStripeMethods: ['refundPayment', 'createCreditNote', 'retrieveInvoice'],
  revalidates: [],
  requires: ['tax'],
  tier: 'api',
  backends: ['fake', 'stripe'],
  tax: { mode: 'stripe_tax', defaultTaxBehavior: 'exclusive', defaultTaxCode: 'txcd_10000000' },
  async run(ctx) {
    const plan = await paidPlan(ctx, 'Tax refund plan', 2000, 1500)
    const accountId = ctx.ids.account('tax-refund')
    const started = await subscribeTaxed(ctx, accountId, plan.id)
    await ctx.act.renew(started.account.stripeSubscriptionId ?? '')
    const renewal = await paymentOf(ctx, accountId, 'renewal')
    const stripe = ctx.payvora.stripe
    if (!stripe || !renewal.providerObjectId || !renewal.id) {
      throw new Error('The taxed renewal was not recorded')
    }
    const invoice = await stripe.retrieveInvoice(renewal.providerObjectId)
    ctx.assert.ok((renewal.taxMinor ?? 0) > 0)
    ctx.assert.equal(renewal.taxMinor, invoice.tax)
    const refunded = await ctx.payvora.admin.refund({ paymentLogId: renewal.id, reason: 'taxed' })
    ctx.assert.equal(refunded.amount, renewal.totalMinor)
    ctx.assert.equal(await ctx.act.creditNoteCount(renewal.providerObjectId), 1)
    const note = await ctx.act.creditNoteFor(renewal.providerObjectId)
    ctx.assert.equal(note.refundId, refunded.refundId)
    ctx.assert.equal(note.taxMinor, renewal.taxMinor)
    const refund = await paymentOf(ctx, accountId, 'refund')
    ctx.assert.equal(refund.taxMinor, renewal.taxMinor)
    ctx.assert.equal(refund.taxEstimated, false)
    ctx.assert.equal(refund.taxStatus, 'taxed')
  },
}
