// Feature coverage: webhookSignatureRotation webhookRetry lockAdapter accountCustomerSync
import assert from 'node:assert/strict'
import test from 'node:test'
import { PayvoraError } from '../dist/errors.js'
import { createPayvoraHandler } from '../dist/http/index.js'
import { createMemoryLock } from '../dist/server/modules/locks.js'
import { createPayvora } from '../dist/server/index.js'
import { MysqlDriver, PostgresDriver, toPg } from '../dist/storage/driver.js'
import { RealStripe } from '../dist/stripe/real.js'
import { verifyStripeSignature } from '../dist/stripe/index.js'
import { createTestPayvora, signStripeHeader } from '../dist/testing/index.js'

const urls = { successUrl: 'https://app.test/success', cancelUrl: 'https://app.test/cancel' }

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

test('postgres placeholders stay inside quoted literals', () => {
  assert.equal(toPg("SELECT '?' , ?"), "SELECT '?' , $1")
  assert.equal(toPg("SELECT 'it''s ?' , ?"), "SELECT 'it''s ?' , $1")
})

test('concurrent postgres transactions do not share a client', async () => {
  const clients: Array<{ log: string[] }> = []
  const driver = new PostgresDriver({
    async query() {
      return { rows: [], rowCount: 0 }
    },
    async connect() {
      const client = {
        log: [] as string[],
        async query(sql: string) {
          client.log.push(sql)
          return { rows: [], rowCount: 0 }
        },
        release() {
          return undefined
        },
      }
      clients.push(client)
      return client
    },
    async end() {
      return undefined
    },
  })
  await Promise.all([
    driver.transaction(async () => {
      await driver.exec('SELECT a')
      await wait(15)
      await driver.exec('SELECT a2')
    }),
    driver.transaction(async () => {
      await driver.exec('SELECT b')
      await wait(15)
      await driver.exec('SELECT b2')
    }),
  ])
  assert.equal(clients.length, 2)
  const logs = clients.map((client) => client.log)
  const has = (log: string[], sql: string) => log.includes(sql)
  assert.equal(logs.filter((log) => has(log, 'SELECT a') && has(log, 'SELECT a2') && !has(log, 'SELECT b') && !has(log, 'SELECT b2')).length, 1)
  assert.equal(logs.filter((log) => has(log, 'SELECT b') && has(log, 'SELECT b2') && !has(log, 'SELECT a') && !has(log, 'SELECT a2')).length, 1)
  assert.ok(logs.every((log) => log[0] === 'BEGIN' && log.at(-1) === 'COMMIT'))
})

test('concurrent mysql transactions do not share a connection', async () => {
  const connections: Array<{ log: string[] }> = []
  const driver = new MysqlDriver({
    async query(): Promise<[unknown[], undefined]> {
      return [[], undefined]
    },
    async getConnection() {
      const connection = {
        log: [] as string[],
        async query(sql: string): Promise<[unknown[], undefined]> {
          connection.log.push(sql)
          return [[], undefined]
        },
        release() {
          return undefined
        },
      }
      connections.push(connection)
      return connection
    },
    async end() {
      return undefined
    },
  })
  await Promise.all([
    driver.transaction(async () => {
      await driver.exec('SELECT a')
      await wait(15)
      await driver.exec('SELECT a2')
    }),
    driver.transaction(async () => {
      await driver.exec('SELECT b')
      await wait(15)
      await driver.exec('SELECT b2')
    }),
  ])
  assert.equal(connections.length, 2)
  const logs = connections.map((connection) => connection.log)
  const has = (log: string[], sql: string) => log.includes(sql)
  assert.equal(logs.filter((log) => has(log, 'SELECT a') && has(log, 'SELECT a2') && !has(log, 'SELECT b') && !has(log, 'SELECT b2')).length, 1)
  assert.equal(logs.filter((log) => has(log, 'SELECT b') && has(log, 'SELECT b2') && !has(log, 'SELECT a') && !has(log, 'SELECT a2')).length, 1)
})

test('webhook secret rotation, retry, and a custom verifier', async () => {
  const secret = 'whsec_test'
  const payload = JSON.stringify({ id: 'evt_rotate', type: 'invoice.payment_failed', data: { object: { id: 'in_rotate', metadata: {} } } })
  const signed = signStripeHeader(secret, payload)
  const digest = signed.split(',')[1]
  verifyStripeSignature(secret, payload, `t=${signed.slice(2, signed.indexOf(','))},v1=${'ab'.repeat(32)},${digest}`)
  assert.throws(() => verifyStripeSignature(secret, payload, signed.replace(/v1=.*/, `v1=${'cd'.repeat(32)}`)), (error: PayvoraError) => error.code === 'WEBHOOK_SIGNATURE_INVALID')

  const { payvora } = await createTestPayvora()
  const header = `${signed.split(',')[0]},v1=${'11'.repeat(32)},${digest}`
  const handled = await payvora.webhooks.handleRaw(payload, header)
  assert.equal(handled.duplicate, false)
  assert.equal((await payvora.webhooks.handleRaw(payload, header)).duplicate, true)

  const { payvora: retried, stripe } = await createTestPayvora()
  const plan = await retried.catalog.upsertPlan({ slug: 'retry', name: 'Retry', creditsPerPeriod: 100, fullMonthlyListAmountCents: 1000, discountedMonthlyAmountCents: 1000, annualDisplayMonthlyAmountCents: 800 })
  await retried.catalog.syncPlan(plan.id)
  const session = await retried.checkout.createSubscription({ accountId: 'ws_retry', planId: plan.id, billingInterval: 'month', ...urls })
  await retried.webhooks.handleEvent(stripe.completeCheckout(session.id))
  const renewal = stripe.emitRenewal((await retried.accounts.get('ws_retry'))!.stripeSubscriptionId!)
  const original = stripe.retrieveSubscription.bind(stripe)
  let failed = false
  stripe.retrieveSubscription = async (id: string) => {
    if (!failed) {
      failed = true
      throw new Error('temporary stripe outage')
    }
    return original(id)
  }
  await assert.rejects(() => retried.webhooks.handleEvent(renewal))
  assert.equal((await retried.accounts.get('ws_retry'))?.creditsBalance, 100)
  await retried.webhooks.handleEvent(renewal)
  assert.equal((await retried.accounts.get('ws_retry'))?.creditsBalance, 200)
  assert.equal((await retried.webhooks.handleEvent(renewal)).duplicate, true)

  let verified = false
  const custom = createPayvora(
    {
      storage: { databaseUrl: 'sqlite::memory:' },
      features: 'all',
      featureEnv: null,
      autoMigrate: true,
      stripe: { mode: 'fake', webhookSecret: 'whsec_unused' },
      webhookVerifier(input) {
        verified = input.signature === 'proxy-ok' && input.rawBody.length > 0
        if (!verified) throw new PayvoraError('WEBHOOK_SIGNATURE_INVALID')
      },
    },
    { stripe },
  )
  await custom.migrate()
  const proxyBody = JSON.stringify({ id: 'evt_proxy', type: 'invoice.payment_failed', data: { object: { id: 'in_proxy' } } })
  await custom.webhooks.handleRaw(proxyBody, 'proxy-ok')
  assert.equal(verified, true)
  await payvora.close()
  await retried.close()
  await custom.close()
})

test('locks release completed keys and hosts can replace the lock', async () => {
  const memory = createMemoryLock()
  await memory.withLock('credits:a', 1000, async () => undefined)
  await Promise.resolve()
  assert.equal(memory.heldKeys(), 0)

  let used = 0
  const lock = {
    async withLock<T>(_key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
      used += 1
      assert.equal(ttlMs, 30_000)
      return fn()
    },
  }
  const opened = await createTestPayvora()
  const payvora = createPayvora({ storage: { databaseUrl: 'sqlite::memory:' }, features: 'all', featureEnv: null, autoMigrate: true, stripe: { mode: 'fake' } }, { stripe: opened.stripe, lock })
  await payvora.migrate()
  await assert.rejects(() => payvora.credits.tryDebitWithAutoTopUp({ accountId: 'missing', amount: 1, reason: 'x', idempotencyKey: 'lock-1' }), (error: PayvoraError) => error.code === 'ACCOUNT_NOT_FOUND')
  assert.equal(used, 1)
  await payvora.close()
  await opened.payvora.close()
})

test('account pages, customer profile, checkout guard, catalog orders, and top-up voiding', async () => {
  const { payvora, stripe } = await createTestPayvora()
  const plan = await payvora.catalog.upsertPlan({ slug: 'guard', name: 'Guard', creditsPerPeriod: 100, fullMonthlyListAmountCents: 2900, discountedMonthlyAmountCents: 2900, annualDisplayMonthlyAmountCents: 1900, topUpPackCredits: 50, topUpPackAmountCents: 500 })
  await payvora.catalog.syncPlan(plan.id)
  await payvora.accounts.ensure('acct_b')
  await payvora.accounts.ensure('acct_a')
  const firstPage = await payvora.admin.listAccounts({ limit: 1 })
  assert.equal(firstPage.items.length, 1)
  assert.ok(firstPage.nextCursor)
  const secondPage = await payvora.admin.listAccounts({ limit: 1, cursor: firstPage.nextCursor! })
  assert.equal(secondPage.items.length, 1)
  assert.notEqual(secondPage.items[0]?.accountId, firstPage.items[0]?.accountId)

  const first = await payvora.checkout.createSubscription({ accountId: 'ws_guard', planId: plan.id, billingInterval: 'month', ...urls })
  const second = await payvora.checkout.createSubscription({ accountId: 'ws_guard', planId: plan.id, billingInterval: 'month', ...urls })
  assert.equal(stripe.sessions.get(first.id)?.status, 'expired')
  assert.notEqual(first.id, second.id)
  await payvora.webhooks.handleEvent(stripe.completeCheckout(second.id))
  await assert.rejects(() => payvora.checkout.createSubscription({ accountId: 'ws_guard', planId: plan.id, billingInterval: 'month', ...urls }), (error: PayvoraError) => error.code === 'INVALID_SUBSCRIPTION_CHANGE')

  const profile = await payvora.accounts.updateCustomer({ accountId: 'ws_guard', email: 'owner@example.com', name: 'Owner', metadata: { team: 'billing' } })
  assert.equal(profile?.email, 'owner@example.com')
  assert.equal(stripe.customers.get(profile!.stripeCustomerId!)?.email, 'owner@example.com')
  const customerId = profile!.stripeCustomerId!
  const priceId = stripe.subscriptions.get(profile!.stripeSubscriptionId!)!.items.data[0]!.price.id
  await stripe.createSubscriptionFromCharge({ customerId, priceId, metadata: { accountId: 'ws_guard' } })
  await assert.rejects(() => payvora.accounts.transferOwnership({ accountId: 'ws_guard', email: 'next@example.com', name: 'Next' }), (error: PayvoraError) => error.code === 'INVALID_SUBSCRIPTION_CHANGE')

  const moved = await payvora.accounts.transferOwnership({ accountId: 'acct_a', email: 'a@example.com', name: 'A' })
  assert.equal(moved?.email, 'a@example.com')

  const offer = await payvora.catalog.upsertOneTimePrice({ slug: 'guest-sync', name: 'Guest sync', amountCents: 700, creditsGranted: 0 })
  await payvora.catalog.syncOneTimePrice(offer.id)
  const productCount = stripe.products.size
  const quote = await payvora.quotes.create({ oneTimePriceId: offer.id, input: {} })
  const order = await payvora.orders.create({ quoteId: quote.id, idempotencyKey: 'guest-catalog' })
  await payvora.orders.payCheckout({ orderId: order.orderId, accessToken: order.accessToken!, idempotencyKey: 'guest-catalog-pay', ...urls })
  assert.equal(stripe.products.size, productCount)
  const session = [...stripe.sessions.values()].find((item) => item.metadata.orderId === order.orderId)
  assert.equal(session?.customerId, undefined)

  await payvora.credits.tryDebit({ accountId: 'ws_guard', amount: 100, reason: 'drain', idempotencyKey: 'drain-guard' })
  stripe.offSessionResult = 'failed'
  await assert.rejects(() => payvora.credits.tryDebitWithAutoTopUp({ accountId: 'ws_guard', amount: 10, reason: 'top', idempotencyKey: 'top-fail' }), (error: PayvoraError) => error.code === 'INSUFFICIENT_CREDITS_RECOVERABLE')
  assert.equal(stripe.voidedInvoiceIds.length, 1)
  assert.equal(stripe.invoiceRecords.get(stripe.voidedInvoiceIds[0]!)?.status, 'void')

  const periodEnd = 1_800_000_000
  await payvora.webhooks.handleEvent({
    id: 'evt_item_period',
    type: 'customer.subscription.updated',
    data: {
      object: {
        id: profile!.stripeSubscriptionId,
        metadata: { accountId: 'ws_guard' },
        status: 'active',
        cancel_at_period_end: false,
        current_period_end: 0,
        items: { data: [{ current_period_end: periodEnd, price: { id: priceId, unit_amount: 2900 } }] },
      },
    },
  })
  assert.equal((await payvora.accounts.get('ws_guard'))?.currentPeriodEnd, new Date(periodEnd * 1000).toISOString())

  const token = stripe.grantSpt({ amountCap: 2900, currency: 'usd', profileId: 'profile_test' })
  await payvora.purchases.paySubscription({ accountId: 'ws_trial', planId: plan.id, billingInterval: 'month', channel: 'spt', idempotencyKey: 'spt-trial', sharedPaymentToken: token })
  assert.equal(stripe.chargeTrialEnds.length, 1)
  assert.ok(stripe.chargeTrialEnds[0]! > Math.floor(Date.now() / 1000))

  const firstPrice = await stripe.ensureRecurringPrice({ productId: 'prod_lookup', unitAmount: 100, currency: 'usd', interval: 'month', lookupKey: 'lookup:test' })
  const samePrice = await stripe.ensureRecurringPrice({ productId: 'prod_lookup', unitAmount: 100, currency: 'usd', interval: 'month', lookupKey: 'lookup:test' })
  const movedPrice = await stripe.ensureRecurringPrice({ productId: 'prod_lookup', unitAmount: 250, currency: 'usd', interval: 'month', lookupKey: 'lookup:test' })
  assert.equal(samePrice.id, firstPrice.id)
  assert.notEqual(movedPrice.id, firstPrice.id)
  assert.equal(stripe.prices.get(firstPrice.id)?.active, false)

  const handler = createPayvoraHandler({ payvora, authenticate: async () => ({ accountId: 'ws_guard', isOwner: true }) })
  const response = await handler(new Request('http://merchant.test/v1/accounts/ws_guard/customer', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'patched@example.com', name: 'Patched' }) }))
  assert.equal(response.status, 200)
  assert.equal((await payvora.accounts.get('ws_guard'))?.email, 'patched@example.com')
  const byEmail = await payvora.admin.listAccounts({ q: 'patched@example.com' })
  assert.equal(byEmail.items[0]?.accountId, 'ws_guard')
  const transferHandler = createPayvoraHandler({ payvora, authenticate: async () => ({ accountId: 'acct_a', isOwner: true }) })
  const transferred = await transferHandler(new Request('http://merchant.test/v1/accounts/acct_a/transfer-ownership', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'new-owner@example.com', name: 'New Owner' }) }))
  assert.equal(transferred.status, 200)
  assert.equal((await payvora.accounts.get('acct_a'))?.email, 'new-owner@example.com')
  await payvora.close()
})

test('real stripe reuses prices, expands upgrade invoices, voids failed top-ups, and offsets the first period', async () => {
  const calls: Array<{ url: string; method: string; body: string }> = []
  const real = new RealStripe({
    secretKey: 'sk_test_example',
    requestMetadataTag: { environment: 'preview' },
    fetchImpl: async (input, init) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      const body = String(init?.body ?? '')
      calls.push({ url, method, body })
      if (url.includes('/prices?') && method === 'GET') {
        if (calls.filter((call) => call.url.includes('/prices?')).length === 1) return json({ data: [] })
        return json({ data: [{ id: 'price_same', product: 'prod_1', unit_amount: 500, currency: 'usd', active: true, recurring: { interval: 'month' } }] })
      }
      if (url.endsWith('/prices') && method === 'POST') return json({ id: 'price_new', unit_amount: 500 })
      if (url.endsWith('/checkout/sessions') && method === 'POST') return json({ id: 'cs_guest', url: 'https://checkout.stripe.test/cs_guest' })
      if (url.endsWith('/customers') && method === 'POST') return json({ id: 'cus_1' })
      if (url.includes('/subscriptions/sub_1') && method === 'GET') return json({ id: 'sub_1', customer: 'cus_1', status: 'active', current_period_end: 10, items: { data: [{ id: 'si_1', price: { id: 'price_old', unit_amount: 100 } }] }, metadata: {} })
      if (url.includes('/subscriptions/sub_1') && method === 'POST') {
        return json({ id: 'sub_1', customer: 'cus_1', status: 'active', current_period_end: 0, items: { data: [{ current_period_end: 1_700_000_000, price: { id: 'price_new', unit_amount: 2500 } }] }, latest_invoice: { id: 'in_up', amount_paid: 2500, currency: 'usd', billing_reason: 'subscription_update', metadata: {} }, metadata: {} })
      }
      if (url.endsWith('/invoiceitems')) return json({ id: 'ii_1' })
      if (url.endsWith('/invoices') && method === 'POST') return json({ id: 'in_fail' })
      if (url.endsWith('/pay')) return jsonError(402, 'card_declined')
      if (url.endsWith('/void')) return json({ id: 'in_fail', status: 'void' })
      if (url.endsWith('/subscriptions') && method === 'POST') return json({ id: 'sub_trial', customer: 'cus_1', status: 'trialing', current_period_end: 0, items: { data: [{ current_period_end: 1_900_000_000 }] }, metadata: {} })
      if (url.includes('/subscriptions/sub_item') && method === 'GET') return json({ id: 'sub_item', customer: 'cus_1', status: 'active', cancel_at_period_end: true, current_period_end: 0, default_payment_method: 'pm_saved', pause_collection: { behavior: 'void', resumes_at: 1_800_000_000 }, items: { data: [{ current_period_end: 99, price: { id: 'price_new', unit_amount: 1 } }] }, metadata: {} })
      return jsonError(404, 'missing')
    },
  })

  const created = await real.ensureRecurringPrice({ productId: 'prod_1', unitAmount: 500, currency: 'usd', interval: 'month', lookupKey: 'plan:1:month' })
  assert.equal(created.id, 'price_new')
  assert.match(calls.find((call) => call.url.endsWith('/prices'))?.body ?? '', /transfer_lookup_key=true/)
  const reused = await real.ensureRecurringPrice({ productId: 'prod_1', unitAmount: 500, currency: 'usd', interval: 'month', lookupKey: 'plan:1:month' })
  assert.equal(reused.id, 'price_same')

  const customer = await real.createCustomer({ accountId: 'acct', email: 'a@example.com', name: 'A' })
  assert.equal(customer.id, 'cus_1')
  assert.match(calls.at(-1)?.body ?? '', /metadata%5Benvironment%5D=preview/)

  const upgraded = await real.updateSubscription({ subscriptionId: 'sub_1', priceId: 'price_new', creditGrant: 'full' })
  assert.match(calls.find((call) => call.method === 'POST' && call.url.includes('/subscriptions/sub_1'))?.body ?? '', /latest_invoice/)
  assert.equal(upgraded.subscription.current_period_end, 1_700_000_000)
  assert.equal((upgraded.invoiceEvent?.data.object as { amount_paid?: number }).amount_paid, 2500)

  const failed = await real.payOffSession({ customerId: 'cus_1', priceId: 'price_new', quantity: 1, metadata: { kind: 'auto_top_up' }, idempotencyKey: 'top' })
  assert.equal(failed.status, 'failed')
  assert.ok(calls.some((call) => call.url.endsWith('/invoices/in_fail/void')))

  const trialEnd = Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60
  await real.createSubscriptionFromCharge({ customerId: 'cus_1', priceId: 'price_new', metadata: { accountId: 'acct' }, trialEnd })
  assert.match(calls.at(-1)?.body ?? '', new RegExp(`trial_end=${trialEnd}`))
  assert.match(calls.at(-1)?.body ?? '', /proration_behavior=none/)

  const loaded = await real.retrieveSubscription('sub_item')
  assert.equal(loaded.current_period_end, 99)
  assert.equal(loaded.cancel_at_period_end, true)
  assert.equal(loaded.default_payment_method, 'pm_saved')
  assert.equal(loaded.pause_collection?.behavior, 'void')
  assert.equal(loaded.pause_collection?.resumes_at, 1_800_000_000)

  await real.createCheckoutSession({ mode: 'payment', priceId: 'price_same', successUrl: urls.successUrl, cancelUrl: urls.cancelUrl, metadata: { kind: 'order', orderId: 'ord_1' }, idempotencyKey: 'guest-cs' })
  assert.doesNotMatch(calls.at(-1)?.body ?? '', /customer_update/)
})

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
}

function jsonError(status: number, code: string): Response {
  return new Response(JSON.stringify({ error: { message: code, code } }), { status, headers: { 'content-type': 'application/json' } })
}
