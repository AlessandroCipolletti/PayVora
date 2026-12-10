import { suiteAddress } from '../address.js'
import { registerGuestService, urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

const amount = 500

export const taxGuestQuote: Scenario = {
  id: 'tax-guest-quote',
  description: 'A guest quote reports tax treatment at the catalog price, and the paid order stores the checkout tax.',
  features: ['catalog', 'guest-orders'],
  capabilities: ['guestQuoteOrder', 'automaticTax'],
  realStripeMethods: ['createCheckoutSession'],
  revalidates: [],
  requires: ['tax'],
  tier: 'api',
  backends: ['fake', 'stripe'],
  tax: { mode: 'stripe_tax', defaultTaxBehavior: 'exclusive', defaultTaxCode: 'txcd_10000000' },
  async run(ctx) {
    await registerGuestService(ctx, 'tax-doc', amount)
    await registerGuestService(ctx, 'tax-doc-included', amount, 'sync', 'inclusive')
    const quote = await ctx.payvora.quotes.create({ serviceId: 'tax-doc', input: { name: 'guest' } })
    ctx.assert.equal(quote.taxTreatment, 'added_at_checkout')
    ctx.assert.equal(quote.amountSubtotalMinor, amount)
    ctx.assert.equal(quote.taxMinor, 0)
    ctx.assert.equal(quote.amountTotalMinor, amount)
    const included = await ctx.payvora.quotes.create({ serviceId: 'tax-doc-included', input: { name: 'guest' } })
    ctx.assert.equal(included.taxTreatment, 'included')
    ctx.assert.equal(included.taxMinor, 0)
    ctx.assert.equal(included.amountTotalMinor, amount)
    const order = await ctx.payvora.orders.create({ quoteId: quote.id, idempotencyKey: ctx.ids.idempotency('tax-guest') })
    if (!order.accessToken) {
      throw new Error('The order access token was not returned')
    }
    const checkout = await ctx.payvora.orders.payCheckout({ orderId: order.orderId, accessToken: order.accessToken, ...urls, idempotencyKey: ctx.ids.idempotency('tax-guest-pay') })
    const customerId = await ctx.act.sessionCustomer(checkout.sessionId)
    await ctx.act.placeTaxAddress(customerId)
    const address = await ctx.act.customerAddress(customerId)
    ctx.assert.equal(address.line1, suiteAddress.line1)
    ctx.assert.equal(address.city, suiteAddress.city)
    ctx.assert.equal(address.state, suiteAddress.state)
    ctx.assert.equal(address.postalCode, suiteAddress.postalCode)
    ctx.assert.equal(address.country, suiteAddress.country)
    await ctx.act.completeCheckout(checkout.sessionId)
    const receipt = await ctx.payvora.orders.receipt({ orderId: order.orderId, accessToken: order.accessToken })
    const session = await ctx.act.sessionAmounts(checkout.sessionId)
    ctx.assert.equal(receipt.taxStatus, 'taxed')
    ctx.assert.equal(receipt.taxBehavior, 'exclusive')
    ctx.assert.equal(receipt.subtotalMinor, session.subtotal)
    ctx.assert.equal(receipt.discountMinor, session.discount)
    ctx.assert.equal(receipt.taxMinor, session.tax)
    ctx.assert.equal(receipt.amountMinor, session.total)
    ctx.assert.ok((receipt.taxMinor ?? 0) > 0)
    ctx.assert.equal(receipt.amountMinor, (receipt.subtotalMinor ?? 0) - (receipt.discountMinor ?? 0) + (receipt.taxMinor ?? 0))
    ctx.assert.ok((receipt.amountMinor ?? 0) > amount)
  },
}
