import { sleep } from '../safety.js'
import { codeOf, registerGuestService, stripeTokenExpiry, urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const sptSafety: Scenario = {
  id: 'spt-safety',
  description: 'Shared payment tokens reject the wrong amount, currency, expiry, and a second use, then recover from a channel conflict.',
  features: ['catalog', 'guest-orders', 'agent-payments'],
  capabilities: ['sptPayment', 'channelConflictRecovery'],
  realStripeMethods: ['verifySpt', 'confirmSptPayment'],
  revalidates: [],
  requires: ['spt-access'],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    await registerGuestService(ctx, 'doc', 500)
    const low = await openOrder(ctx, 'low')
    const lowToken = await ctx.act.issueGrantedToken({ amountCap: 100, currency: 'usd', expiresAt: stripeTokenExpiry() })
    ctx.assert.equal(await refused(() => ctx.payvora.orders.paySpt({ ...low, sharedPaymentToken: lowToken, idempotencyKey: ctx.ids.idempotency('spt-low') })), 'SPT_AMOUNT_EXCEEDED')
    const attempts = await ctx.payvora.store.listAttempts(low.orderId)
    ctx.assert.equal(attempts.length > 0 && attempts.every((attempt) => !attempt.paymentIntentId), true)
    const wrong = await openOrder(ctx, 'currency')
    const euro = await ctx.act.issueGrantedToken({ amountCap: 500, currency: 'eur', expiresAt: stripeTokenExpiry() })
    ctx.assert.equal(await refused(() => ctx.payvora.orders.paySpt({ ...wrong, sharedPaymentToken: euro, idempotencyKey: ctx.ids.idempotency('spt-euro') })), 'TOKEN_INVALID')
    const stale = await openOrder(ctx, 'expired')
    const expiresAt = new Date(Date.now() + 5000).toISOString()
    const expired = await ctx.act.issueGrantedToken({ amountCap: 500, currency: 'usd', expiresAt })
    await sleep(Date.parse(expiresAt) - Date.now() + 1000)
    ctx.assert.equal(await refused(() => ctx.payvora.orders.paySpt({ ...stale, sharedPaymentToken: expired, idempotencyKey: ctx.ids.idempotency('spt-expired') })), 'TOKEN_EXPIRED')

    const quote = await ctx.payvora.quotes.create({ serviceId: 'doc', input: { name: 'conflict' } })
    const order = await ctx.payvora.orders.create({ quoteId: quote.id, idempotencyKey: ctx.ids.idempotency('conflict-order') })
    if (!order.accessToken) {
      throw new Error('The order access token was not returned')
    }
    await ctx.payvora.orders.payCheckout({ orderId: order.orderId, accessToken: order.accessToken, ...urls, idempotencyKey: ctx.ids.idempotency('conflict-checkout') })
    const token = await ctx.act.issueGrantedToken({ amountCap: 500, currency: 'usd', expiresAt: stripeTokenExpiry() })
    ctx.assert.equal(await refused(() => ctx.payvora.orders.paySpt({ orderId: order.orderId, accessToken: order.accessToken!, sharedPaymentToken: token, idempotencyKey: ctx.ids.idempotency('conflict-spt') })), 'CHANNEL_CONFLICT')
    await ctx.advanceClock(new Date(ctx.clock.now().getTime() + 20 * 60 * 1000))
    const paid = await ctx.payvora.orders.paySpt({ orderId: order.orderId, accessToken: order.accessToken, sharedPaymentToken: token, idempotencyKey: ctx.ids.idempotency('conflict-retry') })
    ctx.assert.equal(paid.paymentStatus, 'paid')
    const again = await openOrder(ctx, 'reuse')
    ctx.assert.equal(await refused(() => ctx.payvora.orders.paySpt({ ...again, sharedPaymentToken: token, idempotencyKey: ctx.ids.idempotency('spt-reuse') })), 'TOKEN_INVALID')
  },
}

async function openOrder(ctx: Parameters<Scenario['run']>[0], name: string) {
  const quote = await ctx.payvora.quotes.create({ serviceId: 'doc', input: { name } })
  const order = await ctx.payvora.orders.create({ quoteId: quote.id, idempotencyKey: ctx.ids.idempotency(`spt-${name}`) })
  if (!order.accessToken) {
    throw new Error('The order access token was not returned')
  }
  return { orderId: order.orderId, accessToken: order.accessToken }
}

async function refused(run: () => Promise<unknown>): Promise<string> {
  try {
    await run()
    return ''
  } catch (error) {
    return codeOf(error)
  }
}
