import { registerGuestService, urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const guestStaleCheckout: Scenario = {
  id: 'guest-stale-checkout',
  description: 'A stale Checkout Session is expired on retry, and an unpaid order can be canceled.',
  features: ['catalog', 'guest-orders'],
  capabilities: ['staleCheckoutRetry'],
  realStripeMethods: ['expireCheckoutSession'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    await registerGuestService(ctx, 'doc', 500)
    const quote = await ctx.payvora.quotes.create({ serviceId: 'doc', input: { name: 'stale' } })
    const order = await ctx.payvora.orders.create({ quoteId: quote.id, idempotencyKey: ctx.ids.idempotency('stale-order') })
    if (!order.accessToken) {
      throw new Error('The order access token was not returned')
    }
    const first = await ctx.payvora.orders.payCheckout({ orderId: order.orderId, accessToken: order.accessToken, ...urls, idempotencyKey: ctx.ids.idempotency('stale-pay') })
    const replay = await ctx.payvora.orders.payCheckout({ orderId: order.orderId, accessToken: order.accessToken, ...urls, idempotencyKey: ctx.ids.idempotency('stale-pay') })
    ctx.assert.equal(replay.sessionId, first.sessionId)
    await ctx.advanceClock(new Date(ctx.clock.now().getTime() + 20 * 60 * 1000))
    const second = await ctx.payvora.orders.payCheckout({ orderId: order.orderId, accessToken: order.accessToken, ...urls, idempotencyKey: ctx.ids.idempotency('stale-retry') })
    ctx.assert.equal(first.sessionId === second.sessionId, false)
    const stripe = ctx.payvora.stripe
    if (!stripe) {
      throw new Error('Stripe is not configured')
    }
    ctx.assert.equal((await stripe.retrieveCheckoutSession(first.sessionId)).status, 'expired')
    const cancelQuote = await ctx.payvora.quotes.create({ serviceId: 'doc', input: { name: 'cancel' } })
    const unpaid = await ctx.payvora.orders.create({ quoteId: cancelQuote.id, idempotencyKey: ctx.ids.idempotency('cancel-order') })
    if (!unpaid.accessToken) {
      throw new Error('The unpaid order access token was not returned')
    }
    const started = await ctx.payvora.orders.payCheckout({ orderId: unpaid.orderId, accessToken: unpaid.accessToken, ...urls, idempotencyKey: ctx.ids.idempotency('cancel-pay') })
    const canceled = await ctx.payvora.orders.cancel({ orderId: unpaid.orderId, accessToken: unpaid.accessToken })
    ctx.assert.equal(canceled.paymentStatus, 'canceled')
    ctx.assert.equal((await stripe.retrieveCheckoutSession(started.sessionId)).status, 'expired')
  },
}
