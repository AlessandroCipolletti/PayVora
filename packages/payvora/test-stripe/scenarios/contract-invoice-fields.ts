import type { Scenario } from '../types.js'

export const contractInvoiceFields: Scenario = {
  id: 'contract-invoice-fields',
  description: 'A send-invoice contract stores the purchase order, the due days, and the emailed invoice on Stripe.',
  features: ['catalog', 'subscriptions', 'credits', 'custom-contracts'],
  capabilities: ['customContracts'],
  realStripeMethods: ['createSendInvoiceSubscription'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const accountId = ctx.ids.account('po')
    await ctx.payvora.accounts.ensure(accountId)
    await ctx.payvora.accounts.updateCustomer({ accountId, email: 'payvora-suite@example.com', name: 'Suite' })
    const created = await ctx.payvora.admin.createCustomContract({
      accountId,
      name: 'PO contract',
      creditsPerPeriod: 40,
      unitAmountMinor: 2500,
      currency: 'usd',
      interval: 'month',
      collectionMethod: 'send_invoice',
      daysUntilDue: 21,
      customFields: [{ name: 'PO', value: 'PO-100' }],
      sendInvoiceEmail: true,
    })
    const contract = created.contract as { stripeInvoiceId: string | null; stripeSubscriptionId: string | null; daysUntilDue: number | null; sendInvoiceEmail: boolean } | null
    if (!contract?.stripeInvoiceId || !contract.stripeSubscriptionId) {
      throw new Error('Contract invoice was not created')
    }
    const invoice = await ctx.act.contractInvoice(contract.stripeInvoiceId, contract.stripeSubscriptionId)
    ctx.assert.equal(contract.daysUntilDue, 21)
    ctx.assert.equal(contract.sendInvoiceEmail, true)
    ctx.assert.equal(invoice.daysUntilDue, 21)
    ctx.assert.equal(invoice.emailed, true)
    ctx.assert.equal(invoice.customFields.length, 1)
    ctx.assert.equal(invoice.customFields[0]?.name, 'PO')
    ctx.assert.equal(invoice.customFields[0]?.value, 'PO-100')
    const stripe = ctx.payvora.stripe
    if (!stripe) {
      throw new Error('Stripe is not configured')
    }
    ctx.assert.equal((await stripe.retrieveSubscription(contract.stripeSubscriptionId)).collection_method, 'send_invoice')
  },
}
