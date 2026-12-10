import { paidPlan, sendInvoiceContract, subscribe } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const contractReplacesSubscription: Scenario = {
  id: 'contract-replaces-subscription',
  description: 'Activating a contract cancels the account’s previous subscription.',
  features: ['catalog', 'subscriptions', 'credits', 'custom-contracts'],
  capabilities: ['customContracts', 'subscriptionCheckout'],
  realStripeMethods: ['createSendInvoiceSubscription', 'cancelSubscription'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const accountId = ctx.ids.account('replace')
    const plan = await paidPlan(ctx, 'Replace plan', 2000, 1500, 100)
    const current = await subscribe(ctx, accountId, plan.id)
    const previousId = current.stripeSubscriptionId
    if (!previousId) {
      throw new Error('The previous subscription was not started')
    }
    const contract = await sendInvoiceContract(ctx, accountId, { autoConvertToCardOnPay: true })
    await ctx.act.payContract(contract.invoiceId, 'card')
    const stripe = ctx.payvora.stripe
    if (!stripe) {
      throw new Error('Stripe is not configured')
    }
    const previous = await stripe.retrieveSubscription(previousId)
    ctx.assert.equal(previous.status, 'canceled')
    ctx.assert.equal((await ctx.payvora.accounts.get(accountId))?.stripeSubscriptionId, contract.subscriptionId)
  },
}
