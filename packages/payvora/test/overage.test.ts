// Feature coverage: meteredOverage billingMeters overagePrices
import assert from 'node:assert/strict'
import test from 'node:test'
import { PayvoraError } from '../dist/errors.js'
import { createPayvoraHandler } from '../dist/http/index.js'
import { RealStripe } from '../dist/stripe/real.js'
import { createTestPayvora } from '../dist/testing/index.js'

const urls = { successUrl: 'https://app.test/success', cancelUrl: 'https://app.test/cancel' }

async function meteredAccount() {
  const clock = { now: new Date('2026-06-01T00:00:00.000Z') }
  const ctx = await createTestPayvora({ now: () => clock.now })
  const plan = await ctx.payvora.catalog.upsertPlan({
    slug: 'pro',
    name: 'Pro',
    creditsPerPeriod: 100,
    displayOrder: 1,
    fullMonthlyListAmountCents: 4900,
    discountedMonthlyAmountCents: 3900,
    annualDisplayMonthlyAmountCents: 2900,
    overageMode: 'metered',
    billingThresholdMinor: 250,
  })
  await ctx.payvora.catalog.upsertPlanOveragePrice({ planId: plan.id, currency: 'usd', interval: 'month', unitAmountMinor: 100 })
  await ctx.payvora.catalog.syncPlan(plan.id)
  const accountId = 'ws_meter'
  await ctx.payvora.accounts.ensure(accountId)
  await ctx.payvora.accounts.updateSettings({ accountId, overageEnabled: true })
  const session = await ctx.payvora.checkout.createSubscription({ accountId, planId: plan.id, billingInterval: 'month', ...urls })
  await ctx.payvora.webhooks.handleEvent(ctx.stripe.completeCheckout(session.id))
  return { ...ctx, clock, plan, accountId }
}

test('metered checkout adds a second item and a billing threshold', async () => {
  const { stripe, payvora, accountId } = await meteredAccount()
  const account = await payvora.accounts.get(accountId)
  const subscription = stripe.subscriptions.get(account!.stripeSubscriptionId!)!
  assert.equal(subscription.items.data.length, 2)
  assert.equal(subscription.billingThresholdMinor, 250)
  const synced = await payvora.catalog.syncPlan((await payvora.catalog.getPlan('pro'))!.id)
  assert.ok(synced?.stripeMeterId)
  assert.equal(synced?.stripeMeterEventName, 'payvora_pro_overage')
})

test('overflow debits the meter once and resets on renewal, swap, and blocked states', async () => {
  const { payvora, stripe, accountId, plan } = await meteredAccount()
  const debit = await payvora.credits.tryDebit({ accountId, amount: 104, reason: 'use', idempotencyKey: 'use-1' })
  assert.equal(debit.kind, 'metered_debit')
  assert.equal(debit.balanceAfter, 0)
  const account = await payvora.accounts.get(accountId)
  assert.equal(account?.meteredOverageCredits, 4)
  assert.equal(stripe.meterEvents.filter((event) => event.value === 4 && event.identifier === 'meter:use-1').length, 1)
  await payvora.credits.tryDebit({ accountId, amount: 104, reason: 'use', idempotencyKey: 'use-1' })
  assert.equal(stripe.meterEvents.filter((event) => event.identifier === 'meter:use-1').length, 1)
  assert.ok([...stripe.invoiceRecords.values()].some((invoice) => invoice.status === 'open' && invoice.amountPaid >= 250))

  await payvora.webhooks.handleEvent(stripe.emitRenewal(account!.stripeSubscriptionId!))
  const renewalInvoice = [...stripe.invoiceRecords.values()].find((invoice) => invoice.subtotal === 3900 + 400)
  assert.equal(renewalInvoice?.discount ?? 0, 0)
  assert.equal(renewalInvoice?.total, 4300)
  assert.equal((await payvora.accounts.get(accountId))?.meteredOverageCredits, 0)

  await payvora.credits.tryDebit({ accountId, amount: 103, reason: 'use', idempotencyKey: 'use-2' })
  const higher = await payvora.catalog.upsertPlan({
    slug: 'scale',
    name: 'Scale',
    creditsPerPeriod: 200,
    displayOrder: 2,
    fullMonthlyListAmountCents: 7900,
    discountedMonthlyAmountCents: 6900,
    annualDisplayMonthlyAmountCents: 4900,
    overageMode: 'metered',
    billingThresholdMinor: 250,
  })
  await payvora.catalog.upsertPlanOveragePrice({ planId: higher.id, currency: 'usd', interval: 'month', unitAmountMinor: 80 })
  await payvora.catalog.syncPlan(higher.id)
  stripe.upgradeOutcome = 'requires_action'
  const blockedUpgrade = await payvora.subscriptions.change({ accountId, planId: higher.id, billingInterval: 'month', intent: 'upgrade' })
  assert.equal(blockedUpgrade.kind, 'requires_action')
  assert.equal((await payvora.accounts.get(accountId))?.meteredOverageCredits, 3)
  assert.equal(stripe.meterEvents.some((event) => event.value === -3), false)
  stripe.upgradeOutcome = 'paid'
  await payvora.subscriptions.change({ accountId, planId: higher.id, billingInterval: 'month', intent: 'upgrade' })
  assert.ok(stripe.meterEvents.some((event) => event.value === -3 && event.identifier.startsWith('meter-reset:')))
  assert.equal((await payvora.accounts.get(accountId))?.meteredOverageCredits, 0)

  await payvora.credits.tryDebit({ accountId, amount: 205, reason: 'use', idempotencyKey: 'use-3' })
  const beforeCancel = stripe.meterEvents.length
  await payvora.subscriptions.cancel({ accountId, mode: 'immediate' })
  assert.ok(stripe.meterEvents.some((event) => event.value === -5))
  assert.ok(stripe.meterEvents.length > beforeCancel)
  assert.equal((await payvora.accounts.get(accountId))?.meteredOverageCredits, 0)

  const capped = await meteredAccount()
  await capped.payvora.accounts.setSpendingLimit({ accountId: capped.accountId, credits: 2, period: 'month' })
  await assert.rejects(() => capped.payvora.credits.tryDebit({ accountId: capped.accountId, amount: 200, reason: 'cap', idempotencyKey: 'cap' }), (error: PayvoraError) => error.code === 'SPENDING_LIMIT_REACHED')
  assert.equal(capped.stripe.meterEvents.length, 0)

  const paused = await meteredAccount()
  const current = await paused.payvora.accounts.get(paused.accountId)
  await paused.payvora.webhooks.handleEvent(paused.stripe.emitSubscriptionUpdated(current!.stripeSubscriptionId!, { status: 'past_due' }))
  await assert.rejects(() => paused.payvora.credits.tryDebit({ accountId: paused.accountId, amount: 500, reason: 'late', idempotencyKey: 'late' }), (error: PayvoraError) => error.code === 'SUBSCRIPTION_PAST_DUE')
  await paused.payvora.webhooks.handleEvent(paused.stripe.emitSubscriptionUpdated(current!.stripeSubscriptionId!, { status: 'active' }))
  const restored = await paused.payvora.accounts.get(paused.accountId)
  paused.clock.now = new Date(Date.parse(restored!.currentPeriodEnd!) + 24 * 60 * 60 * 1000)
  await paused.payvora.subscriptions.pause({ accountId: paused.accountId, cycles: 1 })
  await assert.rejects(() => paused.payvora.credits.tryDebit({ accountId: paused.accountId, amount: 500, reason: 'paused', idempotencyKey: 'paused' }), (error: PayvoraError) => error.code === 'SUBSCRIPTION_PAUSED')
  assert.equal(plan.overageMode, 'metered')
})

test('admin overage price route, settings toggle, and real stripe meter requests', async () => {
  const { payvora, plan, accountId } = await meteredAccount()
  const handler = createPayvoraHandler({ payvora, authenticate: async () => ({ accountId, isOwner: true, isAdmin: true }) })
  const toggleOff = await handler(new Request(`http://payvora.test/v1/accounts/${accountId}/settings`, {
    method: 'PATCH',
    body: JSON.stringify({ overageEnabled: false }),
  }))
  assert.equal(toggleOff.status, 200)
  assert.equal((await toggleOff.json()).overageEnabled, false)
  const response = await handler(new Request('http://payvora.test/v1/admin/catalog/plans/' + plan.id + '/overage-prices', {
    method: 'POST',
    body: JSON.stringify({ currency: 'eur', interval: 'month', unitAmountMinor: 120 }),
  }))
  assert.equal(response.status, 201)
  const saved = await response.json()
  assert.equal(saved.currency, 'eur')
  assert.equal(saved.unitAmountMinor, 120)

  const calls: string[] = []
  const stripe = new RealStripe({
    secretKey: 'sk_test_mock',
    fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url)
      calls.push(`${init?.method ?? 'GET'} ${target} ${typeof init?.body === 'string' ? init.body : ''}`)
      if (target.includes('/billing/meters') && (init?.method ?? 'GET') === 'POST') return new Response(JSON.stringify({ id: 'mtr_1', event_name: 'payvora_pro_overage' }), { status: 200 })
      if (target.includes('/billing/meters')) return new Response(JSON.stringify({ data: [] }), { status: 200 })
      if (target.includes('/prices') && (init?.method ?? 'GET') === 'GET') return new Response(JSON.stringify({ data: [] }), { status: 200 })
      if (target.includes('/prices')) return new Response(JSON.stringify({ id: 'price_meter', unit_amount: 100 }), { status: 200 })
      if (target.includes('/billing/meter_events')) return new Response(JSON.stringify({ identifier: 'meter:k' }), { status: 200 })
      if (target.includes('/checkout/sessions')) return new Response(JSON.stringify({ id: 'cs_1', url: 'https://checkout.stripe.test/cs_1' }), { status: 200 })
      return new Response(JSON.stringify({ id: 'obj_1', items: { data: [{ id: 'si_1', price: { id: 'price_base' } }] } }), { status: 200 })
    }) as typeof fetch,
  })
  await stripe.ensureMeter({ displayName: 'Pro overage', eventName: 'payvora_pro_overage' })
  await stripe.ensureMeteredRecurringPrice({ productId: 'prod_1', unitAmount: 100, currency: 'usd', interval: 'month', meterId: 'mtr_1', lookupKey: 'lk' })
  await stripe.recordMeterEvent({ eventName: 'payvora_pro_overage', customerId: 'cus_1', value: 4, identifier: 'meter:k' })
  await stripe.createCheckoutSession({
    mode: 'subscription',
    customerId: 'cus_1',
    priceId: 'price_base',
    additionalPriceId: 'price_meter',
    billingThresholdMinor: 250,
    successUrl: urls.successUrl,
    cancelUrl: urls.cancelUrl,
    metadata: {},
    idempotencyKey: 'k1',
  })
  const joined = calls.join('\n')
  assert.match(joined, /recurring%5Busage_type%5D=metered/)
  assert.match(joined, /recurring%5Bmeter%5D=mtr_1/)
  assert.match(joined, /transfer_lookup_key=true/)
  assert.match(joined, /billing\/meter_events/)
  assert.match(joined, /identifier=meter%3Ak/)
  const checkout = calls.find((call) => call.includes('/checkout/sessions')) ?? ''
  assert.equal(checkout.includes('billing_thresholds'), false)
  assert.equal(checkout.includes('line_items%5B1%5D%5Bquantity%5D'), false)
  await stripe.updateSubscription({ subscriptionId: 'sub_1', billingThresholdMinor: 250 })
  assert.match(calls.join('\n'), /billing_thresholds%5Bamount_gte%5D=250/)
})
