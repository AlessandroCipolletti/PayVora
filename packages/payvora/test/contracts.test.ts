// Feature coverage: privatePlans customContracts manualPlans adminAccountOps
import assert from 'node:assert/strict'
import test from 'node:test'
import { PayvoraError } from '../dist/errors.js'
import { createPayvoraHandler } from '../dist/http/index.js'
import { RealStripe } from '../dist/stripe/real.js'
import { createTestPayvora } from '../dist/testing/index.js'

const urls = { successUrl: 'https://app.test/success', cancelUrl: 'https://app.test/cancel' }

async function subscribed(accountId = 'ws_admin') {
  const clock = { now: new Date('2026-06-01T00:00:00.000Z') }
  const ctx = await createTestPayvora({ now: () => clock.now })
  const plan = await ctx.payvora.catalog.upsertPlan({
    slug: 'public',
    name: 'Public',
    creditsPerPeriod: 100,
    displayOrder: 1,
    fullMonthlyListAmountCents: 2000,
    discountedMonthlyAmountCents: 1500,
    annualDisplayMonthlyAmountCents: 1000,
  })
  await ctx.payvora.catalog.syncPlan(plan.id)
  const session = await ctx.payvora.checkout.createSubscription({ accountId, planId: plan.id, billingInterval: 'month', ...urls })
  await ctx.payvora.webhooks.handleEvent(ctx.stripe.completeCheckout(session.id))
  return { ...ctx, clock, plan, accountId }
}

test('private plans stay out of the public catalog', async () => {
  const { payvora } = await createTestPayvora()
  const hidden = await payvora.catalog.upsertPlan({
    slug: 'enterprise',
    name: 'Enterprise',
    creditsPerPeriod: 5000,
    displayOrder: 9,
    fullMonthlyListAmountCents: 50000,
    discountedMonthlyAmountCents: 40000,
    annualDisplayMonthlyAmountCents: 30000,
    visibility: 'private',
  })
  await payvora.catalog.syncPlan(hidden.id)
  await payvora.catalog.upsertPlanPrice({ planId: hidden.id, currency: 'usd', interval: 'month', intervalCount: 3, promotionalAmountCents: 90000, listAmountCents: 120000 })
  const listed = await payvora.catalog.listPublicPlans()
  assert.equal(listed.some((plan: { slug: string }) => plan.slug === 'enterprise'), false)
  const handler = createPayvoraHandler({ payvora, authenticate: async () => ({ accountId: 'guest', isOwner: false, isAdmin: false }) })
  const response = await handler(new Request('http://payvora.test/v1/plans'))
  const body = await response.json()
  assert.equal(body.some((plan: { slug: string }) => plan.slug === 'enterprise'), false)
  const text = await payvora.discovery.merchantLlms()
  assert.equal(text.includes('enterprise'), false)
  const price = (await payvora.catalog.listPlanPrices(hidden.id)).find((item: { interval: string }) => item.interval === 'month')
  assert.equal(price?.intervalCount, 3)
})

test('send invoice contracts activate, flip a card, and reject too many custom fields', async () => {
  const { payvora, stripe } = await createTestPayvora()
  const accountId = 'ws_contract'
  await payvora.accounts.ensure(accountId)
  const created = await payvora.admin.createCustomContract({
    accountId,
    name: 'Annual wire',
    creditsPerPeriod: 800,
    unitAmountMinor: 250000,
    currency: 'usd',
    interval: 'month',
    intervalCount: 3,
    fixedEndDate: '2027-06-01T00:00:00.000Z',
    overageUnitAmountMinor: 40,
    collectionMethod: 'send_invoice',
    daysUntilDue: 21,
    customFields: [{ name: 'PO', value: 'PO-100' }],
    sendInvoiceEmail: true,
    autoConvertToCardOnPay: true,
  })
  assert.ok(String(created.url).includes('invoice.stripe.test'))
  const contract = created.contract as { id: string; stripeSubscriptionId: string; stripePriceId: string; stripeInvoiceId: string; intervalCount: number }
  assert.equal(contract.intervalCount, 3)
  const subscription = stripe.subscriptions.get(contract.stripeSubscriptionId)!
  assert.equal(subscription.collection_method, 'send_invoice')
  assert.equal(subscription.items.data.length, 2)
  assert.ok(subscription.cancel_at)
  assert.equal(stripe.prices.get(contract.stripePriceId)?.intervalCount, 3)
  assert.equal(stripe.contractInvoices.get(contract.stripeInvoiceId)?.sent, true)
  await payvora.webhooks.handleEvent(stripe.payContractInvoice(contract.stripeInvoiceId, { type: 'card', paymentMethodId: 'pm_saved' }))
  const account = await payvora.accounts.get(accountId)
  assert.equal(account?.status, 'active')
  assert.equal(account?.credits.available, 800)
  assert.equal(stripe.subscriptions.get(contract.stripeSubscriptionId)?.collection_method, 'charge_automatically')
  assert.equal(stripe.subscriptions.get(contract.stripeSubscriptionId)?.default_payment_method, 'pm_saved')
  assert.equal((await stripe.retrieveInvoice(contract.stripeInvoiceId)).chargeId, `ch_${contract.stripeInvoiceId}`)
  const seen: string[] = []
  payvora.events.on('contract.invoice_created', (event) => {
    seen.push(event.type)
  })
  await payvora.admin.createCustomContract({
    accountId: 'ws_checkout_contract',
    name: 'Checkout deal',
    creditsPerPeriod: 12,
    unitAmountMinor: 900,
    currency: 'usd',
    interval: 'year',
    collectionMethod: 'checkout',
    successUrl: 'https://app.test/success',
    cancelUrl: 'https://app.test/cancel',
  })
  assert.deepEqual(seen, ['contract.invoice_created'])
  await assert.rejects(
    () => payvora.admin.createCustomContract({
      accountId: 'ws_fields',
      name: 'Too many',
      creditsPerPeriod: 10,
      unitAmountMinor: 100,
      currency: 'usd',
      interval: 'month',
      collectionMethod: 'send_invoice',
      customFields: [
        { name: 'A', value: '1' },
        { name: 'B', value: '2' },
        { name: 'C', value: '3' },
        { name: 'D', value: '4' },
        { name: 'E', value: '5' },
      ],
    }),
    (error: PayvoraError) => error.code === 'INVALID_INPUT',
  )
  assert.equal(seen.length, 1)
})

test('funding the cash balance pays the open contract invoice without switching collection', async () => {
  const { payvora, stripe } = await createTestPayvora()
  const created = await payvora.admin.createCustomContract({
    accountId: 'ws_fund',
    name: 'Fund',
    creditsPerPeriod: 40,
    unitAmountMinor: 2500,
    currency: 'usd',
    interval: 'month',
    collectionMethod: 'send_invoice',
    autoConvertToCardOnPay: true,
  })
  const contract = created.contract as { stripeSubscriptionId: string; stripeInvoiceId: string }
  const customerId = (await payvora.accounts.get('ws_fund'))?.stripeCustomerId
  if (!customerId) {
    throw new Error('Contract customer was not created')
  }
  await assert.rejects(async () => {
    stripe.fundCashBalance(customerId, 50, 'usd')
  }, (error: PayvoraError) => error.code === 'STRIPE_ERROR')
  await payvora.webhooks.handleEvent(stripe.fundOpenContractInvoice(contract.stripeInvoiceId))
  assert.equal((await stripe.retrieveInvoice(contract.stripeInvoiceId)).status, 'paid')
  assert.equal(stripe.subscriptions.get(contract.stripeSubscriptionId)?.collection_method, 'send_invoice')
  assert.equal((await payvora.accounts.get('ws_fund'))?.credits.available, 40)
})

test('bank transfer payment does not switch the subscription to a card', async () => {
  const { payvora, stripe } = await createTestPayvora()
  const created = await payvora.admin.createCustomContract({
    accountId: 'ws_wire',
    name: 'Wire',
    creditsPerPeriod: 50,
    unitAmountMinor: 1000,
    currency: 'usd',
    interval: 'week',
    intervalCount: 2,
    collectionMethod: 'send_invoice',
    autoConvertToCardOnPay: true,
  })
  const contract = created.contract as { stripeSubscriptionId: string; stripeInvoiceId: string }
  await payvora.webhooks.handleEvent(stripe.payContractInvoice(contract.stripeInvoiceId, { type: 'bank_transfer' }))
  assert.equal(stripe.subscriptions.get(contract.stripeSubscriptionId)?.collection_method, 'send_invoice')
  assert.equal((await payvora.accounts.get('ws_wire'))?.credits.available, 50)
})

test('manual plans expire and admin operations cover plan changes, credits, past due, and blocks', async () => {
  const clock = { now: new Date('2026-06-01T00:00:00.000Z') }
  const { payvora } = await createTestPayvora({ now: () => clock.now })
  const accountId = 'ws_manual'
  await payvora.accounts.ensure(accountId)
  await payvora.credits.grant({ accountId, amount: 7, reason: 'pack', idempotencyKey: 'pack', kind: 'grant', metadata: { bucket: 'topup' } })
  await payvora.admin.assignManualPlan({ accountId, label: 'Partner', credits: 40, expiresAt: '2026-07-01T00:00:00.000Z', idempotencyKey: 'manual-1' })
  assert.equal((await payvora.accounts.get(accountId))?.manualPlanLabel, 'Partner')
  clock.now = new Date('2026-07-02T00:00:00.000Z')
  const sweep = await payvora.accounts.expireDueManualPlans()
  assert.deepEqual(sweep.expired, [accountId])
  const expired = await payvora.accounts.get(accountId)
  assert.equal(expired?.status, 'none')
  assert.equal(expired?.manualPlanLabel, null)
  assert.equal(expired?.credits.byBucket.plan, 0)
  assert.equal(expired?.credits.frozen, 7)

  const live = await subscribed()
  const hidden = await live.payvora.catalog.upsertPlan({
    slug: 'private-plus',
    name: 'Private Plus',
    creditsPerPeriod: 300,
    displayOrder: 1,
    fullMonthlyListAmountCents: 9000,
    discountedMonthlyAmountCents: 8000,
    annualDisplayMonthlyAmountCents: 7000,
    visibility: 'private',
  })
  await live.payvora.catalog.syncPlan(hidden.id)
  const changed = await live.payvora.admin.changePlan({ accountId: live.accountId, planId: hidden.id, interval: 'month' })
  assert.equal(changed.account?.planId, hidden.id)
  const afterChange = (await live.payvora.accounts.get(live.accountId))!.credits.available
  const added = await live.payvora.admin.adjustCredits({ accountId: live.accountId, amount: 5, mode: 'add', reason: 'goodwill', idempotencyKey: 'add-1' })
  assert.equal(added.balanceAfter, afterChange + 5)
  await live.payvora.admin.adjustCredits({ accountId: live.accountId, amount: 2, mode: 'remove', reason: 'fix', idempotencyKey: 'remove-1' })
  await live.payvora.admin.adjustCredits({ accountId: live.accountId, amount: 1, mode: 'spend', reason: 'use', idempotencyKey: 'spend-1' })
  const refunded = await live.payvora.admin.adjustCredits({ accountId: live.accountId, amount: 3, mode: 'refund', reason: 'make-good', idempotencyKey: 'refund-1' })
  assert.equal(refunded.balanceAfter, afterChange + 5)
  await live.payvora.webhooks.handleEvent(live.stripe.emitSubscriptionUpdated((await live.payvora.accounts.get(live.accountId))!.stripeSubscriptionId!, { status: 'past_due' }))
  const cleared = await live.payvora.admin.clearPastDue({ accountId: live.accountId, reason: 'wire received' })
  assert.equal(cleared?.status, 'active')
  await live.payvora.admin.blockAccount({ accountId: live.accountId, reason: 'fraud' })
  await assert.rejects(() => live.payvora.credits.tryDebit({ accountId: live.accountId, amount: 1, reason: 'no', idempotencyKey: 'blocked-debit' }), (error: PayvoraError) => error.code === 'ACCOUNT_BLOCKED')
  await assert.rejects(() => live.payvora.checkout.createCreditPackage({ accountId: live.accountId, packageId: 'missing', ...urls }), (error: PayvoraError) => error.code === 'ACCOUNT_BLOCKED')
  await live.payvora.admin.unblockAccount({ accountId: live.accountId, reason: 'reviewed' })
  const unblocked = await live.payvora.credits.tryDebit({ accountId: live.accountId, amount: 1, reason: 'yes', idempotencyKey: 'open-debit' })
  assert.equal(unblocked.balanceAfter, afterChange + 4)
})

test('a contract that replaces a live subscription cancels the old one once the new contract is paid', async () => {
  const live = await subscribed('ws_replace')
  const previousId = (await live.payvora.accounts.get('ws_replace'))!.stripeSubscriptionId!
  const created = await live.payvora.admin.createCustomContract({
    accountId: 'ws_replace',
    name: 'Yearly wire',
    creditsPerPeriod: 500,
    unitAmountMinor: 120000,
    currency: 'usd',
    interval: 'year',
    collectionMethod: 'send_invoice',
  })
  const contract = created.contract as { stripeInvoiceId: string; stripeSubscriptionId: string }
  assert.equal(live.stripe.subscriptions.get(previousId)?.status, 'active')
  await live.payvora.webhooks.handleEvent(live.stripe.payContractInvoice(contract.stripeInvoiceId, { type: 'bank_transfer' }))
  assert.equal(live.stripe.subscriptions.get(previousId)?.status, 'canceled')
  const account = await live.payvora.accounts.get('ws_replace')
  assert.equal(account?.stripeSubscriptionId, contract.stripeSubscriptionId)
  assert.equal(live.stripe.subscriptions.get(contract.stripeSubscriptionId)?.status, 'active')
})

test('a checkout contract replaces the previous subscription when Checkout completes', async () => {
  const live = await subscribed('ws_checkout_replace')
  const previousId = (await live.payvora.accounts.get('ws_checkout_replace'))!.stripeSubscriptionId!
  await live.payvora.admin.createCustomContract({
    accountId: 'ws_checkout_replace',
    name: 'Semi-annual deal',
    creditsPerPeriod: 300,
    unitAmountMinor: 50000,
    currency: 'usd',
    interval: 'month',
    intervalCount: 6,
    collectionMethod: 'checkout',
    ...urls,
  })
  const sessionId = [...live.stripe.sessions.keys()].at(-1)!
  await live.payvora.webhooks.handleEvent(live.stripe.completeCheckout(sessionId))
  assert.equal(live.stripe.subscriptions.get(previousId)?.status, 'canceled')
  const account = await live.payvora.accounts.get('ws_checkout_replace')
  assert.notEqual(account?.stripeSubscriptionId, previousId)
  assert.equal(account?.status, 'active')
})

test('a contract with overage meters overflow, and a blocked cancel invoices pending usage without a negative reset', async () => {
  const { payvora, stripe } = await createTestPayvora()
  const accountId = 'ws_contract_meter'
  const created = await payvora.admin.createCustomContract({
    accountId,
    name: 'Metered deal',
    creditsPerPeriod: 10,
    unitAmountMinor: 90000,
    currency: 'usd',
    interval: 'month',
    collectionMethod: 'send_invoice',
    overageUnitAmountMinor: 40,
  })
  const contract = created.contract as { id: string; stripeInvoiceId: string }
  await payvora.webhooks.handleEvent(stripe.payContractInvoice(contract.stripeInvoiceId, { type: 'bank_transfer' }))
  const paid = await payvora.accounts.get(accountId)
  assert.equal(paid?.overageEnabled, true)
  const debit = await payvora.credits.tryDebit({ accountId, amount: 15, reason: 'use', idempotencyKey: 'contract-use' })
  assert.equal(debit.kind, 'metered_debit')
  assert.equal((await payvora.accounts.get(accountId))?.meteredOverageCredits, 5)
  const eventName = `payvora_contract_${contract.id.slice(-12).toLowerCase()}_overage`
  assert.ok(stripe.meterEvents.some((event) => event.eventName === eventName && event.value === 5))

  await payvora.admin.blockAccount({ accountId, reason: 'dunning', cancelSubscriptionImmediately: true, invoicePendingUsage: true })
  assert.equal(stripe.meterEvents.some((event) => event.value === -5), false)
  assert.equal((await payvora.accounts.get(accountId))?.meteredOverageCredits, 0)
  assert.equal(stripe.subscriptions.get(paid!.stripeSubscriptionId!)?.status, 'canceled')
})

test('a block without invoicing pending usage sends the negative meter reset', async () => {
  const { payvora, stripe } = await createTestPayvora()
  const accountId = 'ws_contract_reset'
  const created = await payvora.admin.createCustomContract({
    accountId,
    name: 'Reset deal',
    creditsPerPeriod: 10,
    unitAmountMinor: 90000,
    currency: 'usd',
    interval: 'month',
    collectionMethod: 'send_invoice',
    overageUnitAmountMinor: 40,
  })
  const contract = created.contract as { stripeInvoiceId: string }
  await payvora.webhooks.handleEvent(stripe.payContractInvoice(contract.stripeInvoiceId, { type: 'bank_transfer' }))
  await payvora.credits.tryDebit({ accountId, amount: 13, reason: 'use', idempotencyKey: 'reset-use' })
  await payvora.admin.blockAccount({ accountId, reason: 'fraud', cancelSubscriptionImmediately: true })
  assert.ok(stripe.meterEvents.some((event) => event.value === -3))
  assert.equal((await payvora.accounts.get(accountId))?.meteredOverageCredits, 0)
})

test('manual plans refuse live subscriptions and blocked accounts, and the HTTP routes map create, expiry, and contract validation', async () => {
  const live = await subscribed('ws_manual_guard')
  await assert.rejects(
    () => live.payvora.admin.assignManualPlan({ accountId: 'ws_manual_guard', label: 'Partner', credits: 10, expiresAt: '2027-01-01T00:00:00.000Z', idempotencyKey: 'mg-1' }),
    (error: PayvoraError) => error.code === 'INVALID_SUBSCRIPTION_CHANGE',
  )

  const { payvora } = await createTestPayvora()
  await payvora.accounts.ensure('ws_blocked_manual')
  await payvora.admin.blockAccount({ accountId: 'ws_blocked_manual', reason: 'fraud' })
  await assert.rejects(
    () => payvora.admin.assignManualPlan({ accountId: 'ws_blocked_manual', label: 'Partner', credits: 10, expiresAt: '2027-01-01T00:00:00.000Z', idempotencyKey: 'mg-2' }),
    (error: PayvoraError) => error.code === 'ACCOUNT_BLOCKED',
  )

  const http = createPayvoraHandler({ payvora, authenticate: async () => ({ isAdmin: true }) })
  const assign = await http(new Request('http://payvora.test/v1/admin/accounts/ws_http_manual/manual-plan', {
    method: 'POST',
    body: JSON.stringify({ label: 'Partner', credits: 25, expiresAt: '2027-01-01T00:00:00.000Z', idempotencyKey: 'http-manual-1' }),
  }))
  assert.equal(assign.status, 201)
  const extend = await http(new Request('http://payvora.test/v1/admin/accounts/ws_http_manual/manual-plan', {
    method: 'POST',
    body: JSON.stringify({ expiresAt: '2027-06-01T00:00:00.000Z' }),
  }))
  assert.equal(extend.status, 200)
  assert.equal((await payvora.accounts.get('ws_http_manual'))?.manualPlanExpiresAt, '2027-06-01T00:00:00.000Z')

  const tooMany = [1, 2, 3, 4, 5].map((index) => ({ name: `Field ${index}`, value: String(index) }))
  const contractBody = { name: 'Field test', creditsPerPeriod: 10, unitAmountMinor: 100, currency: 'usd', interval: 'month', collectionMethod: 'send_invoice' }
  const rejected = await http(new Request('http://payvora.test/v1/admin/accounts/ws_http_contract/custom-contract', {
    method: 'POST',
    body: JSON.stringify({ ...contractBody, customFields: tooMany }),
  }))
  assert.equal(rejected.status, 422)
  const accepted = await http(new Request('http://payvora.test/v1/admin/accounts/ws_http_contract/custom-contract', {
    method: 'POST',
    body: JSON.stringify({ ...contractBody, customFields: tooMany.slice(0, 4) }),
  }))
  assert.equal(accepted.status, 201)
  assert.match(String((await accepted.json()).url), /invoice\.stripe\.test/)
})

test('the reconcile dry run reports due manual plans and apply expires them', async () => {
  const clock = { now: new Date('2026-06-01T00:00:00.000Z') }
  const { payvora } = await createTestPayvora({ now: () => clock.now })
  await payvora.admin.assignManualPlan({ accountId: 'ws_reconcile_manual', label: 'Wire', credits: 30, expiresAt: '2026-06-15T00:00:00.000Z', idempotencyKey: 'rm-1' })
  clock.now = new Date('2026-07-01T00:00:00.000Z')
  const dry = await payvora.reconcile({ dryRun: true })
  assert.ok(dry.findings.some((finding) => finding.code === 'DUE_MANUAL_PLAN'))
  assert.deepEqual(dry.expiredManualPlans, [])
  assert.equal((await payvora.accounts.get('ws_reconcile_manual'))?.manualPlanLabel, 'Wire')
  const applied = await payvora.reconcile({ dryRun: false })
  assert.deepEqual(applied.expiredManualPlans, ['ws_reconcile_manual'])
  assert.equal((await payvora.accounts.get('ws_reconcile_manual'))?.manualPlanLabel, null)
})

test('a card-paid contract converts when the webhook omits the payment method', async () => {
  const { payvora, stripe } = await createTestPayvora()
  const created = await payvora.admin.createCustomContract({
    accountId: 'ws_card_lookup',
    name: 'Card lookup',
    creditsPerPeriod: 20,
    unitAmountMinor: 800,
    currency: 'usd',
    interval: 'month',
    collectionMethod: 'send_invoice',
    autoConvertToCardOnPay: true,
  })
  const contract = created.contract as { stripeSubscriptionId: string; stripeInvoiceId: string }
  const event = stripe.payContractInvoice(contract.stripeInvoiceId, { type: 'card', paymentMethodId: 'pm_saved' })
  delete event.data.object.payment_method_type
  delete event.data.object.payment_method
  await payvora.webhooks.handleEvent(event)
  assert.equal(stripe.subscriptions.get(contract.stripeSubscriptionId)?.collection_method, 'charge_automatically')
  assert.equal(stripe.subscriptions.get(contract.stripeSubscriptionId)?.default_payment_method, 'pm_saved')
})

test('a paid invoice charge id is read from the expanded payment intent', async () => {
  const stripe = new RealStripe({
    secretKey: 'sk_test_mock',
    fetchImpl: (async (url: string | URL | Request) => {
      const target = String(url)
      if (target.includes('/invoices/in_charge')) {
        return new Response(JSON.stringify({
          id: 'in_charge',
          status: 'paid',
          amount_paid: 2500,
          currency: 'usd',
          payments: { data: [{ payment: { payment_intent: { id: 'pi_charge', latest_charge: 'ch_expanded', payment_method: 'pm_card', payment_method_types: ['card'] } } }] },
        }), { status: 200 })
      }
      return new Response(JSON.stringify({ id: 'missing' }), { status: 404 })
    }) as typeof fetch,
  })
  const invoice = await stripe.retrieveInvoice('in_charge')
  assert.equal(invoice.chargeId, 'ch_expanded')
  assert.equal(invoice.paymentIntentId, 'pi_charge')
  assert.equal(invoice.paymentMethodId, 'pm_card')
  assert.equal(invoice.paymentMethodType, 'card')
})

test('real stripe sends the send-invoice subscription, custom fields, cancel date, and invoice email', async () => {
  const calls: string[] = []
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })
  const stripe = new RealStripe({
    secretKey: 'sk_test_mock',
    fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url)
      const method = init?.method ?? 'GET'
      calls.push(`${method} ${target} ${typeof init?.body === 'string' ? init.body : ''}`)
      if (target.endsWith('/subscriptions') && method === 'POST') return json({ id: 'sub_1', latest_invoice: { id: 'in_1' } })
      if (target.endsWith('/invoices/in_1') && method === 'GET') return json({ id: 'in_1', hosted_invoice_url: 'https://invoice.stripe.test/in_1' })
      return json({ id: 'in_1' })
    }) as typeof fetch,
  })
  const result = await stripe.createSendInvoiceSubscription({
    customerId: 'cus_1',
    priceId: 'price_1',
    daysUntilDue: 21,
    customFields: [{ name: 'PO', value: 'PO-100' }],
    cancelAt: 1798761600,
    metadata: { kind: 'custom_contract' },
    sendInvoiceEmail: true,
  })
  assert.equal(result.subscriptionId, 'sub_1')
  assert.equal(result.hostedInvoiceUrl, 'https://invoice.stripe.test/in_1')
  const body = decodeURIComponent(calls.join('\n'))
  assert.match(body, /collection_method=send_invoice/)
  assert.match(body, /days_until_due=21/)
  assert.match(body, /cancel_at=1798761600/)
  assert.match(body, /custom_fields\[0\]\[name\]=PO/)
  assert.match(body, /custom_fields\[0\]\[value\]=PO-100/)
  assert.match(body, /invoices\/in_1\/send/)
})
