import { urls } from '../scenario-kit.js'
import type { Scenario, ScenarioContext } from '../types.js'

export const reconcile: Scenario = {
  id: 'reconcile',
  description: 'Expire a stale Checkout Session, retrieve a processing PaymentIntent, and settle a succeeded one once.',
  features: ['catalog', 'guest-orders'],
  capabilities: ['reconcileApply', 'reconcileDryRun'],
  realStripeMethods: ['expireCheckoutSession', 'retrieveCheckoutSession', 'retrievePaymentIntent'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const accountId = ctx.ids.account('reconcile')
    const offer = await ctx.payvora.catalog.upsertOneTimePrice({ slug: ctx.ids.slug('reconcile'), name: 'Reconcile', amountCents: 1200, creditsGranted: 0 })
    await ctx.payvora.catalog.syncOneTimePrice(offer.id)
    const stale = await openCheckout(ctx, 'stale', offer.id, accountId)
    const processing = await openCheckout(ctx, 'processing', offer.id, accountId)
    await ctx.act.attachIntent(processing.orderId, 'processing')
    const succeeded = await openCheckout(ctx, 'succeeded', offer.id, accountId)
    await ctx.act.attachIntent(succeeded.orderId, 'succeeded')
    const released = await openCheckout(ctx, 'released', offer.id, accountId)
    await ctx.act.attachIntent(released.orderId, 'failed')
    const later = new Date(ctx.clock.now().getTime() + 16 * 60 * 1000)
    await ctx.advanceClock(later)
    // Webhook delivery stamps the attempt at the advanced time, so age it past the 15 minute reconcile window.
    await ctx.advanceClock(new Date(ctx.clock.now().getTime() + 16 * 60 * 1000))
    if (!ctx.payvora.stripe) {
      throw new Error('Stripe is not configured')
    }
    const session = await ctx.payvora.stripe.retrieveCheckoutSession(stale.sessionId)
    ctx.assert.equal(session.status, 'expired')
    const payments = await ctx.payvora.admin.listPayments()
    ctx.assert.equal(payments.items.length, 1)
    ctx.assert.equal(payments.items[0]?.orderId, succeeded.orderId)
    const releasedAttempt = (await ctx.payvora.store.listAttempts(released.orderId))[0]
    ctx.assert.equal(releasedAttempt?.state === 'failed' || releasedAttempt?.state === 'canceled', true)
    const again = await ctx.events.runReconcile({ dryRun: false }) as { findings: Array<{ code: string }> }
    ctx.assert.equal(again.findings.some((finding) => finding.code === 'PAYMENT_STILL_PROCESSING'), true)
    ctx.assert.equal((await ctx.payvora.admin.listPayments()).items.length, 1)
  },
}

async function openCheckout(ctx: ScenarioContext, name: string, priceId: string, accountId: string) {
  const quote = await ctx.payvora.quotes.create({ oneTimePriceId: priceId, accountId })
  const order = await ctx.payvora.orders.create({ quoteId: quote.id, idempotencyKey: ctx.ids.idempotency(name) })
  const accessToken = order.accessToken
  if (!accessToken) {
    throw new Error('The order access token was not returned')
  }
  const session = await ctx.payvora.orders.payCheckout({ orderId: order.orderId, accessToken, idempotencyKey: ctx.ids.idempotency(`${name}-pay`), ...urls })
  return { orderId: order.orderId, sessionId: session.sessionId }
}
