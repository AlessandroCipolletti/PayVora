// Feature coverage: stripeHttpClient
import assert from 'node:assert/strict'
import test from 'node:test'
import { configValidateCommand } from '../dist/cli/commands.js'
import { PayvoraError } from '../dist/errors.js'
import { createPayvora } from '../dist/server/index.js'
import { FakeStripe } from '../dist/stripe/fake.js'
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

test('RealStripe retries a safe call and leaves other client errors alone', async () => {
  const calls: string[] = []
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    calls.push(`${method} ${url}`)
    if (method === 'GET' && calls.filter((call) => call.startsWith('GET')).length === 1) {
      return new Response(JSON.stringify({ error: { message: 'unavailable', code: 'api_error' } }), { status: 500 })
    }
    if (method === 'GET') {
      return new Response(JSON.stringify({ id: 'pi_1', status: 'succeeded', amount: 100, currency: 'usd' }), { status: 200 })
    }
    return new Response(JSON.stringify({ error: { message: 'no', code: 'api_error' } }), { status: 500 })
  }
  const stripe = new RealStripe({ secretKey: 'sk_test_example', fetchImpl })
  const intent = await stripe.retrievePaymentIntent('pi_1')
  assert.equal(intent.status, 'succeeded')
  assert.equal(calls.filter((call) => call.startsWith('GET')).length, 2)
  await assert.rejects(() => stripe.ensureProduct({ name: 'Once' }), (error: PayvoraError) => error.code === 'STRIPE_ERROR')
  assert.equal(calls.filter((call) => call.startsWith('POST')).length, 1)

  let refunds = 0
  const refundKeys: Array<string | null> = []
  const idempotent: typeof fetch = async (_input, init) => {
    refunds += 1
    refundKeys.push(new Headers(init?.headers).get('Idempotency-Key'))
    if (refunds === 1) {
      return new Response(JSON.stringify({ error: { message: 'down', code: 'api_error' } }), { status: 503 })
    }
    return new Response(JSON.stringify({ id: 're_1', status: 'succeeded', amount: 50 }), { status: 200 })
  }
  const keyed = new RealStripe({ secretKey: 'sk_test_example', fetchImpl: idempotent })
  const refund = await keyed.refundPayment({ idempotencyKey: 'refund-1', paymentIntentId: 'pi_1' })
  assert.equal(refund.id, 're_1')
  assert.equal(refunds, 2)
  assert.deepEqual(refundKeys, ['refund-1', 'refund-1'])

  let limited = 0
  const alwaysDown: typeof fetch = async () => {
    limited += 1
    return new Response(JSON.stringify({ error: { message: 'down', code: 'api_error' } }), { status: 500 })
  }
  const bounded = new RealStripe({ secretKey: 'sk_test_example', fetchImpl: alwaysDown })
  await assert.rejects(() => bounded.retrievePaymentIntent('pi_down'), (error: PayvoraError) => error.code === 'STRIPE_ERROR' && error.details.status === 500)
  assert.equal(limited, 4)

  let bad = 0
  const rejected: typeof fetch = async () => {
    bad += 1
    return new Response(JSON.stringify({ error: { message: 'bad', code: 'parameter_invalid' } }), { status: 400 })
  }
  const client = new RealStripe({ secretKey: 'sk_test_example', fetchImpl: rejected })
  await assert.rejects(() => client.retrievePaymentIntent('pi_bad'), (error: PayvoraError) => error.code === 'STRIPE_ERROR' && error.details.status === 400)
  assert.equal(bad, 1)

  let limitedPost = 0
  const rateLimited: typeof fetch = async () => {
    limitedPost += 1
    return new Response(JSON.stringify({ error: { message: 'slow', code: 'rate_limit' } }), { status: 429, headers: { 'retry-after': '30' } })
  }
  const unkeyed = new RealStripe({ secretKey: 'sk_test_example', fetchImpl: rateLimited })
  await assert.rejects(() => unkeyed.ensureProduct({ name: 'Once' }), (error: PayvoraError) => error.code === 'STRIPE_ERROR' && error.details.status === 429)
  assert.equal(limitedPost, 1)

  let dropped = 0
  const droppedPost: typeof fetch = async () => {
    dropped += 1
    throw new Error('connect ECONNRESET')
  }
  const unsafe = new RealStripe({ secretKey: 'sk_test_example', fetchImpl: droppedPost })
  await assert.rejects(() => unsafe.ensureProduct({ name: 'Once' }), (error: PayvoraError) => error.code === 'STRIPE_ERROR')
  assert.equal(dropped, 1)
})

test('RealStripe waits for Retry-After and retries a dropped connection', async () => {
  let attempts = 0
  const started = Date.now()
  const fetchImpl: typeof fetch = async () => {
    attempts += 1
    if (attempts === 1) {
      return new Response(JSON.stringify({ error: { message: 'slow', code: 'rate_limit' } }), { status: 429, headers: { 'retry-after': '0.2' } })
    }
    return new Response(JSON.stringify({ id: 'pi_wait', status: 'succeeded', amount: 1, currency: 'usd' }), { status: 200 })
  }
  const stripe = new RealStripe({ secretKey: 'sk_test_example', fetchImpl })
  await stripe.retrievePaymentIntent('pi_wait')
  assert.equal(attempts, 2)
  assert.ok(Date.now() - started >= 150)

  let network = 0
  const flaky: typeof fetch = async () => {
    network += 1
    if (network === 1) {
      throw new Error('connect ECONNRESET')
    }
    return new Response(JSON.stringify({ id: 'pi_net', status: 'succeeded', amount: 1, currency: 'usd' }), { status: 200 })
  }
  const recovered = new RealStripe({ secretKey: 'sk_test_example', fetchImpl: flaky })
  const intent = await recovered.retrievePaymentIntent('pi_net')
  assert.equal(intent.id, 'pi_net')
  assert.equal(network, 2)

  let dated = 0
  const datedStart = Date.now()
  const datedFetch: typeof fetch = async () => {
    dated += 1
    if (dated === 1) {
      return new Response(JSON.stringify({ error: { message: 'slow', code: 'rate_limit' } }), {
        status: 429,
        headers: { 'retry-after': new Date(Date.now() + 2500).toUTCString() },
      })
    }
    return new Response(JSON.stringify({ id: 'pi_date', status: 'succeeded', amount: 1, currency: 'usd' }), { status: 200 })
  }
  const datedStripe = new RealStripe({ secretKey: 'sk_test_example', fetchImpl: datedFetch })
  await datedStripe.retrievePaymentIntent('pi_date')
  assert.equal(dated, 2)
  assert.ok(Date.now() - datedStart >= 1000)

  let stale = 0
  const staleStart = Date.now()
  const staleFetch: typeof fetch = async () => {
    stale += 1
    if (stale === 1) {
      return new Response(JSON.stringify({ error: { message: 'slow', code: 'rate_limit' } }), {
        status: 429,
        headers: { 'retry-after': new Date(Date.now() - 60_000).toUTCString() },
      })
    }
    return new Response(JSON.stringify({ id: 'pi_stale', status: 'succeeded', amount: 1, currency: 'usd' }), { status: 200 })
  }
  const staleStripe = new RealStripe({ secretKey: 'sk_test_example', fetchImpl: staleFetch })
  await staleStripe.retrievePaymentIntent('pi_stale')
  assert.equal(stale, 2)
  assert.ok(Date.now() - staleStart < 1000)
})

test('a test clock is sent only with a test key, and a metadata tag merges into metadata the write already sends', async () => {
  assert.throws(() => new RealStripe({ secretKey: 'sk_live_example', testMode: { customerTestClock: 'clock_1' } }), (error: PayvoraError) => error.code === 'INVALID_INPUT' && error.details.field === 'testMode')
  const bodies: string[] = []
  const fetchImpl: typeof fetch = async (_input, init) => {
    bodies.push(String(init?.body ?? ''))
    return new Response(JSON.stringify({ id: 'cus_1' }), { status: 200 })
  }
  const clocked = new RealStripe({ secretKey: 'rk_test_example', fetchImpl, testMode: { customerTestClock: 'clock_1' } })
  await clocked.createCustomer({ accountId: 'acct' })
  assert.match(bodies[0] ?? '', /test_clock=clock_1/)
  const secretClock = new RealStripe({ secretKey: 'sk_test_example', fetchImpl, testMode: { customerTestClock: 'clock_2' }, requestMetadataTag: () => ({ payvora_test_run: 'run_2' }) })
  await secretClock.createCustomer({ accountId: 'acct' })
  assert.match(bodies[1] ?? '', /test_clock=clock_2/)
  assert.match(bodies[1] ?? '', /metadata%5Bpayvora_test_run%5D=run_2/)
  assert.match(bodies[1] ?? '', /metadata%5Baccount_id%5D=acct/)
  const tagged = new RealStripe({ secretKey: 'sk_test_example', fetchImpl, requestMetadataTag: { payvora_test_run: 'run_1' } })
  await tagged.updateCustomer({ customerId: 'cus_1', email: 'a@example.com' })
  assert.equal((bodies[2] ?? '').includes('metadata'), false)
  await tagged.expireCheckoutSession('cs_1')
  assert.equal(bodies[3] ?? '', '')
  const fake = new FakeStripe({ testMode: { customerTestClock: 'clock_1' } })
  const customer = await fake.createCustomer({ accountId: 'acct' })
  assert.equal(customer.id.startsWith('cus_'), true)
})

test('FakeStripe keeps customer events for the suite reader and then clears them', async () => {
  const stripe = new FakeStripe()
  const created = await stripe.createCustomer({ accountId: 'acct_1', email: 'a@example.com', name: 'A' })
  await stripe.updateCustomer({ customerId: created.id, email: 'b@example.com', name: 'B' })
  const events = stripe.takeStripeEvents()
  assert.equal(events.length, 2)
  assert.equal(events[0]?.type, 'customer.created')
  assert.equal(events[0]?.api_version, STRIPE_API_VERSION)
  assert.equal(events[0]?.data.object.metadata.account_id, 'acct_1')
  assert.equal(events[1]?.type, 'customer.updated')
  assert.equal(events[1]?.data.object.email, 'b@example.com')
  assert.equal(events[1]?.data.object.metadata.note, undefined)
  assert.deepEqual(stripe.takeStripeEvents(), [])
})
