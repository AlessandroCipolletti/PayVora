import assert from 'node:assert/strict'
import test from 'node:test'
import { PayvoraError } from '../dist/errors.js'
import { CORE_FEATURE, FEATURE_IDS, FEATURES } from '../dist/features/registry.js'
import type { FeatureId } from '../dist/features/registry.js'
import { routeOwner } from '../dist/features/runtime.js'
import { createPayvoraHandler } from '../dist/http/index.js'
import { HTTP_ROUTES, createPayvora, defineService } from '../dist/server/index.js'
import type { Payvora } from '../dist/server/index.js'

const stripe = { mode: 'fake' as const, secretKey: 'sk_test_fake', webhookSecret: 'whsec_test', channels: ['checkout' as const] }

function closure(id: FeatureId): FeatureId[] {
  const selected = new Set<FeatureId>([id])
  let grew = true
  while (grew) {
    grew = false
    for (const feature of [...selected]) {
      for (const requirement of FEATURES[feature].requires.all) {
        if (!selected.has(requirement)) {
          selected.add(requirement)
          grew = true
        }
      }
      const alternatives = FEATURES[feature].requires.any
      if (alternatives.length > 0 && !alternatives.some((requirement) => selected.has(requirement))) {
        const first = alternatives[0]
        if (first) {
          selected.add(first)
          grew = true
        }
      }
    }
  }
  return FEATURE_IDS.filter((feature) => selected.has(feature))
}

function allowedTables(features: readonly FeatureId[]): Set<string> {
  const tables = new Set<string>(CORE_FEATURE.tables)
  for (const feature of features) {
    for (const table of FEATURES[feature].tables) tables.add(table)
  }
  return tables
}

function watchSql(payvora: { store: Payvora['store'] }): Set<string> {
  const seen = new Set<string>()
  const db = payvora.store.db as unknown as Record<string, (...args: unknown[]) => unknown>
  for (const method of ['exec', 'get', 'all', 'run']) {
    const original = db[method]
    if (typeof original !== 'function') continue
    db[method] = (sql: unknown, ...args: unknown[]) => {
      const text = typeof sql === 'string' ? sql : ''
      for (const match of text.matchAll(/payvora_[a-z0-9_]+/gi)) {
        seen.add(match[0].toLowerCase())
      }
      return original.call(payvora.store.db, sql, ...args)
    }
  }
  return seen
}

async function exercise(payvora: Payvora, feature: FeatureId): Promise<void> {
  if (feature === 'catalog') {
    await payvora.catalog.upsertPlan({ slug: 'free', name: 'Free', creditsPerPeriod: 0, fullMonthlyListAmountCents: 0, discountedMonthlyAmountCents: 0, annualDisplayMonthlyAmountCents: 0 })
    assert.equal((await payvora.catalog.listPlans()).length, 1)
    await assert.rejects(
      async () => payvora.admin.refund({ orderId: 'ord_missing' }),
      (error: PayvoraError) => error.code === 'FEATURE_NOT_ENABLED' && error.message.includes('guest-orders'),
    )
    await assert.rejects(
      async () => payvora.admin.refund({ purchaseId: 'pur_missing' }),
      (error: PayvoraError) => error.code === 'FEATURE_NOT_ENABLED' && error.message.includes('account-purchases'),
    )
    return
  }
  if (feature === 'credits') {
    await payvora.accounts.ensure('acct_credits')
    const granted = await payvora.credits.grant({ accountId: 'acct_credits', amount: 5, reason: 'seed', idempotencyKey: 'grant-credits' })
    assert.equal(granted.balanceAfter, 5)
    const refunded = await payvora.webhooks.handleEvent({ id: 'evt_refund_credits', type: 'charge.refunded', data: { object: { id: 'ch_credits', payment_intent: 'pi_credits', amount: 100, amount_refunded: 100, refunded: true, currency: 'usd' } } })
    assert.equal(refunded.ignored, undefined)
    return
  }
  if (feature === 'credit-reservations') {
    await payvora.accounts.ensure('acct_hold')
    await payvora.credits.grant({ accountId: 'acct_hold', amount: 5, reason: 'seed', idempotencyKey: 'grant-hold' })
    const reserved = await payvora.credits.reserve({ accountId: 'acct_hold', amount: 2, reason: 'job', idempotencyKey: 'hold-1' })
    assert.equal(reserved.amount, 2)
    return
  }
  if (feature === 'credit-debt') {
    await payvora.accounts.ensure('acct_debt')
    await payvora.credits.grant({ accountId: 'acct_debt', amount: 1, reason: 'seed', idempotencyKey: 'grant-debt' })
    await assert.rejects(
      async () => payvora.admin.forgiveCreditDebt({ accountId: 'acct_debt', amount: 1, reason: 'none', idempotencyKey: 'forgive-1' }),
      (error: PayvoraError) => error.code === 'INVALID_INPUT',
    )
    return
  }
  if (feature === 'subscriptions') {
    await payvora.accounts.ensure('acct_sub')
    assert.ok(await payvora.accounts.updateSettings({ accountId: 'acct_sub' }))
    const updated = await payvora.webhooks.handleEvent({
      id: 'evt_sub_updated',
      type: 'customer.subscription.updated',
      data: { object: { id: 'sub_runtime', status: 'active', metadata: { accountId: 'acct_sub' }, items: { data: [{ price: { id: 'price_runtime' } }] } } },
    })
    assert.equal(updated.ignored, undefined)
    return
  }
  if (feature === 'auto-top-up') {
    const plan = await payvora.catalog.upsertPlan({ slug: 'top', name: 'Top', creditsPerPeriod: 10, fullMonthlyListAmountCents: 100, discountedMonthlyAmountCents: 100, annualDisplayMonthlyAmountCents: 80, topUpPackCredits: 5, topUpPackAmountCents: 50 })
    const price = await payvora.catalog.upsertPlanTopUp({ planId: plan.id, currency: 'usd', amountCents: 50, credits: 5 })
    assert.equal(price.amountCents, 50)
    return
  }
  if (feature === 'metered-overage') {
    const plan = await payvora.catalog.upsertPlan({ slug: 'meter', name: 'Meter', creditsPerPeriod: 10, fullMonthlyListAmountCents: 100, discountedMonthlyAmountCents: 100, annualDisplayMonthlyAmountCents: 80, overageMode: 'metered' })
    const price = await payvora.catalog.upsertPlanOveragePrice({ planId: plan.id, currency: 'usd', interval: 'month', unitAmountMinor: 1 })
    assert.equal(price.unitAmountMinor, 1)
    return
  }
  if (feature === 'account-purchases') {
    await assert.rejects(
      async () => payvora.purchases.paySubscription({ accountId: 'acct_buy', planId: 'missing', billingInterval: 'month', channel: 'checkout', idempotencyKey: 'buy-sub', successUrl: 'https://app.test/ok', cancelUrl: 'https://app.test/cancel' }),
      (error: PayvoraError) => error.code === 'FEATURE_NOT_ENABLED' && error.message.includes('subscriptions'),
    )
    return
  }
  if (feature === 'discounts') {
    const saved = await payvora.discounts.upsert({ code: 'SAVE10', kind: 'percent', percentOff: 10 })
    if (!saved) throw new Error('missing discount')
    assert.equal(saved.code, 'SAVE10')
    return
  }
  if (feature === 'guest-orders' || feature === 'agent-payments') {
    await payvora.registerService(defineService({
      id: 'doc',
      version: '1',
      description: 'Document',
      inputSchema: { type: 'object' },
      pricing: { type: 'fixed', amountMinor: 100, currency: 'usd' },
      fulfillment: { mode: 'sync', handler: async () => ({ ok: true }) },
    }))
    if (feature === 'guest-orders') {
      const quote = await payvora.quotes.create({ serviceId: 'doc' })
      const order = await payvora.orders.create({ quoteId: quote.id, idempotencyKey: 'runtime-order' })
      assert.ok(order.orderId)
      return
    }
    await assert.rejects(async () => payvora.orders.payMpp({ orderId: 'missing', accessToken: 'token' }), (error: PayvoraError) => error.code !== 'FEATURE_NOT_ENABLED')
    return
  }
  if (feature === 'custom-contracts') {
    const created = await payvora.admin.createCustomContract({
      accountId: 'acct_contract',
      name: 'Zero',
      creditsPerPeriod: 0,
      unitAmountMinor: 100,
      currency: 'usd',
      interval: 'month',
      collectionMethod: 'checkout',
      successUrl: 'https://app.test/ok',
      cancelUrl: 'https://app.test/cancel',
    })
    assert.ok(created)
    return
  }
  if (feature === 'trials') {
    const due = await payvora.trials.processDue()
    assert.deepEqual(due.converted, [])
    return
  }
  if (feature === 'catalog-versions') {
    const draft = await payvora.catalogs.createDraft({ name: '2026' })
    assert.equal(draft.catalog?.name, '2026')
    return
  }
  if (feature === 'vouchers') {
    const batch = await payvora.admin.vouchers.createBatch({ name: 'Gift', kind: 'shared', creditsAmount: 5, code: 'GIFT', maxRedemptions: 1 })
    assert.equal(batch.batch.name, 'Gift')
    return
  }
  if (feature === 'credit-drips') {
    const drips = await payvora.credits.processDueDrips()
    assert.equal(drips.issued, 0)
    return
  }
  if (feature === 'addons') {
    const addon = await payvora.catalog.upsertAddon({ slug: 'seat-pack', name: 'Seat pack', creditsPerPeriod: 0, amountCents: 100, interval: 'month' })
    assert.equal(addon.slug, 'seat-pack')
    return
  }
  await payvora.accounts.ensure('acct_seats')
  await assert.rejects(
    async () => payvora.subscriptions.updateSeats({ accountId: 'acct_seats', quantity: 2 }),
    (error: PayvoraError) => error.code === 'INVALID_SUBSCRIPTION_CHANGE',
  )
}

test('every handler route has one owner', () => {
  for (const route of HTTP_ROUTES) {
    assert.ok(routeOwner(route.method, route.path), `${route.method} ${route.path}`)
  }
})

test('enabled features mount their routes and do not query other tables', async () => {
  for (const feature of FEATURE_IDS) {
    const features = closure(feature)
    const payvora = createPayvora({ storage: { databaseUrl: 'sqlite::memory:' }, features, featureEnv: null, autoMigrate: true, stripe })
    await payvora.readyPromise()
    const seen = watchSql(payvora)
    try {
      const openapi = payvora.discovery.openapi() as { paths: Record<string, unknown> }
      const expected = new Set<string>(CORE_FEATURE.routes.map((route) => route.slice(route.indexOf(' ') + 1)))
      for (const id of features) {
        for (const route of FEATURES[id].routes) expected.add(route.slice(route.indexOf(' ') + 1))
      }
      if (!payvora.config.publicUsageEndpoint.enabled) {
        expected.delete('/v1/powered-by')
      }
      assert.deepEqual(new Set(Object.keys(openapi.paths)), expected, feature)
      const handler = createPayvoraHandler({ payvora })
      const health = await handler(new Request('http://merchant.test/health'))
      assert.notEqual(health.status, 404, feature)
      const disabled = FEATURE_IDS.find((id) => !features.includes(id) && FEATURES[id].routes.length > 0)
      if (disabled) {
        const route = FEATURES[disabled].routes[0] ?? ''
        const space = route.indexOf(' ')
        const method = route.slice(0, space)
        const path = route.slice(space + 1).replace(/\{[^}]+\}/g, 'x')
        const missing = await handler(new Request(`http://merchant.test${path}`, { method }))
        assert.equal(missing.status, 404, `${feature} disabled ${route}`)
      }
      await exercise(payvora, feature)
      const allowed = allowedTables(features)
      const foreign = [...seen].filter((table) => !allowed.has(table))
      assert.deepEqual(foreign, [], feature)
    } finally {
      await payvora.close()
    }
  }
})

test('tax reconcile reads price tables only for enabled features', async () => {
  const payvora = createPayvora({
    storage: { databaseUrl: 'sqlite::memory:' },
    features: ['catalog'],
    featureEnv: null,
    autoMigrate: true,
    stripe: { ...stripe, tax: { mode: 'stripe_tax', defaultTaxBehavior: 'exclusive' } },
  })
  try {
    await payvora.readyPromise()
    const seen = watchSql(payvora)
    await payvora.reconcile({ dryRun: true })
    const foreign = [...seen].filter((table) => !allowedTables(['catalog']).has(table))
    assert.deepEqual(foreign, [])
  } finally {
    await payvora.close()
  }
})

test('a disabled feature rejects SDK calls and ignores its webhooks', async () => {
  const payvora = createPayvora({ storage: { databaseUrl: 'sqlite::memory:' }, features: ['catalog'], featureEnv: null, autoMigrate: true, stripe })
  try {
    const closed = payvora as Payvora
    await assert.rejects(
      async () => closed.credits.grant({ accountId: 'acct', amount: 1, reason: 'seed', idempotencyKey: 'no-credits' }),
      (error: PayvoraError) => error.code === 'FEATURE_NOT_ENABLED' && error.message.includes('"credits"') && error.message.includes('PAYVORA_FEATURES=catalog,credits'),
    )
    const ignored = await payvora.webhooks.handleEvent({ id: 'evt_invoice', type: 'invoice.paid', data: { object: {} } })
    assert.deepEqual(ignored, { duplicate: false, ignored: true })
    assert.equal(await payvora.store.webhookInboxStatus('evt_invoice'), 'ignored')
    const replay = await payvora.webhooks.handleEvent({ id: 'evt_invoice', type: 'invoice.paid', data: { object: {} } })
    assert.deepEqual(replay, { duplicate: true })
    const unknown = await payvora.webhooks.handleEvent({ id: 'evt_unknown', type: 'customer.created', data: { object: {} } })
    assert.deepEqual(unknown, { duplicate: false, ignored: true })
    assert.equal(await payvora.store.webhookInboxStatus('evt_unknown'), 'ignored')
  } finally {
    await payvora.close()
  }
})
