import { assertCharge, paymentOf, sendInvoiceContract } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const contractCardSwitchesCollection: Scenario = {
  id: 'contract-card-switches-collection',
  description: 'Paying a contract invoice with a card makes later renewals charge automatically.',
  features: ['catalog', 'subscriptions', 'credits', 'custom-contracts'],
  capabilities: ['customContracts'],
  realStripeMethods: ['chargeSubscriptionAutomatically', 'createSendInvoiceSubscription'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    ctx.clock.noteShortestInterval('month')
    const accountId = ctx.ids.account('card-contract')
    const contract = await sendInvoiceContract(ctx, accountId, { autoConvertToCardOnPay: true })
    await ctx.act.payContract(contract.invoiceId, 'card')
    const stripe = ctx.payvora.stripe
    if (!stripe) {
      throw new Error('Stripe is not configured')
    }
    const subscription = await stripe.retrieveSubscription(contract.subscriptionId)
    ctx.assert.equal(subscription.collection_method, 'charge_automatically')
    ctx.assert.ok(subscription.default_payment_method)
    await ctx.act.renew(contract.subscriptionId)
    ctx.assert.equal((await stripe.retrieveSubscription(contract.subscriptionId)).collection_method, 'charge_automatically')
    const renewal = await paymentOf(ctx, accountId, 'renewal')
    ctx.assert.equal(renewal.channel, 'invoice')
    assertCharge(ctx, renewal, 2500)
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 80)
  },
}
