// Feature coverage: universalRefunds disputeCorrelation invoiceListing reportingFx automaticTax customerTaxIds discountPolicies
import assert from 'node:assert/strict'
import test from 'node:test'
import { PayvoraError } from '../dist/errors.js'
import { createPayvoraHandler } from '../dist/http/index.js'
import { RealStripe } from '../dist/stripe/real.js'
import { createTestPayvora } from '../dist/testing/index.js'

const urls = { successUrl: 'https://app.test/success', cancelUrl: 'https://app.test/cancel' }

async function subscribed(options: Parameters<typeof createTestPayvora>[0] = {}, accountId = 'ws_money') {
  const ctx = await createTestPayvora(options)
  const plan = await ctx.payvora.catalog.upsertPlan({
    slug: 'starter',
    name: 'Starter',
    creditsPerPeriod: 1000,
    displayOrder: 1,
    fullMonthlyListAmountCents: 3900,
    discountedMonthlyAmountCents: 2900,
    annualDisplayMonthlyAmountCents: 1900,
  })
  await ctx.payvora.catalog.syncPlan(plan.id)
  const session = await ctx.payvora.checkout.createSubscription({ accountId, planId: plan.id, billingInterval: 'month', ...urls })
  await ctx.payvora.webhooks.handleEvent(ctx.stripe.completeCheckout(session.id))
  return { ...ctx, plan, accountId }
}

test('refunds invoices and checkout payments, and an external refund claws unspent credits', async () => {
  const { payvora, stripe, accountId } = await subscribed({ creditClawback: 'unspent_full' })
  const subId = (await payvora.accounts.get(accountId))?.stripeSubscriptionId ?? ''
  await payvora.webhooks.handleEvent(stripe.emitRenewal(subId))
  const before = (await payvora.accounts.get(accountId))?.creditsBalance
  const renewal = (await payvora.admin.listPayments(accountId)).items.find((item: { type: string }) => item.type === 'renewal')
  const partial = await payvora.admin.refund({ stripeInvoiceId: renewal.providerObjectId, amountMinor: 100, creditClawback: 'unspent_full' })
  assert.equal(partial.amount, 100)
  assert.equal((await payvora.accounts.get(accountId))?.creditsBalance, before)
  const invoice = await stripe.retrieveInvoice(renewal.providerObjectId)
  await payvora.webhooks.handleEvent({
    id: 'evt_partial_refund',
    type: 'charge.refunded',
    data: { object: { id: 'ch_partial', payment_intent: invoice.paymentIntentId, invoice: invoice.id, amount: renewal.amountCents, amount_refunded: 100, refunded: false, currency: 'usd' } },
  })
  assert.equal((await payvora.store.getPayment(renewal.id)).refundedAmountCents, 100)
  await payvora.admin.refund({ paymentLogId: renewal.id, creditClawback: 'unspent_full' })
  assert.equal((await payvora.accounts.get(accountId))?.creditsBalance, 1000)

  const pack = await payvora.catalog.upsertCreditPackage({ slug: 'pack', name: 'Pack', creditsAmount: 30, amountCents: 500 })
  await payvora.catalog.syncCreditPackage(pack.id)
  const session = await payvora.checkout.createCreditPackage({ accountId, packageId: pack.id, ...urls })
  await payvora.webhooks.handleEvent(stripe.completeCheckout(session.id))
  const checkoutLog = (await payvora.admin.listPayments(accountId)).items.find((item: { type: string; channel: string }) => item.type === 'credit_package' && item.channel === 'checkout')
  await payvora.admin.refund({ paymentIntentId: checkoutLog.providerObjectId, creditClawback: 'unspent_bonus_only' })
  assert.equal((await payvora.credits.getBalance(accountId)).byBucket.topup, 30)
  const bought = await payvora.purchases.buyCreditPackageOffSession({ accountId, packageId: pack.id, ...urls, idempotencyKey: 'pack-external' })
  assert.equal(bought.status, 'paid')
  const external = await stripe.retrieveInvoice(bought.invoiceId ?? '')
  await payvora.webhooks.handleEvent({
    id: 'evt_full_refund',
    type: 'charge.refunded',
    data: { object: { id: 'ch_full', payment_intent: external.paymentIntentId, invoice: external.id, amount: 500, amount_refunded: 500, refunded: true, currency: 'usd' } },
  })
  assert.equal((await payvora.credits.getBalance(accountId)).byBucket.topup, 30)
  await payvora.close()
})

test('disputes block refunds across invoices and purchases', async () => {
  const { payvora, stripe, accountId } = await subscribed({}, 'ws_dispute')
  const subId = (await payvora.accounts.get(accountId))?.stripeSubscriptionId ?? ''
  await payvora.webhooks.handleEvent(stripe.emitRenewal(subId))
  const renewal = (await payvora.admin.listPayments(accountId)).items.find((item: { type: string }) => item.type === 'renewal')
  const invoiceId = renewal?.providerObjectId
  if (!invoiceId) throw new Error('missing invoice')
  const invoice = await stripe.retrieveInvoice(invoiceId)
  await payvora.webhooks.handleEvent({
    id: 'evt_dispute_invoice',
    type: 'charge.dispute.created',
    data: { object: { payment_intent: invoice.paymentIntentId, invoice: invoice.id, status: 'needs_response', amount: renewal.amountCents } },
  })
  await assert.rejects(() => payvora.admin.refund({ stripeInvoiceId: invoice.id }), (error: PayvoraError) => error.code === 'DISPUTE_OPEN')
  const listed = await payvora.invoices.list({ accountId })
  assert.equal(listed.length > 0, true)
  assert.match(listed[0].hostedInvoiceUrl ?? '', /invoice\.stripe\.test/)
  const one = await payvora.invoices.get({ accountId, invoiceId: invoice.id })
  assert.equal(one.status, 'paid')
  const added = await payvora.accounts.addTaxId({ accountId, type: 'eu_vat', value: 'DE123456789' })
  assert.equal((await payvora.accounts.listTaxIds(accountId)).length, 1)
  const handler = createPayvoraHandler({ payvora, authenticate: async () => ({ accountId, isOwner: true }) })
  const httpInvoices = await handler(new Request(`http://merchant.test/v1/accounts/${accountId}/invoices`))
  assert.equal(httpInvoices.status, 200)
  const httpTaxIds = await handler(new Request(`http://merchant.test/v1/accounts/${accountId}/tax-ids`))
  assert.equal(httpTaxIds.status, 200)
  const httpDelete = await handler(new Request(`http://merchant.test/v1/accounts/${accountId}/tax-ids/${added.id}`, { method: 'DELETE' }))
  assert.equal(httpDelete.status, 200)
  assert.equal((await payvora.accounts.listTaxIds(accountId)).length, 0)
  await payvora.close()
})

test('reporting currency, automatic tax, and discount rules', async () => {
  const fx = await subscribed({ reportingCurrency: 'eur', fxRateProvider: () => 2 }, 'ws_fx')
  const subId = (await fx.payvora.accounts.get(fx.accountId))?.stripeSubscriptionId ?? ''
  await fx.payvora.webhooks.handleEvent(fx.stripe.emitRenewal(subId))
  const renewal = (await fx.payvora.admin.listPayments(fx.accountId)).items.find((item: { type: string }) => item.type === 'renewal')
  assert.equal(renewal.reportingCurrency, 'eur')
  assert.equal(renewal.reportingAmountCents, renewal.amountCents * 2)
  await fx.payvora.close()

  const taxed = await subscribed({ automaticTax: true }, 'ws_tax')
  const session = [...taxed.stripe.sessions.values()].at(-1)
  assert.equal(session?.automaticTaxApplied, true)
  taxed.stripe.taxOutcome = 'fail'
  await assert.rejects(() => taxed.payvora.checkout.createSubscription({ accountId: 'ws_tax_fail', planId: taxed.plan.id, billingInterval: 'month', ...urls }))
  await taxed.payvora.close()
  const fallback = await subscribed({ automaticTax: true, automaticTaxFallback: true }, 'ws_tax_fallback')
  fallback.stripe.taxOutcome = 'fail'
  const recovered = await fallback.payvora.checkout.createSubscription({ accountId: 'ws_tax_ok', planId: fallback.plan.id, billingInterval: 'month', ...urls })
  assert.equal(fallback.stripe.sessions.get(recovered.id)?.automaticTaxApplied, false)
  await fallback.payvora.close()

  const { payvora, stripe, plan, accountId } = await subscribed({}, 'ws_discount')
  const other = await payvora.catalog.upsertPlan({ slug: 'pro', name: 'Pro', creditsPerPeriod: 2000, displayOrder: 2, fullMonthlyListAmountCents: 7900, discountedMonthlyAmountCents: 5900, annualDisplayMonthlyAmountCents: 3900 })
  const repeating = await payvora.discounts.upsert({ code: 'REPEAT', kind: 'percent', percentOff: 10, duration: 'repeating', durationInMonths: 3, restrictedPlanIds: [plan.id], policy: 'first_subscription_only', usageMode: 'single_global' })
  assert.equal(repeating.duration, 'repeating')
  await assert.rejects(() => payvora.discounts.validate({ code: 'REPEAT', context: 'subscription', planId: plan.id, accountId }), (error: PayvoraError) => error.code === 'DISCOUNT_CODE_NOT_APPLICABLE')
  const open = await payvora.discounts.validate({ code: 'REPEAT', context: 'subscription', planId: plan.id, accountId: 'ws_new' })
  assert.equal(open.code, 'REPEAT')
  await assert.rejects(() => payvora.discounts.validate({ code: 'REPEAT', context: 'subscription', planId: other.id, accountId: 'ws_new' }), (error: PayvoraError) => error.code === 'DISCOUNT_CODE_NOT_APPLICABLE')
  await payvora.discounts.sync(repeating.id)
  await payvora.discounts.upsert({ code: 'REPEAT', kind: 'percent', percentOff: 20, duration: 'repeating', durationInMonths: 3, restrictedPlanIds: [plan.id], usageMode: 'single_global' })
  const resynced = await payvora.discounts.sync(repeating.id)
  assert.notEqual(resynced.stripeCouponId, null)
  assert.equal(stripe.coupons.size, 2)

  await payvora.discounts.upsert({ code: 'EURO', kind: 'fixed_amount', amountOffCents: 500, currency: 'eur', usageMode: 'single_global', appliesToSubscription: true })
  await assert.rejects(() => payvora.discounts.validate({ code: 'EURO', context: 'subscription', planId: plan.id, currency: 'usd', accountId: 'ws_new' }), (error: PayvoraError) => error.code === 'CURRENCY_MISMATCH')
  await payvora.discounts.upsert({ code: 'BIG', kind: 'percent', percentOff: 25, usageMode: 'single_global', appliesToOneTime: true })
  await payvora.discounts.upsert({ code: 'SMALL', kind: 'percent', percentOff: 10, usageMode: 'single_global' })
  const best = await payvora.discounts.resolveBestOffer({ accountId: 'ws_new', planId: plan.id, currency: 'usd', subtotalCents: 1000, candidates: ['SMALL', 'EURO', 'BIG'] })
  assert.equal(best?.code, 'BIG')
  assert.equal(best?.discountAmountCents, 250)
  const once = await payvora.catalog.upsertOneTimePrice({ slug: 'addon', name: 'Addon', amountCents: 1000, currency: 'usd', creditsGranted: 5 })
  await payvora.catalog.syncOneTimePrice(once.id)
  await assert.rejects(() => payvora.checkout.createOneTime({ accountId, priceId: once.id, promotionCode: 'SMALL', ...urls }), (error: PayvoraError) => error.code === 'DISCOUNT_CODE_NOT_APPLICABLE')
  const priced = await payvora.checkout.createOneTime({ accountId, priceId: once.id, promotionCode: 'BIG', userId: 'user_1', ...urls })
  assert.ok(priced.url)
  await payvora.webhooks.handleEvent(stripe.completeCheckout(priced.id))
  await assert.rejects(() => payvora.discounts.validate({ code: 'BIG', context: 'one_time', userId: 'user_2' }), (error: PayvoraError) => error.code === 'DISCOUNT_ALREADY_USED')
  await assert.rejects(() => payvora.checkout.createSubscription({ accountId: 'ws_promo_clash', planId: plan.id, billingInterval: 'month', promotionCode: 'SMALL', allowPromotionCodes: true, userId: 'user_2', ...urls }))
  const promoted = await payvora.checkout.createSubscription({ accountId: 'ws_promo_open', planId: plan.id, billingInterval: 'month', allowPromotionCodes: true, ...urls })
  assert.equal(stripe.sessions.get(promoted.id)?.allowPromotionCodes, true)
  await payvora.close()
})

test('real stripe sends automatic tax, repeating coupons, invoice queries, and tax IDs', async () => {
  const calls: Array<{ url: string; method: string; body: string }> = []
  const stripe = new RealStripe({
    secretKey: 'sk_test_mock',
    fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url)
      const method = init?.method ?? 'GET'
      const body = typeof init?.body === 'string' ? init.body : ''
      calls.push({ url: target, method, body })
      if (target.includes('/coupons')) return new Response(JSON.stringify({ id: 'cpn_1' }), { status: 200 })
      if (target.includes('/checkout/sessions')) return new Response(JSON.stringify({ id: 'cs_1', url: 'https://checkout.stripe.test/cs_1' }), { status: 200 })
      if (target.includes('/invoices')) return new Response(JSON.stringify({ data: [{ id: 'in_1', customer: 'cus_1', status: 'paid', amount_paid: 1000, currency: 'usd' }] }), { status: 200 })
      if (target.includes('/tax_ids')) return new Response(JSON.stringify({ id: 'txi_1', type: 'eu_vat', value: 'DE123' }), { status: 200 })
      return new Response(JSON.stringify({}), { status: 200 })
    }) as typeof fetch,
  })
  await stripe.createCoupon({ percentOff: 15, duration: 'repeating', durationInMonths: 3 })
  await stripe.createCheckoutSession({ mode: 'subscription', customerId: 'cus_1', priceId: 'price_1', successUrl: urls.successUrl, cancelUrl: urls.cancelUrl, metadata: {}, allowPromotionCodes: true, automaticTax: true, idempotencyKey: 'k1' })
  const invoices = await stripe.listInvoices({ customerId: 'cus_1', status: 'paid', limit: 5 })
  const taxId = await stripe.createTaxId({ customerId: 'cus_1', type: 'eu_vat', value: 'DE123' })
  assert.equal(invoices[0]?.id, 'in_1')
  assert.equal(taxId.id, 'txi_1')
  assert.match(calls[0]?.body ?? '', /duration=repeating/)
  assert.match(calls[0]?.body ?? '', /duration_in_months=3/)
  assert.match(calls[1]?.body ?? '', /automatic_tax%5Benabled%5D=true/)
  assert.match(calls[1]?.body ?? '', /allow_promotion_codes=true/)
})
