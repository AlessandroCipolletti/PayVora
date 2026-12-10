import { assertCharge, paymentOf, sendInvoiceContract } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const contractBankTransfer: Scenario = {
  id: 'contract-bank-transfer',
  description: 'A send-invoice contract paid from the cash balance stays on invoice collection.',
  features: ['catalog', 'subscriptions', 'credits', 'custom-contracts'],
  capabilities: ['customContracts'],
  realStripeMethods: ['createSendInvoiceSubscription'],
  revalidates: [],
  requires: ['bank-transfers'],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const accountId = ctx.ids.account('wire')
    const contract = await sendInvoiceContract(ctx, accountId, { autoConvertToCardOnPay: true })
    await ctx.act.payContract(contract.invoiceId, 'bank_transfer')
    const stripe = ctx.payvora.stripe
    if (!stripe) {
      throw new Error('Stripe is not configured')
    }
    const subscription = await stripe.retrieveSubscription(contract.subscriptionId)
    ctx.assert.equal(subscription.collection_method, 'send_invoice')
    ctx.assert.equal((await stripe.retrieveInvoice(contract.invoiceId)).status, 'paid')
    ctx.assert.equal((await ctx.payvora.accounts.get(accountId))?.credits.available, 40)
    const payment = await paymentOf(ctx, accountId, 'initial')
    ctx.assert.equal(payment.channel, 'invoice')
    assertCharge(ctx, payment, 2500)
    const ledger = await ctx.payvora.credits.listLedger({ accountId, limit: 20 })
    ctx.assert.equal(ledger.items.some((entry) => entry.reason === 'custom_contract'), true)
  },
}
