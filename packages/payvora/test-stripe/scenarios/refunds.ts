import { ownerHeaders, paidPlan, urls } from '../scenario-kit.js'
import type { Scenario, ScenarioContext } from '../types.js'

export const refunds: Scenario = {
  id: 'refunds',
  description: 'Refund a card payment in full and in part, record one Stripe refund, and create a credit note for an invoice.',
  features: ['catalog', 'subscriptions', 'account-purchases'],
  capabilities: ['adminRefund', 'amountCappedRefund', 'oneTimePrices'],
  realStripeMethods: ['refundPayment', 'createCreditNote'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const accountId = ctx.ids.account('refunds')
    const plan = await paidPlan(ctx, 'Refund plan', 2000, 1500)
    const once = await ctx.payvora.catalog.upsertOneTimePrice({ slug: ctx.ids.slug('export'), name: 'Export', amountCents: 2000, creditsGranted: 0 })
    await ctx.payvora.catalog.syncOneTimePrice(once.id)
    const card = await checkoutOneTime(ctx, accountId, once.id)
    const partial = await ctx.payvora.admin.refund({ paymentLogId: card.id, amountMinor: 500, reason: 'partial' })
    ctx.assert.equal(partial.amount, 500)
    const response = await fetch(`${ctx.http.baseUrl}/v1/admin/refunds`, {
      method: 'POST',
      headers: ownerHeaders(accountId, 'admin'),
      body: JSON.stringify({ paymentLogId: card.id, amountMinor: 1500, reason: 'remainder' }),
    })
    ctx.assert.equal(response.status, 200)
    const updated = payment(await ctx.payvora.admin.listPayments({ accountId }), card.id)
    ctx.assert.equal(updated.refundedAmountCents, 2000)
    ctx.assert.equal(updated.subtotalMinor, 2000)
    ctx.assert.equal(updated.discountMinor, 0)
    ctx.assert.equal(updated.taxMinor, 0)
    ctx.assert.equal(updated.totalMinor, 2000)
    ctx.assert.equal(updated.taxStatus, 'not_applicable')
    const external = await checkoutOneTime(ctx, accountId, once.id)
    const refundRows = () => ctx.payvora.admin.listPayments({ accountId }).then((page) => page.items.filter((item: { type?: string }) => item.type === 'refund').length)
    const before = await refundRows()
    ctx.assert.equal(before, 2)
    await ctx.act.postWebhook(chargeRefunded(ctx, external.providerObjectId, external.amountCents, 'a'))
    await ctx.act.postWebhook(chargeRefunded(ctx, external.providerObjectId, external.amountCents, 'b'))
    const recorded = payment(await ctx.payvora.admin.listPayments({ accountId }), external.id)
    ctx.assert.equal(recorded.refundedAmountCents, external.amountCents)
    ctx.assert.equal(await refundRows(), before)
    const session = await ctx.payvora.checkout.createSubscription({ accountId, planId: plan.id, billingInterval: 'month', ...urls })
    await ctx.act.completeCheckout(session.id)
    const account = await ctx.payvora.accounts.get(accountId)
    ctx.clock.noteShortestInterval('month')
    await ctx.act.renew(account.stripeSubscriptionId)
    let renewal = (await ctx.payvora.admin.listPayments({ accountId })).items.find((item) => item.type === 'renewal')
    const deadline = Date.now() + 45_000
    while (!renewal?.providerObjectId && Date.now() < deadline) {
      await ctx.events.deliverPendingEvents()
      await new Promise((resolve) => setTimeout(resolve, 1000))
      renewal = (await ctx.payvora.admin.listPayments({ accountId })).items.find((item) => item.type === 'renewal')
    }
    if (!renewal?.providerObjectId) {
      throw new Error('Renewal invoice was not recorded')
    }
    await ctx.payvora.admin.refund({ paymentLogId: renewal.id, reason: 'invoice' })
    ctx.assert.equal(await ctx.act.creditNoteCount(renewal.providerObjectId), 1)
  },
}

async function checkoutOneTime(ctx: ScenarioContext, accountId: string, priceId: string) {
  const before = new Set((await ctx.payvora.admin.listPayments({ accountId })).items.map((item: { id: string }) => item.id))
  const session = await ctx.payvora.checkout.createOneTime({ accountId, priceId, ...urls })
  await ctx.act.completeCheckout(session.id)
  const paid = (await ctx.payvora.admin.listPayments({ accountId })).items.find((item) => item.type === 'one_time' && item.providerObjectId && !before.has(item.id))
  if (!paid?.id || !paid.providerObjectId) {
    throw new Error('One-time payment was not recorded')
  }
  return paid as { id: string; providerObjectId: string; amountCents: number }
}

function payment(page: { items: Array<Record<string, any>> }, id: string) {
  const found = page.items.find((item) => item.id === id)
  if (!found) {
    throw new Error('Payment was not recorded')
  }
  return found
}

function chargeRefunded(ctx: ScenarioContext, paymentIntentId: string, amount: number, suffix: string) {
  return {
    id: ctx.ids.idempotency(`charge-refunded-${suffix}`),
    object: 'event',
    api_version: '2026-11-18.endive',
    type: 'charge.refunded',
    data: { object: { id: `ch_${suffix}_${ctx.runId}`, payment_intent: paymentIntentId, amount, amount_refunded: amount, refunded: true, currency: 'usd' } },
  }
}
