import { sendInvoiceContract } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const invoiceChargeId: Scenario = {
  id: 'invoice-charge-id',
  description: 'A paid contract invoice exposes the charge id Stripe returns on the current API version.',
  features: ['catalog', 'subscriptions', 'credits', 'custom-contracts'],
  capabilities: ['customContracts'],
  realStripeMethods: ['retrieveInvoice', 'createSendInvoiceSubscription'],
  revalidates: ['invoice-charge'],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const accountId = ctx.ids.account('charge')
    const contract = await sendInvoiceContract(ctx, accountId, { autoConvertToCardOnPay: true })
    await ctx.act.payContract(contract.invoiceId, 'card')
    const stripe = ctx.payvora.stripe
    if (!stripe) {
      throw new Error('Stripe is not configured')
    }
    const invoice = await stripe.retrieveInvoice(contract.invoiceId)
    ctx.assert.match(invoice.chargeId ?? '', /^ch_/)
    ctx.assert.match(invoice.paymentIntentId ?? '', /^pi_/)
    ctx.assert.equal(invoice.paymentMethodType, 'card')
    ctx.assert.equal((await ctx.payvora.accounts.get(accountId))?.status, 'active')
  },
}
