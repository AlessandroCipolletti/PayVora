import { assertCharge, rejectionCode, urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const guestCatalogCancelReceipt: Scenario = {
  id: 'guest-catalog-cancel-receipt',
  description: 'Cancel an unpaid one-time catalog guest order, expire its Checkout Session, and verify a paid guest order receipt over HTTP.',
  features: ['catalog', 'guest-orders'],
  capabilities: ['guestCancel', 'guestOneTimeCatalog', 'orderReceipt'],
  realStripeMethods: ['ensureProduct', 'ensureOneTimePrice', 'createCheckoutSession', 'expireCheckoutSession', 'retrieveCheckoutSession'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const stripe = ctx.payvora.stripe
    if (!stripe) {
      throw new Error('Stripe is not configured')
    }

    const offer = await ctx.payvora.catalog.upsertOneTimePrice({
      slug: ctx.ids.slug('guest-report'),
      name: 'Guest report',
      amountCents: 1500,
      creditsGranted: 0,
    })
    await ctx.payvora.catalog.syncOneTimePrice(offer.id)

    const cancelQuote = await ctx.payvora.quotes.create({ oneTimePriceId: offer.id })
    ctx.assert.equal(cancelQuote.oneTimePriceId, offer.id)
    ctx.assert.equal(cancelQuote.amountSubtotalMinor, 1500)
    ctx.assert.equal(cancelQuote.amountTotalMinor, 1500)
    ctx.assert.equal(cancelQuote.currency, 'usd')

    const unpaidOrder = await ctx.payvora.orders.create({
      quoteId: cancelQuote.id,
      idempotencyKey: ctx.ids.idempotency('guest-cancel-order'),
    })
    if (!unpaidOrder.accessToken) {
      throw new Error('The order access token was not returned')
    }
    const unpaidCheckout = await ctx.payvora.orders.payCheckout({
      orderId: unpaidOrder.orderId,
      accessToken: unpaidOrder.accessToken,
      ...urls,
      idempotencyKey: ctx.ids.idempotency('guest-cancel-pay'),
    })
    if (!unpaidCheckout.sessionId) {
      throw new Error('Checkout session was not returned')
    }

    const cancelResponse = await fetch(`${ctx.http.baseUrl}/v1/orders/${unpaidOrder.orderId}/cancel`, {
      method: 'POST',
      headers: { authorization: `Bearer ${unpaidOrder.accessToken}` },
    })
    ctx.assert.equal(cancelResponse.status, 200)
    const canceled = await cancelResponse.json() as { paymentStatus?: string; orderStatus?: string }
    ctx.assert.equal(canceled.paymentStatus, 'canceled')
    ctx.assert.equal(canceled.orderStatus, 'closed')

    const expiredSession = await stripe.retrieveCheckoutSession(unpaidCheckout.sessionId)
    ctx.assert.equal(expiredSession.status, 'expired')

    ctx.assert.equal(await rejectionCode(() => ctx.payvora.orders.cancel({
      orderId: unpaidOrder.orderId,
      accessToken: unpaidOrder.accessToken!,
    })), 'ORDER_NOT_CANCELABLE')

    const paidQuote = await ctx.payvora.quotes.create({ oneTimePriceId: offer.id })
    const paidOrder = await ctx.payvora.orders.create({
      quoteId: paidQuote.id,
      idempotencyKey: ctx.ids.idempotency('guest-paid-order'),
    })
    if (!paidOrder.accessToken) {
      throw new Error('The paid order access token was not returned')
    }
    const paidCheckout = await ctx.payvora.orders.payCheckout({
      orderId: paidOrder.orderId,
      accessToken: paidOrder.accessToken,
      ...urls,
      idempotencyKey: ctx.ids.idempotency('guest-paid-checkout'),
    })
    if (!paidCheckout.sessionId) {
      throw new Error('Paid Checkout session was not returned')
    }

    const paidEvent = ctx.events.waitForEvent('order.paid', (event) => event.data?.orderId === paidOrder.orderId, 15000)
    const fulfilledEvent = ctx.events.waitForEvent('order.fulfilled', (event) => event.data?.orderId === paidOrder.orderId, 15000)
    await ctx.act.completeCheckout(paidCheckout.sessionId)
    await paidEvent
    await fulfilledEvent

    const unauthorizedReceipt = await fetch(`${ctx.http.baseUrl}/v1/orders/${paidOrder.orderId}/receipt`, {
      headers: { authorization: 'Bearer wrong-token' },
    })
    ctx.assert.equal(unauthorizedReceipt.status, 404)

    const receiptResponse = await fetch(`${ctx.http.baseUrl}/v1/orders/${paidOrder.orderId}/receipt`, {
      headers: { authorization: `Bearer ${paidOrder.accessToken}` },
    })
    ctx.assert.equal(receiptResponse.status, 200)
    const receipt = await receiptResponse.json() as {
      orderId?: string
      amountMinor?: number
      subtotalMinor?: number
      discountMinor?: number
      taxMinor?: number
      taxStatus?: string
      currency?: string
      channel?: string
      checkoutSessionId?: string
      paymentIntentId?: string
      paymentStatus?: string
    }
    ctx.assert.equal(receipt.orderId, paidOrder.orderId)
    ctx.assert.equal(receipt.amountMinor, 1500)
    ctx.assert.equal(receipt.subtotalMinor, 1500)
    ctx.assert.equal(receipt.discountMinor, 0)
    ctx.assert.equal(receipt.taxMinor, 0)
    ctx.assert.equal(receipt.taxStatus, 'not_applicable')
    ctx.assert.equal(receipt.currency, 'usd')
    ctx.assert.equal(receipt.channel, 'checkout')
    ctx.assert.equal(receipt.checkoutSessionId, paidCheckout.sessionId)
    ctx.assert.match(String(receipt.paymentIntentId ?? ''), /^pi_/)
    ctx.assert.equal(receipt.paymentStatus, 'paid')

    const payments = await ctx.payvora.admin.listPayments({ oneTimePriceId: offer.id })
    const row = payments.items.find((item: { orderId?: string | null }) => item.orderId === paidOrder.orderId)
    if (!row) {
      throw new Error('Guest catalog payment row was not recorded')
    }
    assertCharge(ctx, row, 1500)

    ctx.assert.equal(await rejectionCode(() => ctx.payvora.orders.cancel({
      orderId: paidOrder.orderId,
      accessToken: paidOrder.accessToken!,
    })), 'ORDER_NOT_CANCELABLE')
  },
}
