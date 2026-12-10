// Feature coverage: stripeHttpClient
import assert from 'node:assert/strict'
import test from 'node:test'
import { configValidateCommand } from '../dist/cli/commands.js'
import { PayvoraError } from '../dist/errors.js'
import { createPayvora } from '../dist/server/index.js'
import { RealStripe, STRIPE_API_VERSION } from '../dist/stripe/real.js'
import { createTestPayvora } from '../dist/testing/index.js'

test('every RealStripe request sends Stripe-Version and an override replaces it', async () => {
  const seen: Array<{ method: string; version: string | null }> = []
  const fetchImpl: typeof fetch = async (_input, init) => {
    seen.push({ method: init?.method ?? 'GET', version: new Headers(init?.headers).get('Stripe-Version') })
    return new Response(JSON.stringify({ id: 'obj_1', status: 'succeeded' }), { status: 200 })
  }
  const stripe = new RealStripe({ secretKey: 'sk_test_example', fetchImpl })
  await stripe.ensureProduct({ name: 'Plan' })
  await stripe.retrievePaymentIntent('pi_1')
  assert.deepEqual(seen, [
    { method: 'POST', version: STRIPE_API_VERSION },
    { method: 'GET', version: STRIPE_API_VERSION },
  ])

  await stripe.deleteTaxId({ customerId: 'cus_1', taxId: 'txi_1' })
  assert.equal(seen.at(-1)?.method, 'DELETE')
  assert.equal(seen.at(-1)?.version, STRIPE_API_VERSION)

  const overridden = new RealStripe({ secretKey: 'sk_test_example', fetchImpl, apiVersion: '2025-03-31.basil' })
  await overridden.retrievePaymentIntent('pi_1')
  assert.equal(seen.at(-1)?.version, '2025-03-31.basil')
  assert.throws(() => new RealStripe({ secretKey: 'sk_test_example', apiVersion: '2026-11-18.preview' }), (error: PayvoraError) => error.code === 'INVALID_INPUT')
})

test('subscription updates use the pinned billing cycle anchor shape', async () => {
  const bodies: string[] = []
  const stripe = new RealStripe({
    secretKey: 'sk_test_example',
    fetchImpl: async (input, init) => {
      bodies.push(String(init?.body ?? ''))
      const url = String(input)
      if (url.includes('/subscriptions/sub_anchor') && (init?.method ?? 'GET') === 'GET') {
        return new Response(JSON.stringify({ id: 'sub_anchor', status: 'active', items: { data: [{ id: 'si_1', price: { id: 'price_old' } }] }, metadata: {} }), { status: 200 })
      }
      return new Response(JSON.stringify({ id: 'sub_anchor', status: 'active', items: { data: [{ id: 'si_1', price: { id: 'price_new' } }] }, latest_invoice: { id: 'in_1', amount_paid: 0, currency: 'usd' }, metadata: {} }), { status: 200 })
    },
  })
  await stripe.updateSubscription({ subscriptionId: 'sub_anchor', billingCycleAnchor: 'now', pauseCollection: null })
  const updated = decodeURIComponent(bodies.at(-1) ?? '')
  assert.match(updated, /billing_cycle_anchor\[type\]=now/)
  assert.doesNotMatch(updated, /billing_cycle_anchor=now(?:&|$)/)
  assert.match(updated, /(?:^|&)pause_collection=(?:&|$)/)
  await stripe.previewUpcomingInvoice({ subscriptionId: 'sub_anchor', priceId: 'price_new', billingCycleAnchor: 'now' })
  assert.ok(decodeURIComponent(bodies.at(-1) ?? '').includes('billing_cycle_anchor][type]=now'))
})

test('createPayvora sends the configured Stripe version', async () => {
  const seen: string[] = []
  const payvora = createPayvora({
    storage: { databaseUrl: 'sqlite::memory:' },
    features: 'all',
    featureEnv: null,
    autoMigrate: true,
    stripe: {
      mode: 'test',
      secretKey: 'sk_test_example',
      apiVersion: '2025-03-31.basil',
      fetchImpl: async (_input, init) => {
        seen.push(new Headers(init?.headers).get('Stripe-Version') ?? '')
        return new Response(JSON.stringify({ id: 'price_override' }), { status: 200 })
      },
    },
  })
  await payvora.migrate()
  const plan = await payvora.catalog.upsertPlan({
    slug: 'pinned',
    name: 'Pinned',
    creditsPerPeriod: 10,
    fullMonthlyListAmountCents: 100,
    discountedMonthlyAmountCents: 100,
    annualDisplayMonthlyAmountCents: 80,
  })
  await payvora.catalog.syncPlan(plan.id)
  assert.ok(seen.length > 0)
  assert.ok(seen.every((version) => version === '2025-03-31.basil'))
  await payvora.close()
})

test('config validate accepts a named Stripe version and rejects empty or preview', () => {
  const base = { PAYVORA_DATABASE_URL: 'sqlite::memory:' }
  assert.equal(configValidateCommand(base).ok, true)
  assert.equal(configValidateCommand({ ...base, PAYVORA_STRIPE_API_VERSION: STRIPE_API_VERSION }).ok, true)
  const empty = configValidateCommand({ ...base, PAYVORA_STRIPE_API_VERSION: '' })
  assert.equal(empty.ok, false)
  assert.match(empty.issues.join('\n'), /PAYVORA_STRIPE_API_VERSION/)
  const preview = configValidateCommand({ ...base, PAYVORA_STRIPE_API_VERSION: '2026-11-18.preview' })
  assert.equal(preview.ok, false)
  assert.throws(() => createPayvora({ storage: { databaseUrl: 'sqlite::memory:' }, stripe: { apiVersion: '' } }), (error: PayvoraError) => error.code === 'INVALID_INPUT')
})

test('a webhook from another api version is still handled and doctor warns', async () => {
  const { payvora } = await createTestPayvora()
  const before = await payvora.doctor()
  assert.equal(before.checks.find((check) => check.id === 'stripe_api_version')?.detail, STRIPE_API_VERSION)
  assert.equal(before.checks.find((check) => check.id === 'webhook_api_version')?.level, 'pass')
  await payvora.webhooks.handleEvent({
    id: 'evt_same_version',
    type: 'invoice.payment_failed',
    api_version: STRIPE_API_VERSION,
    data: { object: { id: 'in_same', metadata: {} } },
  })
  assert.equal((await payvora.doctor()).checks.find((check) => check.id === 'webhook_api_version')?.level, 'pass')
  const handled = await payvora.webhooks.handleEvent({
    id: 'evt_old_version',
    type: 'invoice.payment_failed',
    api_version: '2024-09-30.acacia',
    data: { object: { id: 'in_old', metadata: {} } },
  })
  assert.equal(handled.duplicate, false)
  const report = await payvora.doctor()
  const check = report.checks.find((item) => item.id === 'webhook_api_version')
  assert.equal(check?.level, 'warn')
  assert.equal(check?.code, 'STRIPE_WEBHOOK_VERSION_MISMATCH')
  assert.equal(check?.detail, '2024-09-30.acacia')
  assert.equal(report.ok, true)
  await payvora.close()

  const overridden = createPayvora({
    storage: { databaseUrl: 'sqlite::memory:' },
    features: 'all',
    featureEnv: null,
    autoMigrate: true,
    stripe: { mode: 'fake', apiVersion: '2025-03-31.basil' },
  })
  await overridden.migrate()
  assert.equal((await overridden.doctor()).checks.find((check) => check.id === 'stripe_api_version')?.detail, '2025-03-31.basil')
  await overridden.webhooks.handleEvent({
    id: 'evt_override_version',
    type: 'invoice.payment_failed',
    api_version: '2025-03-31.basil',
    data: { object: { id: 'in_override', metadata: {} } },
  })
  assert.equal((await overridden.doctor()).checks.find((check) => check.id === 'webhook_api_version')?.level, 'pass')
  await overridden.close()
})
