import assert from 'node:assert/strict'
import test from 'node:test'
import { PayvoraError } from '../dist/errors.js'
import { FakeStripe } from '../dist/stripe/fake.js'
import { RealStripe } from '../dist/stripe/real.js'
import { createTestPayvora } from '../dist/testing/index.js'

const urls = { successUrl: 'https://app.test/success', cancelUrl: 'https://app.test/cancel' }

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status })
}

function stripeError(code: string): Response {
  return json({ error: { type: 'invalid_request_error', code, message: 'tax' } }, 400)
}

test('real stripe sends automatic tax on new charges and keeps it only when already enabled', async () => {
  const calls: Array<{ url: string; method: string; body: string; idempotency: string }> = []
  let failCode: string | null = null
  let payCode: string | null = null
  const stripe = new RealStripe({
    secretKey: 'sk_test_mock',
    fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url)
      const method = init?.method ?? 'GET'
      const body = typeof init?.body === 'string' ? init.body : ''
      calls.push({ url: target, method, body, idempotency: new Headers(init?.headers).get('Idempotency-Key') ?? '' })
      if (target.includes('/checkout/sessions') && method === 'POST') {
        if (failCode && body.includes('automatic_tax')) return stripeError(failCode)
        return json({ id: 'cs_1', url: 'https://checkout.test/cs_1' })
      }
      if (target.includes('/customers/') && method === 'GET') return json({ id: 'cus_1', tax: { automatic_tax: 'supported' } })
      if (target.endsWith('/invoiceitems')) return json({ id: 'ii_1' })
      if (target.endsWith('/invoices') && method === 'POST') {
        if (failCode && body.includes('automatic_tax')) return stripeError(failCode)
        return json({ id: 'in_1', status: 'draft' })
      }
      if (target.endsWith('/pay')) {
        if (payCode) return stripeError(payCode)
        return json({ id: 'in_1', status: 'paid', amount_paid: 1000 })
      }
      if (target.endsWith('/void')) return json({ id: 'in_1', status: 'void' })
      if (target.endsWith('/subscriptions') && method === 'POST') {
        if (failCode && body.includes('automatic_tax')) return stripeError(failCode)
        return json({ id: 'sub_new', customer: 'cus_1', status: 'active', latest_invoice: { id: 'in_1', hosted_invoice_url: 'https://invoice.test/in_1', payment_intent: { id: 'pi_1', status: 'succeeded' } }, items: { data: [] }, metadata: {} })
      }
      if (target.includes('/subscriptions/sub_off') && method === 'GET') return json({ id: 'sub_off', customer: 'cus_1', status: 'active', items: { data: [{ id: 'si_1', price: { id: 'price_old' } }] }, metadata: {} })
      if (target.includes('/subscriptions/sub_on') && method === 'GET') return json({ id: 'sub_on', customer: 'cus_1', status: 'active', automatic_tax: { enabled: true }, items: { data: [{ id: 'si_1', price: { id: 'price_old' } }] }, metadata: {} })
      if (target.includes('/subscriptions/sub_') && method === 'POST') return json({ id: target.includes('sub_on') ? 'sub_on' : 'sub_off', customer: 'cus_1', status: 'active', items: { data: [{ id: 'si_1', price: { id: 'price_old' } }] }, metadata: {} })
      if (target.endsWith('/subscription_schedules') && method === 'POST') return json({ id: 'sched_1', current_phase: { start_date: 10 } })
      if (target.includes('/subscription_schedules/') && method === 'POST') return json({ id: 'sched_1' })
      if (target.endsWith('/invoices/create_preview')) return json({ amount_due: 1080, currency: 'usd', subtotal: 1000, total: 1080, total_discount_amounts: [{ amount: 100 }], total_taxes: [{ amount: 80 }, { amount: 100 }] })
      if (target.includes('/invoices/in_1') && method === 'GET') return json({ id: 'in_1', hosted_invoice_url: 'https://invoice.test/in_1' })
      return json({ id: 'missing' }, 404)
    }) as typeof fetch,
  })
  const checkout = { successUrl: urls.successUrl, cancelUrl: urls.cancelUrl, metadata: { accountId: 'acct' }, idempotencyKey: 'cs-pay' }
  await stripe.createCheckoutSession({ ...checkout, mode: 'payment', customerId: 'cus_1', priceId: 'price_1', automaticTax: true, billingAddressCollection: 'auto', collectTaxIds: false })
  const payment = decodeURIComponent(calls.at(-1)?.body ?? '')
  assert.match(payment, /automatic_tax\[enabled\]=true/)
  assert.match(payment, /billing_address_collection=auto/)
  assert.match(payment, /tax_id_collection\[enabled\]=false/)
  assert.match(payment, /customer_update\[name\]=auto/)
  assert.match(payment, /customer_update\[address\]=auto/)
  await stripe.createCheckoutSession({ ...checkout, mode: 'subscription', customerId: 'cus_1', priceId: 'price_1', automaticTax: true, idempotencyKey: 'cs-sub' })
  const subscriptionCheckout = decodeURIComponent(calls.at(-1)?.body ?? '')
  assert.match(subscriptionCheckout, /automatic_tax\[enabled\]=true/)
  assert.match(subscriptionCheckout, /billing_address_collection=required/)
  assert.match(subscriptionCheckout, /tax_id_collection\[enabled\]=true/)

  await stripe.payOffSession({ customerId: 'cus_1', priceId: 'price_1', quantity: 1, metadata: { accountId: 'acct' }, idempotencyKey: 'off', automaticTax: true })
  assert.match(decodeURIComponent(calls.find((call) => call.url.endsWith('/invoices') && call.method === 'POST')?.body ?? ''), /automatic_tax\[enabled\]=true/)

  await stripe.createSubscriptionFromCharge({ customerId: 'cus_1', priceId: 'price_1', metadata: { accountId: 'acct' }, automaticTax: true, idempotencyKey: 'from-charge' })
  await stripe.createSubscriptionOffSession({ customerId: 'cus_1', priceId: 'price_1', paymentMethodId: 'pm_1', metadata: { accountId: 'acct' }, offSession: true, idempotencyKey: 'off-sub', automaticTax: true })
  await stripe.createSendInvoiceSubscription({ customerId: 'cus_1', priceId: 'price_1', daysUntilDue: 14, metadata: { accountId: 'acct' }, automaticTax: true, idempotencyKey: 'send' })
  const subscriptionPosts = calls.filter((call) => call.url.endsWith('/subscriptions') && call.method === 'POST').map((call) => decodeURIComponent(call.body))
  assert.equal(subscriptionPosts.length, 3)
  for (const body of subscriptionPosts) {
    assert.match(body, /automatic_tax\[enabled\]=true/)
  }

  await stripe.updateSubscription({ subscriptionId: 'sub_off', metadata: { accountId: 'acct' } })
  const offUpdate = decodeURIComponent(calls.filter((call) => call.url.includes('/subscriptions/sub_off') && call.method === 'POST').at(-1)?.body ?? '')
  assert.doesNotMatch(offUpdate, /automatic_tax/)
  await stripe.chargeSubscriptionAutomatically({ subscriptionId: 'sub_off', paymentMethodId: 'pm_1' })
  const offCharge = decodeURIComponent(calls.filter((call) => call.url.includes('/subscriptions/sub_off') && call.method === 'POST').at(-1)?.body ?? '')
  assert.match(offCharge, /collection_method=charge_automatically/)
  assert.doesNotMatch(offCharge, /automatic_tax/)

  await stripe.updateSubscription({ subscriptionId: 'sub_on', metadata: { accountId: 'acct' } })
  const onUpdate = decodeURIComponent(calls.filter((call) => call.url.includes('/subscriptions/sub_on') && call.method === 'POST').at(-1)?.body ?? '')
  assert.match(onUpdate, /automatic_tax\[enabled\]=true/)
  assert.doesNotMatch(onUpdate, /automatic_tax\[enabled\]=false/)
  await stripe.chargeSubscriptionAutomatically({ subscriptionId: 'sub_on', paymentMethodId: 'pm_1' })
  const onCharge = decodeURIComponent(calls.filter((call) => call.url.includes('/subscriptions/sub_on') && call.method === 'POST').at(-1)?.body ?? '')
  assert.match(onCharge, /automatic_tax\[enabled\]=true/)
  assert.doesNotMatch(onCharge, /automatic_tax\[enabled\]=false/)

  await stripe.createSubscriptionSchedule({ subscriptionId: 'sub_off', currentPriceId: 'price_old', nextPriceId: 'price_new', currentPeriodEnd: 100 })
  const offPhases = decodeURIComponent(calls.filter((call) => call.url.includes('/subscription_schedules/sched_1')).at(-1)?.body ?? '')
  assert.doesNotMatch(offPhases, /automatic_tax/)
  await stripe.createSubscriptionSchedule({ subscriptionId: 'sub_on', currentPriceId: 'price_old', nextPriceId: 'price_new', currentPeriodEnd: 100 })
  const onPhases = decodeURIComponent(calls.filter((call) => call.url.includes('/subscription_schedules/sched_1')).at(-1)?.body ?? '')
  assert.match(onPhases, /phases\[0\]\[automatic_tax\]\[enabled\]=true/)
  assert.match(onPhases, /phases\[1\]\[automatic_tax\]\[enabled\]=true/)
  assert.doesNotMatch(onPhases, /automatic_tax\[enabled\]=false/)

  const preview = await stripe.previewUpcomingInvoice({ subscriptionId: 'sub_on', priceId: 'price_new' })
  assert.equal(preview.subtotal, 1000)
  assert.equal(preview.discount, 100)
  assert.equal(preview.tax, 180)
  assert.equal(preview.total, 1080)
  assert.equal(preview.amountDue, 1080)

  failCode = 'customer_tax_location_invalid'
  calls.length = 0
  const recovered = await stripe.createCheckoutSession({ ...checkout, mode: 'payment', priceId: 'price_1', automaticTax: true, automaticTaxFallback: true, idempotencyKey: 'retry' })
  assert.equal(recovered.untaxedCode, 'customer_tax_location_invalid')
  assert.equal(calls[1]?.idempotency, 'retry:notax')
  const retried = decodeURIComponent(calls[1]?.body ?? '')
  assert.doesNotMatch(retried, /automatic_tax/)
  assert.match(retried, /metadata\[untaxedCode\]=customer_tax_location_invalid/)

  failCode = 'tax_id_invalid'
  await assert.rejects(() => stripe.createCheckoutSession({ ...checkout, mode: 'payment', priceId: 'price_1', automaticTax: true, automaticTaxFallback: true, idempotencyKey: 'bad-id' }), (error: PayvoraError) => error.code === 'STRIPE_ERROR' && error.details.code === 'tax_id_invalid')
  failCode = 'customer_tax_location_invalid'
  await assert.rejects(() => stripe.payOffSession({ customerId: 'cus_1', priceId: 'price_1', quantity: 1, metadata: {}, idempotencyKey: 'fail-off', automaticTax: true }), (error: PayvoraError) => error.code === 'TAX_CALCULATION_FAILED' && error.details.code === 'customer_tax_location_invalid' && error.details.type === 'invalid_request_error')
  failCode = 'stripe_tax_inactive'
  await assert.rejects(() => stripe.createSubscriptionOffSession({ customerId: 'cus_1', priceId: 'price_1', paymentMethodId: 'pm_1', metadata: {}, offSession: true, idempotencyKey: 'fail-sub', automaticTax: true }), (error: PayvoraError) => error.code === 'TAX_CALCULATION_FAILED' && error.details.code === 'stripe_tax_inactive')
  failCode = null
  payCode = 'tax_id_invalid'
  await assert.rejects(() => stripe.payOffSession({ customerId: 'cus_1', priceId: 'price_1', quantity: 1, metadata: {}, idempotencyKey: 'bad-tax-id', automaticTax: true, automaticTaxFallback: true }), (error: PayvoraError) => error.code === 'STRIPE_ERROR' && error.details.code === 'tax_id_invalid')
})

test('fake stripe rounds inclusive and exclusive tax and retries only tax codes', async () => {
  const stripe = new FakeStripe()
  const product = await stripe.ensureProduct({ name: 'Taxed' })
  const exclusive = await stripe.ensureRecurringPrice({ productId: product.id, unitAmount: 1000, currency: 'usd', interval: 'month', lookupKey: 'ex', taxBehavior: 'exclusive' })
  const inclusive = await stripe.ensureRecurringPrice({ productId: product.id, unitAmount: 1000, currency: 'usd', interval: 'month', lookupKey: 'in', taxBehavior: 'inclusive' })
  stripe.taxRateBps = 2000
  const exclusiveSession = await stripe.createCheckoutSession({ mode: 'payment', priceId: exclusive.id, successUrl: urls.successUrl, cancelUrl: urls.cancelUrl, metadata: {}, automaticTax: true, idempotencyKey: 'ex' })
  const exclusiveStored = stripe.sessions.get(exclusiveSession.id)
  assert.equal(exclusiveStored?.amountTax, 200)
  assert.equal(exclusiveStored?.amountTotal, 1200)
  const inclusiveSession = await stripe.createCheckoutSession({ mode: 'payment', priceId: inclusive.id, successUrl: urls.successUrl, cancelUrl: urls.cancelUrl, metadata: {}, automaticTax: true, idempotencyKey: 'in' })
  const inclusiveStored = stripe.sessions.get(inclusiveSession.id)
  assert.equal(inclusiveStored?.amountTax, 167)
  assert.equal(inclusiveStored?.amountTotal, 1000)
  const customer = await stripe.createCustomer({ accountId: 'acct' })
  stripe.customers.get(customer.id)!.country = 'DE'
  stripe.countryRates.set('DE', 1900)
  stripe.taxRateBps = 0
  const local = await stripe.createCheckoutSession({ mode: 'payment', customerId: customer.id, priceId: exclusive.id, successUrl: urls.successUrl, cancelUrl: urls.cancelUrl, metadata: {}, automaticTax: true, idempotencyKey: 'de' })
  assert.equal(stripe.sessions.get(local.id)?.amountTax, 190)
  assert.equal(stripe.sessions.get(local.id)?.amountTotal, 1190)

  stripe.taxOutcome = 'fail'
  stripe.taxErrorCode = 'tax_id_invalid'
  await assert.rejects(() => stripe.createCheckoutSession({ mode: 'payment', priceId: exclusive.id, successUrl: urls.successUrl, cancelUrl: urls.cancelUrl, metadata: {}, automaticTax: true, automaticTaxFallback: true, idempotencyKey: 'id' }), (error: PayvoraError) => error.code === 'STRIPE_ERROR' && error.details.code === 'tax_id_invalid')
  stripe.taxErrorCode = null
  await assert.rejects(() => stripe.payOffSession({ customerId: customer.id, priceId: exclusive.id, quantity: 1, metadata: {}, idempotencyKey: 'no-fallback', automaticTax: true }), (error: PayvoraError) => error.code === 'TAX_CALCULATION_FAILED')
  const untaxed = await stripe.payOffSession({ customerId: customer.id, priceId: exclusive.id, quantity: 1, metadata: {}, idempotencyKey: 'fallback', automaticTax: true, automaticTaxFallback: true })
  assert.equal(untaxed.untaxedCode, 'customer_tax_location_invalid')
  assert.equal(untaxed.amountCents, 1000)
  stripe.taxOutcome = 'inactive'
  const inactive = await stripe.createSubscriptionFromCharge({ customerId: customer.id, priceId: exclusive.id, metadata: { accountId: 'acct' }, automaticTax: true, automaticTaxFallback: true })
  assert.equal(inactive.untaxedCode, 'stripe_tax_inactive')
  assert.equal(inactive.automaticTax, false)
  stripe.taxOutcome = 'ok'
  const taxed = await stripe.createSubscriptionOffSession({ customerId: customer.id, priceId: inclusive.id, paymentMethodId: 'pm_1', metadata: { accountId: 'acct' }, offSession: true, idempotencyKey: 'taxed-sub', automaticTax: true })
  assert.equal(stripe.subscriptions.get(taxed.subscriptionId)?.automaticTax, true)
  await stripe.updateSubscription({ subscriptionId: taxed.subscriptionId, metadata: { kept: '1' } })
  assert.equal(stripe.subscriptions.get(taxed.subscriptionId)?.automaticTax, true)
  const plain = await stripe.createSubscriptionFromCharge({ customerId: customer.id, priceId: exclusive.id, metadata: {} })
  await stripe.updateSubscription({ subscriptionId: plain.id, metadata: { kept: '1' } })
  await stripe.chargeSubscriptionAutomatically({ subscriptionId: plain.id, paymentMethodId: 'pm_1' })
  assert.notEqual(stripe.subscriptions.get(plain.id)?.automaticTax, true)
  stripe.countryRates.clear()
  stripe.taxRateBps = 2000
  const schedule = await stripe.createSubscriptionSchedule({ subscriptionId: taxed.subscriptionId, currentPriceId: inclusive.id, nextPriceId: exclusive.id, currentPeriodEnd: 100 })
  assert.equal(stripe.schedules.get(schedule.id)?.automaticTax, true)
  const preview = await stripe.previewUpcomingInvoice({ subscriptionId: taxed.subscriptionId, priceId: inclusive.id })
  assert.equal(preview.tax, 167)
  assert.equal(preview.total, 1000)
  assert.equal(preview.amountDue, 1000)
})

test('off-session location, untaxed fallback, and checkout discount with exclusive tax', async () => {
  const taxed = await createTestPayvora({ tax: { mode: 'stripe_tax', defaultTaxBehavior: 'exclusive' } })
  taxed.stripe.taxRateBps = 2000
  const plan = await taxed.payvora.catalog.upsertPlan({ slug: 'starter', name: 'Starter', creditsPerPeriod: 1000, displayOrder: 1, fullMonthlyListAmountCents: 3900, discountedMonthlyAmountCents: 1000, annualDisplayMonthlyAmountCents: 800 })
  await taxed.payvora.catalog.syncPlan(plan.id)
  const discount = await taxed.payvora.discounts.upsert({ code: 'SAVE100', kind: 'fixed_amount', amountOffCents: 100, currency: 'usd', usageMode: 'single_global', appliesToSubscription: true })
  if (!discount) throw new Error('missing discount')
  await taxed.payvora.discounts.sync(discount.id)
  const session = await taxed.payvora.checkout.createSubscription({ accountId: 'ws_tax_discount', planId: plan.id, billingInterval: 'month', promotionCode: 'SAVE100', ...urls })
  const stored = taxed.stripe.sessions.get(session.id)
  assert.equal(stored?.automaticTaxApplied, true)
  assert.equal(stored?.billingAddressCollection, 'required')
  assert.equal(stored?.collectTaxIds, true)
  await taxed.payvora.webhooks.handleEvent(taxed.stripe.completeCheckout(session.id))
  const payment = (await taxed.payvora.admin.listPayments('ws_tax_discount')).items.find((item: { type: string }) => item.type === 'initial')
  if (!payment?.metadata) throw new Error('missing payment')
  assert.equal(payment.metadata.discountAmountCents, 100)
  assert.equal(payment.subtotalMinor, 1000)
  assert.equal(payment.discountMinor, 100)
  assert.equal(payment.taxMinor, 180)
  assert.equal(payment.totalMinor, 1080)
  assert.equal(payment.taxStatus, 'taxed')
  assert.equal(payment.amountCents, 1080)
  assert.equal((await taxed.payvora.accounts.get('ws_tax_discount'))?.tax.taxMinor, 180)
  const subscriptionId = (await taxed.payvora.accounts.get('ws_tax_discount'))?.stripeSubscriptionId ?? ''
  taxed.stripe.renewalTaxDisabledReason = 'requires_location_inputs'
  const untaxedEvents: Array<{ type: string; data: { code: string; path: string; amount: number } }> = []
  taxed.payvora.events.on('tax.charged_untaxed', (event) => {
    untaxedEvents.push(event as { type: string; data: { code: string; path: string; amount: number } })
  })
  const renewal = taxed.stripe.emitRenewal(subscriptionId)
  await taxed.payvora.webhooks.handleEvent(renewal)
  assert.equal(untaxedEvents[0]?.data.code, 'requires_location_inputs')
  assert.equal(untaxedEvents[0]?.data.path, 'invoice.paid')
  assert.equal(taxed.stripe.voidedInvoiceIds.includes(String((renewal.data.object as { id: string }).id)), false)
  const audits = await taxed.payvora.admin.listAudit('ws_tax_discount')
  assert.equal(audits.items.some((item: { action: string }) => item.action === 'tax.charged_untaxed'), true)
  const renewalLog = (await taxed.payvora.admin.listPayments('ws_tax_discount')).items.find((item: { type: string }) => item.type === 'renewal')
  if (!renewalLog?.metadata) throw new Error('missing renewal')
  assert.equal(renewalLog.metadata.untaxedCode, 'requires_location_inputs')
  assert.equal(renewalLog.taxStatus, 'untaxed')
  assert.equal(renewalLog.taxMinor, 0)
  await taxed.payvora.close()

  const missing = await createTestPayvora({ tax: { mode: 'stripe_tax', defaultTaxBehavior: 'exclusive' } })
  const locPlan = await missing.payvora.catalog.upsertPlan({ slug: 'starter', name: 'Starter', creditsPerPeriod: 1000, displayOrder: 1, fullMonthlyListAmountCents: 3900, discountedMonthlyAmountCents: 1000, annualDisplayMonthlyAmountCents: 800 })
  await missing.payvora.catalog.syncPlan(locPlan.id)
  const locSubscription = await missing.payvora.checkout.createSubscription({ accountId: 'ws_loc', planId: locPlan.id, billingInterval: 'month', ...urls })
  await missing.payvora.webhooks.handleEvent(missing.stripe.completeCheckout(locSubscription.id))
  const pack = await missing.payvora.catalog.upsertCreditPackage({ slug: 'pack', name: 'Pack', creditsAmount: 10, amountCents: 500 })
  await missing.payvora.catalog.syncCreditPackage(pack.id)
  const opened = await missing.payvora.checkout.createCreditPackage({ accountId: 'ws_loc', packageId: pack.id, ...urls })
  await missing.payvora.webhooks.handleEvent(missing.stripe.completeCheckout(opened.id))
  const customerId = (await missing.payvora.accounts.get('ws_loc'))?.stripeCustomerId ?? ''
  missing.stripe.customerTax.set(customerId, 'unrecognized_location')
  const missingEvents: string[] = []
  missing.payvora.events.on('tax.location_missing', () => {
    missingEvents.push('missing')
  })
  await assert.rejects(() => missing.payvora.purchases.buyCreditPackageOffSession({ accountId: 'ws_loc', packageId: pack.id, ...urls, idempotencyKey: 'loc-fail' }), (error: PayvoraError) => error.code === 'TAX_LOCATION_MISSING' && error.details.customerId === customerId && error.details.path === 'credit_package_off_session')
  assert.deepEqual(missingEvents, ['missing'])
  missing.stripe.customerTax.set(customerId, 'failed')
  await assert.rejects(() => missing.payvora.purchases.buyCreditPackageOffSession({ accountId: 'ws_loc', packageId: pack.id, ...urls, idempotencyKey: 'loc-stripe' }), (error: PayvoraError) => error.code === 'STRIPE_ERROR' && error.details.code === 'failed')
  missing.stripe.customerTax.set(customerId, 'not_collecting')
  missing.stripe.taxRateBps = 2000
  const zero = await missing.payvora.purchases.buyCreditPackageOffSession({ accountId: 'ws_loc', packageId: pack.id, ...urls, idempotencyKey: 'loc-zero' })
  assert.equal(zero.status, 'paid')
  const zeroInvoice = await missing.stripe.retrieveInvoice(zero.invoiceId ?? '')
  assert.equal(zeroInvoice.tax, 0)
  assert.equal(zeroInvoice.automaticTaxEnabled, true)
  assert.equal(zeroInvoice.amountPaid, 500)
  const zeroLog = (await missing.payvora.admin.listPayments('ws_loc')).items.find((item) => item.channel === 'off_session')
  if (!zeroLog) throw new Error('missing payment')
  assert.equal(zeroLog.taxStatus, 'taxed')
  assert.equal(zeroLog.taxMinor, 0)
  await missing.payvora.close()

  const fallback = await createTestPayvora({ tax: { mode: 'stripe_tax', defaultTaxBehavior: 'exclusive', onCalculationError: 'charge_untaxed' } })
  const fallbackPlan = await fallback.payvora.catalog.upsertPlan({ slug: 'starter', name: 'Starter', creditsPerPeriod: 1000, displayOrder: 1, fullMonthlyListAmountCents: 3900, discountedMonthlyAmountCents: 1000, annualDisplayMonthlyAmountCents: 800 })
  await fallback.payvora.catalog.syncPlan(fallbackPlan.id)
  const fallbackSubscription = await fallback.payvora.checkout.createSubscription({ accountId: 'ws_fallback', planId: fallbackPlan.id, billingInterval: 'month', ...urls })
  await fallback.payvora.webhooks.handleEvent(fallback.stripe.completeCheckout(fallbackSubscription.id))
  const fallbackPack = await fallback.payvora.catalog.upsertCreditPackage({ slug: 'pack', name: 'Pack', creditsAmount: 10, amountCents: 500 })
  await fallback.payvora.catalog.syncCreditPackage(fallbackPack.id)
  const fallbackOpened = await fallback.payvora.checkout.createCreditPackage({ accountId: 'ws_fallback', packageId: fallbackPack.id, ...urls })
  await fallback.payvora.webhooks.handleEvent(fallback.stripe.completeCheckout(fallbackOpened.id))
  const fallbackCustomer = (await fallback.payvora.accounts.get('ws_fallback'))?.stripeCustomerId ?? ''
  fallback.stripe.customerTax.set(fallbackCustomer, 'unrecognized_location')
  fallback.stripe.taxRateBps = 2000
  const charged: string[] = []
  fallback.payvora.events.on('tax.charged_untaxed', (event) => {
    charged.push((event as { data: { code: string } }).data.code)
  })
  fallback.stripe.offSessionResult = 'failed'
  const bounced = await fallback.payvora.purchases.buyCreditPackageOffSession({ accountId: 'ws_fallback', packageId: fallbackPack.id, ...urls, idempotencyKey: 'loc-bounced' })
  assert.equal(bounced.status, 'checkout')
  assert.equal(charged.length, 0)
  fallback.stripe.offSessionResult = 'paid'
  const paid = await fallback.payvora.purchases.buyCreditPackageOffSession({ accountId: 'ws_fallback', packageId: fallbackPack.id, ...urls, idempotencyKey: 'loc-untaxed' })
  assert.equal(paid.status, 'paid')
  assert.deepEqual([...charged], ['unrecognized_location'])
  const log = (await fallback.payvora.admin.listPayments('ws_fallback')).items.find((item) => item.channel === 'off_session')
  if (!log?.metadata) throw new Error('missing payment')
  assert.equal(log.amountCents, 500)
  assert.equal(log.metadata.untaxedCode, 'unrecognized_location')
  assert.equal(log.taxStatus, 'untaxed')
  assert.equal(log.taxMinor, 0)
  fallback.stripe.customerTax.set(fallbackCustomer, 'supported')
  fallback.stripe.taxOutcome = 'fail'
  fallback.stripe.taxErrorCode = 'tax_id_invalid'
  await assert.rejects(() => fallback.payvora.purchases.buyCreditPackageOffSession({ accountId: 'ws_fallback', packageId: fallbackPack.id, ...urls, idempotencyKey: 'tax-id' }), (error: PayvoraError) => error.code === 'STRIPE_ERROR' && error.details.code === 'tax_id_invalid')
  fallback.stripe.taxErrorCode = null
  const untaxedCheckout = await fallback.payvora.checkout.createCreditPackage({ accountId: 'ws_fallback', packageId: fallbackPack.id, ...urls, idempotencyKey: 'untaxed-checkout' })
  await fallback.payvora.webhooks.handleEvent(fallback.stripe.completeCheckout(untaxedCheckout.id))
  const checkoutLog = (await fallback.payvora.admin.listPayments('ws_fallback')).items.find((item) => item.metadata?.grantKey === `pack:${untaxedCheckout.id}`)
  if (!checkoutLog?.metadata) throw new Error('missing payment')
  assert.equal(checkoutLog.metadata.untaxedCode, 'customer_tax_location_invalid')
  assert.equal(checkoutLog.taxStatus, 'untaxed')
  assert.equal([...charged].includes('customer_tax_location_invalid'), true)
  await fallback.payvora.close()
})
