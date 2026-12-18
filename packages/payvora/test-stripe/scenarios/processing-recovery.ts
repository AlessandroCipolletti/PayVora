import { assertCharge, urls } from '../scenario-kit.js'
import type { Scenario, ScenarioContext } from '../types.js'

export const processingRecovery: Scenario = {
  id: 'processing-recovery',
  description: 'Recover processing payment attempts via reconcile against Stripe test mode for succeeded, failed, and still-processing intents.',
  features: ['catalog', 'guest-orders'],
  capabilities: ['processingRecovery'],
  realStripeMethods: ['ensureProduct', 'ensureOneTimePrice', 'createCheckoutSession', 'retrievePaymentIntent'],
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
      slug: ctx.ids.slug('proc-recovery'),
      name: 'Processing recovery offer',
      amountCents: 1400,
      creditsGranted: 0,
    })
    await ctx.payvora.catalog.syncOneTimePrice(offer.id)

    const stillProcessing = await openGuestOrder(ctx, 'still-processing', offer.id)
    const processingPi = await ctx.act.attachIntent(stillProcessing.orderId, 'processing')
    const willSucceed = await openGuestOrder(ctx, 'will-succeed', offer.id)
    const succeededPi = await ctx.act.attachIntent(willSucceed.orderId, 'succeeded')
    const willFail = await openGuestOrder(ctx, 'will-fail', offer.id)
    const failedPi = await ctx.act.attachIntent(willFail.orderId, 'failed')

    const processingStatus = (await stripe.retrievePaymentIntent(processingPi)).status
    const succeededStatus = (await stripe.retrievePaymentIntent(succeededPi)).status
    const failedStatus = (await stripe.retrievePaymentIntent(failedPi)).status
    ctx.assert.equal(processingStatus, 'processing')
    ctx.assert.equal(succeededStatus, 'succeeded')
    if (failedStatus === 'succeeded' || failedStatus === 'processing') {
      throw new Error(`Failed intent status was ${failedStatus}`)
    }

    const paidEvent = ctx.events.waitForEvent('order.paid', (event) => event.data?.orderId === willSucceed.orderId, 60000)
    const fulfilledEvent = ctx.events.waitForEvent('order.fulfilled', (event) => event.data?.orderId === willSucceed.orderId, 60000)

    await ctx.advanceClock(new Date(ctx.clock.now().getTime() + 16 * 60 * 1000))
    await paidEvent
    await fulfilledEvent
    // Webhook delivery stamps the attempt at the advanced time, so age it past the 15 minute reconcile window.
    await ctx.advanceClock(new Date(ctx.clock.now().getTime() + 16 * 60 * 1000))

    // Succeeded attempt was settled and fulfilled once.
    const settledOrder = await ctx.payvora.orders.get({ orderId: willSucceed.orderId, accessToken: willSucceed.accessToken })
    ctx.assert.equal(settledOrder.paymentStatus, 'paid')
    ctx.assert.equal(settledOrder.orderStatus, 'fulfilled')
    const payments = await ctx.payvora.admin.listPayments({ oneTimePriceId: offer.id })
    ctx.assert.equal(payments.items.length, 1)
    ctx.assert.equal(payments.items[0]?.orderId, willSucceed.orderId)
    assertCharge(ctx, payments.items[0]!, 1400)

    // Terminal failure released the attempt so the buyer can start a new Checkout Session.
    const failedAttempt = (await ctx.payvora.store.listAttempts(willFail.orderId))[0]
    ctx.assert.equal(failedAttempt?.state === 'failed' || failedAttempt?.state === 'canceled', true)
    const retriedCheckout = await ctx.payvora.orders.payCheckout({
      orderId: willFail.orderId,
      accessToken: willFail.accessToken,
      ...urls,
      idempotencyKey: ctx.ids.idempotency('will-fail-retry'),
    })
    ctx.assert.ok(retriedCheckout.sessionId)

    // Still-processing attempt is reported on reconcile dry-run and apply without double-settling.
    const laterStatus = (await stripe.retrievePaymentIntent(processingPi)).status
    if (laterStatus !== 'processing') {
      throw new Error(`Processing intent status became ${laterStatus}`)
    }
    const dryRun = await ctx.events.runReconcile({ dryRun: true }) as { findings: Array<{ code: string }> }
    ctx.assert.equal(dryRun.findings.some((finding) => finding.code === 'PAYMENT_STILL_PROCESSING'), true)
    const applied = await ctx.events.runReconcile({ dryRun: false }) as { findings: Array<{ code: string }> }
    ctx.assert.equal(applied.findings.some((finding) => finding.code === 'PAYMENT_STILL_PROCESSING'), true)
    ctx.assert.equal((await ctx.payvora.admin.listPayments({ oneTimePriceId: offer.id })).items.length, 1)
  },
}

async function openGuestOrder(ctx: ScenarioContext, name: string, priceId: string) {
  const quote = await ctx.payvora.quotes.create({ oneTimePriceId: priceId })
  const order = await ctx.payvora.orders.create({ quoteId: quote.id, idempotencyKey: ctx.ids.idempotency(name) })
  if (!order.accessToken) {
    throw new Error('Guest order access token was not returned')
  }
  const checkout = await ctx.payvora.orders.payCheckout({
    orderId: order.orderId,
    accessToken: order.accessToken,
    idempotencyKey: ctx.ids.idempotency(`${name}-pay`),
    ...urls,
  })
  return { orderId: order.orderId, accessToken: order.accessToken, sessionId: checkout.sessionId }
}
