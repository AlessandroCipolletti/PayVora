import { rejectionCode, urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const idempotency: Scenario = {
  id: 'idempotency',
  description: 'One idempotency key creates one Checkout Session and one payment, and a different request conflicts.',
  features: ['catalog', 'guest-orders'],
  capabilities: ['guestQuoteOrder'],
  realStripeMethods: ['createCheckoutSession', 'ensureProduct', 'ensureOneTimePrice'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const serviceId = ctx.ids.slug('echo')
    await ctx.payvora.registerService({
      id: serviceId,
      version: '1',
      description: 'Suite echo',
      inputSchema: { type: 'object', additionalProperties: false },
      pricing: { type: 'fixed', amountMinor: 1500, currency: 'usd' },
      fulfillment: { mode: 'sync', handler: async () => ({ ok: true }) },
    })
    const quote = await ctx.payvora.quotes.create({ serviceId, input: {} })
    const key = ctx.ids.idempotency('order')
    const created = await ctx.payvora.orders.create({ quoteId: quote.id, idempotencyKey: key })
    const replay = await ctx.payvora.orders.create({ quoteId: quote.id, idempotencyKey: key })
    ctx.assert.equal(replay.orderId, created.orderId)
    ctx.assert.equal(replay.accessTokenReturned, false)
    const other = await ctx.payvora.quotes.create({ serviceId, input: {} })
    ctx.assert.equal(await rejectionCode(() => ctx.payvora.orders.create({ quoteId: other.id, idempotencyKey: key })), 'IDEMPOTENCY_CONFLICT')
    const accessToken = created.accessToken
    if (!accessToken) {
      throw new Error('The order access token was not returned')
    }
    const payKey = ctx.ids.idempotency('pay')
    const first = await ctx.payvora.orders.payCheckout({ orderId: created.orderId, accessToken, idempotencyKey: payKey, ...urls })
    const second = await ctx.payvora.orders.payCheckout({ orderId: created.orderId, accessToken, idempotencyKey: payKey, successUrl: 'https://app.test/other', cancelUrl: urls.cancelUrl })
    ctx.assert.equal(second.sessionId, first.sessionId)
    await ctx.act.completeCheckout(first.sessionId)
    const paid = await ctx.payvora.orders.get({ orderId: created.orderId, accessToken })
    ctx.assert.equal(paid.paymentStatus, 'paid')
    const again = await ctx.payvora.orders.payCheckout({ orderId: created.orderId, accessToken, idempotencyKey: ctx.ids.idempotency('pay-again'), ...urls })
    ctx.assert.equal(again.alreadyPaid, true)
    const payments = await ctx.payvora.admin.listPayments()
    ctx.assert.equal(payments.items.filter((item) => item.orderId === created.orderId && item.type !== 'refund').length, 1)
  },
}
