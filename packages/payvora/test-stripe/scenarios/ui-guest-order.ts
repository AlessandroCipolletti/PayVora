import { completeHostedCheckout, testCardNumber } from '../checkout-browser.js'
import { registerGuestService, rejectionCode, urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const uiGuestOrder: Scenario = {
  id: 'ui-guest-order',
  description: 'Hosted Checkout pays a guest order, the worker fulfills it, and the receipt is readable.',
  features: ['catalog', 'guest-orders'],
  capabilities: ['checkoutFulfillment', 'asyncFulfillment'],
  realStripeMethods: ['createCheckoutSession'],
  revalidates: [],
  requires: [],
  tier: 'checkout-ui',
  backends: ['stripe'],
  backendsReason: 'Hosted Checkout is a Stripe page.',
  async run(ctx) {
    await registerGuestService(ctx, 'ui-job', 500, 'async')
    const quote = await ctx.payvora.quotes.create({ serviceId: 'ui-job', input: { name: 'job' } })
    const order = await ctx.payvora.orders.create({ quoteId: quote.id, idempotencyKey: ctx.ids.idempotency('ui-job') })
    if (!order.accessToken) {
      throw new Error('The order access token was not returned')
    }
    const session = await ctx.payvora.orders.payCheckout({
      orderId: order.orderId,
      accessToken: order.accessToken,
      ...urls,
      idempotencyKey: ctx.ids.idempotency('ui-job-pay'),
    })
    if (!('sessionId' in session) || !session.sessionId || !session.url) {
      throw new Error('Checkout did not return a hosted page')
    }
    await completeHostedCheckout(ctx, {
      scenarioId: 'ui-guest-order',
      sessionId: session.sessionId,
      url: session.url,
      cardNumber: testCardNumber(ctx.cards.success),
    }, async () => (await ctx.payvora.orders.get({ orderId: order.orderId, accessToken: order.accessToken })).paymentStatus === 'paid')
    await ctx.events.runWorkerOnce()
    ctx.assert.equal(await rejectionCode(() => ctx.payvora.orders.receipt({ orderId: order.orderId, accessToken: 'wrong-token' })), 'ORDER_NOT_FOUND')
    const receipt = await ctx.payvora.orders.receipt({ orderId: order.orderId, accessToken: order.accessToken })
    ctx.assert.equal(receipt.amountMinor, 500)
    ctx.assert.equal(receipt.currency, 'usd')
    const finished = await ctx.payvora.orders.get({ orderId: order.orderId, accessToken: order.accessToken })
    ctx.assert.equal(finished.orderStatus, 'fulfilled')
    ctx.assert.equal(finished.fulfillmentStatus, 'succeeded')
  },
}
