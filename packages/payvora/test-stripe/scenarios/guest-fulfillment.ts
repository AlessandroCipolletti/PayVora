import { codeOf, registerGuestService, stripeTokenExpiry } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const guestFulfillment: Scenario = {
  id: 'guest-fulfillment',
  description: 'A paid guest order is claimed by the worker and the receipt is readable with the access token.',
  features: ['catalog', 'guest-orders', 'agent-payments'],
  capabilities: ['checkoutFulfillment', 'asyncFulfillment', 'sptPayment'],
  realStripeMethods: ['confirmSptPayment'],
  revalidates: [],
  requires: ['spt-access'],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    await registerGuestService(ctx, 'job', 500, 'async')
    const quote = await ctx.payvora.quotes.create({ serviceId: 'job', input: { name: 'job' } })
    const order = await ctx.payvora.orders.create({ quoteId: quote.id, idempotencyKey: ctx.ids.idempotency('job-order') })
    if (!order.accessToken) {
      throw new Error('The order access token was not returned')
    }
    const token = await ctx.act.issueGrantedToken({ amountCap: 500, currency: 'usd', expiresAt: stripeTokenExpiry() })
    const paid = await ctx.payvora.orders.paySpt({ orderId: order.orderId, accessToken: order.accessToken, sharedPaymentToken: token, idempotencyKey: ctx.ids.idempotency('job-spt') })
    ctx.assert.equal(paid.paymentStatus, 'paid')
    ctx.assert.equal(paid.fulfillmentStatus, 'queued')
    await ctx.events.runWorkerOnce()
    ctx.assert.equal(await refused(() => ctx.payvora.orders.receipt({ orderId: order.orderId, accessToken: 'wrong-token' })), 'ORDER_NOT_FOUND')
    const receipt = await ctx.payvora.orders.receipt({ orderId: order.orderId, accessToken: order.accessToken })
    ctx.assert.equal(receipt.amountMinor, 500)
    ctx.assert.equal(receipt.currency, 'usd')
    const finished = await ctx.payvora.orders.get({ orderId: order.orderId, accessToken: order.accessToken })
    ctx.assert.equal(finished.orderStatus, 'fulfilled')
  },
}

async function refused(run: () => Promise<unknown>): Promise<string> {
  try {
    await run()
    return ''
  } catch (error) {
    return codeOf(error)
  }
}
