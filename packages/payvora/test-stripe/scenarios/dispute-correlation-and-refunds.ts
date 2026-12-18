import { assertCharge, deliverUntil, forAccount, paidPlan, paymentOf, rejectionCode, subscribe, urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const disputeCorrelationAndRefunds: Scenario = {
  id: 'dispute-correlation-and-refunds',
  description: 'Correlate a Stripe dispute to its payment, order, and purchase; run universal refunds on Checkout and invoice payments; and refund account credits.',
  features: ['catalog', 'subscriptions', 'credits', 'account-purchases', 'guest-orders'],
  capabilities: ['disputeCorrelation', 'universalRefunds', 'creditRefund', 'paymentLogJoinKeys'],
  realStripeMethods: ['createCheckoutSession', 'refundPayment', 'createCreditNote', 'retrieveInvoice'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const accountId = ctx.ids.account('corr-refund')
    const offer = await ctx.payvora.catalog.upsertOneTimePrice({
      slug: ctx.ids.slug('corr-offer'),
      name: 'Correlated export',
      amountCents: 2000,
      creditsGranted: 0,
    })
    await ctx.payvora.catalog.syncOneTimePrice(offer.id)

    // 1. Correlate a Stripe test-mode dispute to payment log, order, and purchase.
    const disputedQuote = await ctx.payvora.quotes.create({ oneTimePriceId: offer.id, accountId })
    const disputedOrder = await ctx.payvora.orders.create({
      quoteId: disputedQuote.id,
      idempotencyKey: ctx.ids.idempotency('dispute-order'),
    })
    if (!disputedOrder.accessToken) {
      throw new Error('Disputed order access token was not returned')
    }
    const disputedCheckout = await ctx.payvora.orders.payCheckout({
      orderId: disputedOrder.orderId,
      accessToken: disputedOrder.accessToken,
      ...urls,
      idempotencyKey: ctx.ids.idempotency('dispute-pay'),
    })
    if (!disputedCheckout.sessionId) {
      throw new Error('Disputed checkout session was not returned')
    }

    const disputeOpened = ctx.events.waitForEvent('dispute.created', (event) => event.data?.orderId === disputedOrder.orderId, 60000)
    await ctx.act.completeCheckout(disputedCheckout.sessionId, { card: 'dispute' })
    await deliverUntil(ctx, async () => {
      const order = await ctx.payvora.orders.get({ orderId: disputedOrder.orderId, accessToken: disputedOrder.accessToken! })
      return Boolean(order.disputeStatus)
    })
    const openedEvent = await disputeOpened
    ctx.assert.equal(openedEvent.data?.orderId, disputedOrder.orderId)
    ctx.assert.ok(typeof openedEvent.data?.purchaseId === 'string' && openedEvent.data.purchaseId.length > 0)
    ctx.assert.ok(typeof openedEvent.data?.paymentLogId === 'string' && openedEvent.data.paymentLogId.length > 0)

    const disputedPayment = (await ctx.payvora.admin.listPayments({ accountId })).items.find(
      (item: { orderId?: string | null; providerObjectId?: string | null }) => item.orderId === disputedOrder.orderId && item.providerObjectId,
    )
    if (!disputedPayment?.providerObjectId) {
      throw new Error('Disputed payment log was not recorded')
    }
    ctx.assert.equal(disputedPayment.id, openedEvent.data?.paymentLogId)
    ctx.assert.equal(disputedPayment.orderId, disputedOrder.orderId)
    ctx.assert.equal(disputedPayment.oneTimePriceId, offer.id)
    ctx.assert.equal(disputedPayment.channel, 'checkout')
    ctx.assert.ok(disputedPayment.disputeStatus)

    ctx.assert.equal(await rejectionCode(() => ctx.payvora.admin.refund({
      orderId: disputedOrder.orderId,
      reason: 'blocked_by_dispute',
    })), 'DISPUTE_OPEN')

    await ctx.act.closeDispute(
      disputedPayment.providerObjectId,
      'won',
      ctx.cards.winningDisputeEvidence.evidence ?? 'winning_evidence',
      disputedPayment.amountCents,
    )
    const afterDisputeOrder = await ctx.payvora.orders.get({
      orderId: disputedOrder.orderId,
      accessToken: disputedOrder.accessToken,
    })
    ctx.assert.equal(afterDisputeOrder.disputeStatus, 'won')
    const afterDisputeLog = (await ctx.payvora.admin.listPayments({ accountId })).items.find(
      (item: { id: string }) => item.id === disputedPayment.id,
    )
    ctx.assert.equal(afterDisputeLog?.disputeStatus, 'won')

    // 2. Universal refund on a non-invoice Checkout payment (by paymentIntentId and paymentLogId).
    const cardSession = await ctx.payvora.checkout.createOneTime({ accountId, priceId: offer.id, ...urls })
    await ctx.act.completeCheckout(cardSession.id)
    const oneTimePayment = (await ctx.payvora.admin.listPayments({ accountId })).items.find(
      (item: { type?: string; orderId?: string | null; providerObjectId?: string | null }) =>
        item.type === 'one_time' && !item.orderId && item.providerObjectId,
    )
    if (!oneTimePayment?.providerObjectId) {
      throw new Error('Non-invoice one-time payment was not recorded')
    }
    assertCharge(ctx, oneTimePayment, 2000)

    const partialRefundEvent = ctx.events.waitForEvent('payment.refunded', forAccount(accountId), 15000)
    const partialRefund = await ctx.payvora.admin.refund({
      paymentIntentId: oneTimePayment.providerObjectId,
      amountMinor: 600,
      reason: 'partial_universal',
    })
    ctx.assert.equal(partialRefund.amount, 600)
    await partialRefundEvent

    const restRefund = await ctx.payvora.admin.refund({
      paymentLogId: oneTimePayment.id,
      reason: 'remainder_universal',
    })
    ctx.assert.equal(restRefund.amount, 1400)
    const updatedOneTime = (await ctx.payvora.admin.listPayments({ accountId })).items.find(
      (item: { id: string }) => item.id === oneTimePayment.id,
    )
    ctx.assert.equal(updatedOneTime?.refundedAmountCents, 2000)

    // 3. Universal refund on an invoice-backed subscription renewal (by stripeInvoiceId).
    const plan = await paidPlan(ctx, 'Universal plan', 2000, 1500, 100)
    const account = await subscribe(ctx, accountId, plan.id)
    ctx.clock.noteShortestInterval('month')
    await ctx.act.renew(account.stripeSubscriptionId!)
    const renewal = await paymentOf(ctx, accountId, 'renewal')
    const invoiceId = renewal.providerObjectId
    if (!invoiceId) {
      throw new Error('Renewal invoice was not recorded')
    }
    ctx.assert.equal(renewal.planId, plan.id)
    ctx.assert.equal(renewal.channel, 'invoice')
    assertCharge(ctx, renewal, 2000)

    const invoiceRefundEvent = ctx.events.waitForEvent('payment.refunded', forAccount(accountId), 15000)
    const invoiceRefund = await ctx.payvora.admin.refund({
      stripeInvoiceId: invoiceId,
      reason: 'invoice_universal',
    })
    ctx.assert.equal(invoiceRefund.amount, 2000)
    await invoiceRefundEvent
    ctx.assert.equal(await ctx.act.creditNoteCount(invoiceId), 1)
    const updatedRenewal = (await ctx.payvora.admin.listPayments({ accountId })).items.find(
      (item: { id: string }) => item.id === renewal.id,
    )
    ctx.assert.equal(updatedRenewal?.refundedAmountCents, 2000)

    // 4. Credit refund on the Stripe-backed account.
    const balanceBefore = (await ctx.payvora.credits.getBalance(accountId)).available
    ctx.assert.equal(balanceBefore, 200)
    const debitKey = ctx.ids.idempotency('credit-debit')
    await ctx.payvora.credits.tryDebit({ accountId, amount: 35, reason: 'job_run', idempotencyKey: debitKey })
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 165)

    const refundKey = ctx.ids.idempotency('credit-refund')
    const creditRefundEvent = ctx.events.waitForEvent('credit.refunded', forAccount(accountId), 15000)
    const creditRefunded = await ctx.payvora.credits.refund({
      accountId,
      amount: 15,
      reason: 'partial_job_failure',
      idempotencyKey: refundKey,
      originalDebitKey: debitKey,
    })
    ctx.assert.equal(creditRefunded.replayed, false)
    ctx.assert.equal((await creditRefundEvent).data?.amount, 15)
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 180)

    const replayed = await ctx.payvora.credits.refund({
      accountId,
      amount: 15,
      reason: 'partial_job_failure',
      idempotencyKey: refundKey,
      originalDebitKey: debitKey,
    })
    ctx.assert.equal(replayed.replayed, true)
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 180)

    const ledger = await ctx.payvora.credits.listLedger({ accountId, kind: 'refund' })
    ctx.assert.equal(ledger.items.some((entry: { amount: number; kind: string }) => entry.kind === 'refund' && entry.amount === 15), true)
  },
}
