import { createBuyer } from '../../dist/buyer/index.js'
import { registerGuestService, urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const guestBuyerHttp: Scenario = {
  id: 'guest-buyer-http',
  description: 'The buyer client lists, quotes, orders, and pays through the local server.',
  features: ['catalog', 'guest-orders'],
  capabilities: ['buyerClient'],
  realStripeMethods: ['createCheckoutSession'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    await registerGuestService(ctx, 'doc', 500)
    const buyer = createBuyer({ baseUrl: ctx.http.baseUrl })
    const listed = await buyer.listServices()
    ctx.assert.equal(listed.status, 200)
    ctx.assert.equal(listed.body.length, 1)
    const quote = await buyer.quote({ serviceId: 'doc', input: { name: 'buyer' } })
    ctx.assert.equal(quote.status, 201)
    ctx.assert.equal(quote.body.amountTotalMinor, 500)
    ctx.assert.equal(quote.body.currency, 'usd')
    const order = await buyer.createOrder(quote.body.id, ctx.ids.idempotency('buyer-order'))
    ctx.assert.equal(order.status, 201)
    const checkout = await buyer.payCheckout(order.body.orderId, order.body.accessToken, urls, ctx.ids.idempotency('buyer-pay'))
    ctx.assert.equal(checkout.status, 201)
    ctx.assert.match(String(checkout.body.url), /checkout\.stripe/)
  },
}
