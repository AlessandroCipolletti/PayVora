import assert from 'node:assert/strict'
import test from 'node:test'
import { RealStripe } from '../dist/stripe/real.js'
import { checkoutTax } from '../dist/server/modules/tax-record.js'
import { createTestPayvora } from '../dist/testing/index.js'

const urls = { successUrl: 'https://app.test/success', cancelUrl: 'https://app.test/cancel' }

test('quotes name the tax treatment and checkout stores the session breakdown', async () => {
  const off = await createTestPayvora()
  await off.payvora.registerService({
    id: 'doc',
    version: '1.0',
    description: 'Document',
    inputSchema: { type: 'object', additionalProperties: true },
    pricing: { type: 'fixed', amountMinor: 500, currency: 'usd' },
    fulfillment: { mode: 'sync', handler: async () => ({ ok: true }) },
  })
  const plain = await off.payvora.quotes.create({ serviceId: 'doc', input: {} })
  assert.equal(plain.taxTreatment, 'none')
  assert.equal(plain.amountSubtotalMinor, 500)
  assert.equal(plain.taxMinor, 0)
  assert.equal(plain.amountTotalMinor, 500)
  const plainOrder = await off.payvora.orders.create({ quoteId: plain.id, idempotencyKey: 'off-order' })
  const plainSession = await off.payvora.orders.payCheckout({ orderId: plainOrder.orderId, accessToken: plainOrder.accessToken!, ...urls, idempotencyKey: 'off-pay' })
  await off.payvora.webhooks.handleEvent(off.stripe.completeCheckout(plainSession.sessionId))
  const plainReceipt = await off.payvora.orders.receipt({ orderId: plainOrder.orderId, accessToken: plainOrder.accessToken! })
  assert.equal(plainReceipt.taxStatus, 'not_applicable')
  assert.equal(plainReceipt.taxMinor, 0)
  assert.equal(plainReceipt.amountMinor, 500)
  const plainLlms = await off.payvora.discovery.merchantLlms()
  assert.match(plainLlms, /doc \(1.0\): Document; tax none/)
  await off.payvora.close()

  const taxed = await createTestPayvora({ tax: { mode: 'stripe_tax', defaultTaxBehavior: 'exclusive' }, reportingCurrency: 'eur', fxRateProvider: () => 2 })
  taxed.stripe.taxRateBps = 2000
  const offer = await taxed.payvora.catalog.upsertOneTimePrice({ slug: 'once', name: 'Once', amountCents: 1000, taxBehavior: 'inclusive' })
  await taxed.payvora.catalog.syncOneTimePrice(offer.id)
  const included = await taxed.payvora.quotes.create({ oneTimePriceId: offer.id, input: {} })
  assert.equal(included.taxTreatment, 'included')
  assert.equal(included.amountTotalMinor, 1000)
  assert.equal(included.taxMinor, 0)
  const added = await taxed.payvora.catalog.upsertOneTimePrice({ slug: 'added', name: 'Added', amountCents: 1000, taxBehavior: 'exclusive' })
  await taxed.payvora.catalog.syncOneTimePrice(added.id)
  const exclusive = await taxed.payvora.quotes.create({ oneTimePriceId: added.id, input: {} })
  assert.equal(exclusive.taxTreatment, 'added_at_checkout')
  assert.equal(exclusive.amountSubtotalMinor, 1000)
  assert.equal(exclusive.amountTotalMinor, 1000)
  const order = await taxed.payvora.orders.create({ quoteId: exclusive.id, idempotencyKey: 'tax-order' })
  const session = await taxed.payvora.orders.payCheckout({ orderId: order.orderId, accessToken: order.accessToken!, ...urls, idempotencyKey: 'tax-pay' })
  await taxed.payvora.webhooks.handleEvent(taxed.stripe.completeCheckout(session.sessionId))
  const receipt = await taxed.payvora.orders.receipt({ orderId: order.orderId, accessToken: order.accessToken! })
  assert.equal(receipt.subtotalMinor, 1000)
  assert.equal(receipt.discountMinor, 0)
  assert.equal(receipt.taxMinor, 200)
  assert.equal(receipt.amountMinor, 1200)
  assert.equal(receipt.taxStatus, 'taxed')
  const payment = (await taxed.payvora.admin.listPayments()).items.find((item: { orderId: string; type: string }) => item.orderId === order.orderId && item.type !== 'refund')
  assert.equal(payment.taxMinor, 200)
  assert.equal(payment.totalMinor, 1200)
  assert.equal(payment.reportingCurrency, 'eur')
  assert.equal(payment.reportingTotalCents, 2400)
  assert.equal(payment.reportingTaxCents, 400)
  const storedOrder = await taxed.payvora.orders.get({ orderId: order.orderId, accessToken: order.accessToken! })
  assert.equal(storedOrder.reportingTotalMinor, 2400)
  assert.equal(storedOrder.reportingTaxMinor, 400)
  const purchase = await taxed.payvora.store.findPurchaseByOrder(order.orderId)
  assert.equal(purchase.taxMinor, 200)
  assert.equal(purchase.totalMinor, 1200)
  assert.equal(purchase.reportingTaxMinor, 400)
  const partial = await taxed.payvora.orders.requestRefund({ orderId: order.orderId, accessToken: order.accessToken!, amountMinor: 600 })
  assert.equal(partial.amount, 600)
  const estimated = (await taxed.payvora.admin.listPayments()).items.find((item: { orderId: string; type: string }) => item.orderId === order.orderId && item.type === 'refund')
  assert.equal(estimated.taxMinor, 100)
  assert.equal(estimated.taxEstimated, true)
  assert.equal(taxed.stripe.creditNotes.length, 0)
  const llms = await taxed.payvora.discovery.merchantLlms()
  assert.match(llms, /added_at_checkout/)
  assert.match(llms, /final amount with no tax added/)
  assert.equal(taxed.payvora.discovery.paymentCapabilities().tax.spt, 'final_amount_no_tax')
  await taxed.payvora.close()
})

test('invoice refunds record Stripe tax and checkout refunds record an estimate', async () => {
  const fixture = await createTestPayvora({ tax: { mode: 'stripe_tax', defaultTaxBehavior: 'exclusive' } })
  fixture.stripe.taxRateBps = 2000
  const plan = await fixture.payvora.catalog.upsertPlan({ slug: 'starter', name: 'Starter', creditsPerPeriod: 1000, displayOrder: 1, fullMonthlyListAmountCents: 3900, discountedMonthlyAmountCents: 1000, annualDisplayMonthlyAmountCents: 800 })
  await fixture.payvora.catalog.syncPlan(plan.id)
  const session = await fixture.payvora.checkout.createSubscription({ accountId: 'ws_tax_record', planId: plan.id, billingInterval: 'month', ...urls })
  const renewed: Array<{ data: { taxStatus: string; taxMinor: number | null } }> = []
  const created: Array<{ data: { taxStatus: string; taxMinor: number | null; subtotalMinor: number | null; totalMinor: number | null } }> = []
  fixture.payvora.events.on('subscription.renewed', (event) => {
    renewed.push(event as { data: { taxStatus: string; taxMinor: number | null } })
  })
  fixture.payvora.events.on('subscription.created', (event) => {
    created.push(event as { data: { taxStatus: string; taxMinor: number | null; subtotalMinor: number | null; totalMinor: number | null } })
  })
  await fixture.payvora.webhooks.handleEvent(fixture.stripe.completeCheckout(session.id))
  assert.equal(created[0]?.data.taxStatus, 'taxed')
  assert.equal(created[0]?.data.subtotalMinor, 1000)
  assert.equal(created[0]?.data.taxMinor, 200)
  assert.equal(created[0]?.data.totalMinor, 1200)
  const subscriptionId = (await fixture.payvora.accounts.get('ws_tax_record'))?.stripeSubscriptionId ?? ''
  await fixture.payvora.webhooks.handleEvent(fixture.stripe.emitRenewal(subscriptionId))
  assert.equal(renewed[0]?.data.taxStatus, 'taxed')
  assert.equal(renewed[0]?.data.taxMinor, 200)
  const billing = await fixture.payvora.accounts.get('ws_tax_record')
  assert.equal(billing?.tax.taxStatus, 'taxed')
  assert.equal(billing?.tax.taxMinor, 200)
  const renewal = (await fixture.payvora.admin.listPayments('ws_tax_record')).items.find((item: { type: string }) => item.type === 'renewal')
  await fixture.payvora.admin.refund({ paymentLogId: renewal.id })
  assert.equal(fixture.stripe.creditNotes.length, 1)
  assert.equal(fixture.stripe.creditNotes[0]?.refundId.startsWith('re_'), true)
  const invoiceRefund = (await fixture.payvora.admin.listPayments('ws_tax_record')).items.find((item: { type: string; metadata?: { paymentLogId?: string } }) => item.type === 'refund' && item.metadata?.paymentLogId === renewal.id)
  assert.equal(invoiceRefund.taxMinor, 200)
  assert.equal(invoiceRefund.taxEstimated, false)

  const pack = await fixture.payvora.catalog.upsertCreditPackage({ slug: 'pack', name: 'Pack', creditsAmount: 10, amountCents: 500 })
  await fixture.payvora.catalog.syncCreditPackage(pack.id)
  const checkout = await fixture.payvora.checkout.createCreditPackage({ accountId: 'ws_tax_record', packageId: pack.id, ...urls })
  await fixture.payvora.webhooks.handleEvent(fixture.stripe.completeCheckout(checkout.id))
  const packLog = (await fixture.payvora.admin.listPayments('ws_tax_record')).items.find((item: { type: string; channel: string }) => item.type === 'credit_package' && item.channel === 'checkout')
  assert.equal(packLog.taxStatus, 'taxed')
  assert.equal(packLog.taxMinor, 100)
  await fixture.payvora.admin.refund({ paymentLogId: packLog.id })
  assert.equal(fixture.stripe.creditNotes.length, 1)
  const checkoutRefund = (await fixture.payvora.admin.listPayments('ws_tax_record')).items.find((item: { type: string; metadata?: { paymentLogId?: string } }) => item.type === 'refund' && item.metadata?.paymentLogId === packLog.id)
  assert.equal(checkoutRefund.taxMinor, 100)
  assert.equal(checkoutRefund.taxEstimated, true)
  const customerId = (await fixture.payvora.accounts.get('ws_tax_record'))?.stripeCustomerId ?? ''
  fixture.stripe.customerTax.set(customerId, 'not_collecting')
  const zero = await fixture.payvora.purchases.buyCreditPackageOffSession({ accountId: 'ws_tax_record', packageId: pack.id, ...urls, idempotencyKey: 'zero-tax' })
  assert.equal(zero.status, 'paid')
  const zeroLog = (await fixture.payvora.admin.listPayments('ws_tax_record')).items.find((item: { channel: string }) => item.channel === 'off_session')
  assert.equal(zeroLog.taxStatus, 'taxed')
  assert.equal(zeroLog.taxMinor, 0)
  const invoice = await fixture.stripe.retrieveInvoice(zero.invoiceId ?? '')
  assert.equal(invoice.tax, 0)
  assert.equal(invoice.automaticTaxEnabled, true)
  const listed = await fixture.payvora.invoices.list({ accountId: 'ws_tax_record' })
  const renewalInvoice = listed.find((item: { tax: number | null }) => item.tax === 200)
  assert.ok(renewalInvoice)
  assert.equal(renewalInvoice.subtotal, 1000)
  assert.equal(renewalInvoice.discount, 0)
  assert.equal(renewalInvoice.total, 1200)
  assert.equal(renewalInvoice.taxStatus, 'taxed')
  await fixture.payvora.close()
})

test('a PaymentIntent settlement and a contract invoice keep the Stripe breakdown', async () => {
  const taxed = await createTestPayvora({ tax: { mode: 'stripe_tax', defaultTaxBehavior: 'exclusive' } })
  taxed.stripe.taxRateBps = 2000
  const offer = await taxed.payvora.catalog.upsertOneTimePrice({ slug: 'race', name: 'Race', amountCents: 1000, taxBehavior: 'exclusive' })
  await taxed.payvora.catalog.syncOneTimePrice(offer.id)
  const quote = await taxed.payvora.quotes.create({ oneTimePriceId: offer.id, input: {} })
  const order = await taxed.payvora.orders.create({ quoteId: quote.id, idempotencyKey: 'race-order' })
  const session = await taxed.payvora.orders.payCheckout({ orderId: order.orderId, accessToken: order.accessToken!, ...urls, idempotencyKey: 'race-pay' })
  const attempt = (await taxed.payvora.store.listAttempts(order.orderId))[0]
  assert.equal(attempt.checkoutSessionId, session.sessionId)
  await taxed.payvora.store.updateAttempt(attempt.id, { paymentIntentId: 'pi_race' })
  await taxed.payvora.webhooks.handleEvent({ id: 'evt_race', type: 'payment_intent.succeeded', data: { object: { id: 'pi_race' } } })
  const raced = await taxed.payvora.orders.receipt({ orderId: order.orderId, accessToken: order.accessToken! })
  assert.equal(raced.subtotalMinor, 1000)
  assert.equal(raced.taxMinor, 200)
  assert.equal(raced.amountMinor, 1200)
  assert.equal(raced.taxStatus, 'taxed')
  await taxed.payvora.accounts.ensure('ws_contract_tax')
  await taxed.payvora.admin.createCustomContract({ accountId: 'ws_contract_tax', name: 'Deal', creditsPerPeriod: 10, unitAmountMinor: 1000, currency: 'usd', interval: 'month', collectionMethod: 'checkout', ...urls })
  const sessionId = [...taxed.stripe.sessions.keys()].at(-1)!
  await taxed.payvora.webhooks.handleEvent(taxed.stripe.completeCheckout(sessionId))
  const checkoutContract = (await taxed.payvora.admin.listPayments('ws_contract_tax')).items.find((item: { type: string }) => item.type === 'initial')
  assert.equal(checkoutContract.taxStatus, 'taxed')
  assert.equal(checkoutContract.taxMinor, 200)
  assert.equal(checkoutContract.totalMinor, 1200)
  const sent = await taxed.payvora.admin.createCustomContract({ accountId: 'ws_contract_invoice', name: 'Invoice deal', creditsPerPeriod: 10, unitAmountMinor: 1000, currency: 'usd', interval: 'month', collectionMethod: 'send_invoice' })
  const contract = sent.contract as { stripeInvoiceId: string }
  await taxed.payvora.webhooks.handleEvent(taxed.stripe.payContractInvoice(contract.stripeInvoiceId, { type: 'bank_transfer' }))
  const invoiceContract = (await taxed.payvora.admin.listPayments('ws_contract_invoice')).items.find((item: { channel: string }) => item.channel === 'invoice')
  assert.equal(invoiceContract.taxStatus, 'taxed')
  assert.equal(invoiceContract.subtotalMinor, 1000)
  assert.equal(invoiceContract.taxMinor, 200)
  assert.equal(invoiceContract.totalMinor, 1200)
  const missing = checkoutTax({ amount_subtotal: 1000, amount_total: 1000 }, { mode: 'stripe_tax', defaultTaxBehavior: 'exclusive', defaultTaxCode: null, billingAddressCollection: 'required', collectTaxIds: true, onCalculationError: 'fail' }, 'exclusive', false)
  assert.equal(missing.taxStatus, 'unknown')
  assert.equal(missing.taxMinor, 0)
  await taxed.payvora.close()
})

test('a credit note references the refund', async () => {
  const calls: string[] = []
  const stripe = new RealStripe({
    secretKey: 'sk_test_mock',
    fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${String(url)} ${typeof init?.body === 'string' ? init.body : ''}`)
      return new Response(JSON.stringify({ id: 'cn_1', tax_amounts: [{ amount: 20 }] }), { status: 200 })
    }) as typeof fetch,
  })
  const note = await stripe.createCreditNote({ invoiceId: 'in_1', refundId: 're_1', amount: 120 })
  assert.equal(note.taxMinor, 20)
  const body = decodeURIComponent(calls[0] ?? '')
  assert.match(body, /invoice=in_1/)
  assert.match(body, /refund=re_1/)
  assert.match(body, /lines\[0\]\[type\]=custom_line_item/)
})
