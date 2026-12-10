import { codeOf, registerGuestService, urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const guestQuoteOrder: Scenario = {
  id: 'guest-quote-order',
  description: 'A guest quote becomes an order and a Checkout Session, and a frozen quote expires.',
  features: ['catalog', 'guest-orders'],
  capabilities: ['guestQuoteOrder'],
  realStripeMethods: ['createCheckoutSession'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    await registerGuestService(ctx, 'doc', 500)
    const quote = await ctx.payvora.quotes.create({ serviceId: 'doc', input: { name: 'guest' } })
    const order = await ctx.payvora.orders.create({ quoteId: quote.id, idempotencyKey: ctx.ids.idempotency('guest-order') })
    if (!order.accessToken) {
      throw new Error('The order access token was not returned')
    }
    const checkout = await ctx.payvora.orders.payCheckout({ orderId: order.orderId, accessToken: order.accessToken, ...urls, idempotencyKey: ctx.ids.idempotency('guest-pay') })
    const fields = await ctx.act.checkoutFields(checkout.sessionId)
    ctx.assert.match(String(checkout.url), /checkout\.stripe/)
    ctx.assert.equal(fields.amountSubtotal, 500)
    ctx.assert.equal(fields.currency, 'usd')
    ctx.assert.equal(fields.metadata.orderId, order.orderId)
    ctx.assert.equal(fields.metadata.kind, 'order')
    const frozen = await ctx.payvora.quotes.create({ serviceId: 'doc', input: { name: 'later' } })
    await ctx.advanceClock(new Date(ctx.clock.now().getTime() + 16 * 60 * 1000))
    ctx.assert.equal(await refused(() => ctx.payvora.orders.create({ quoteId: frozen.id, idempotencyKey: ctx.ids.idempotency('expired-order') })), 'QUOTE_EXPIRED')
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
