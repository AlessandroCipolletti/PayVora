// Feature coverage: domainEvents transactionalOutbox outboxRetry outboxDeadLetter
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { workerCommand } from '../dist/cli/commands.js'
import { PayvoraError } from '../dist/errors.js'
import { createPayvoraHandler } from '../dist/http/index.js'
import { openDriver } from '../dist/storage/driver.js'
import { PayvoraStore } from '../dist/storage/store.js'
import { createTestPayvora } from '../dist/testing/index.js'
import type { PayvoraDomainEvent } from '../dist/types/index.js'

test('a rolled-back transaction emits no domain event', async () => {
  const { payvora } = await createTestPayvora()
  let calls = 0
  payvora.events.on('credit.granted', () => {
    calls += 1
  })
  await assert.rejects(() => payvora.withEvents(() => payvora.store.transaction(async () => {
    await payvora.recordEvent({
      type: 'credit.granted',
      accountId: 'acct_rollback',
      correlationId: 'rollback',
      data: { amount: 1, balanceAfter: 1, reason: 'manual', idempotencyKey: 'rollback' },
    })
    throw new Error('rollback')
  })))
  assert.equal(calls, 0)
  assert.equal((await payvora.store.db.all('SELECT id FROM payvora_outbox')).length, 0)
  await payvora.close()
})

test('listeners run after commit, retries back off, and replay publishes a dead letter', async () => {
  const now = new Date('2026-01-01T00:00:00.000Z')
  const { payvora } = await createTestPayvora({ now: () => now })
  const seen: PayvoraDomainEvent[] = []
  let failures = 0
  const failing = async () => {
    failures += 1
    throw new Error('listener failed')
  }
  payvora.events.on('credit.granted', failing)
  const granted = await payvora.credits.grant({ accountId: 'acct_events', amount: 4, reason: 'manual', idempotencyKey: 'grant-1' })
  assert.equal(granted.balanceAfter, 4)
  assert.equal(failures, 1)
  const replayedGrant = await payvora.credits.grant({ accountId: 'acct_events', amount: 4, reason: 'manual', idempotencyKey: 'grant-1' })
  assert.equal(replayedGrant.replayed, true)
  assert.equal(failures, 1)
  const row = await payvora.store.db.get<{ id: string; status: string; attempts: number; next_attempt_at: string }>('SELECT id, status, attempts, next_attempt_at FROM payvora_outbox WHERE kind=?', ['credit.granted'])
  assert.equal(row?.status, 'pending')
  assert.equal(row?.attempts, 1)
  assert.equal(row?.next_attempt_at, new Date(now.getTime() + 1000).toISOString())
  assert.equal((await payvora.outbox.processBatch()).claimed, 0)
  now.setTime(now.getTime() + 1000)
  await payvora.store.db.run('UPDATE payvora_outbox SET max_attempts=2 WHERE id=?', [row!.id])
  const dead = await payvora.outbox.processBatch()
  assert.equal(dead.dead, 1)
  assert.equal((await payvora.store.db.get<{ status: string }>('SELECT status FROM payvora_outbox WHERE id=?', [row!.id]))?.status, 'dead_letter')
  payvora.events.off('credit.granted', failing)
  payvora.events.on('credit.granted', (event) => {
    seen.push(event)
  })
  const handler = createPayvoraHandler({
    payvora,
    authenticate: async (request) => (request.headers.get('x-admin') === '1' ? { isAdmin: true } : null),
  })
  const denied = await handler(new Request('http://merchant.test/v1/admin/outbox/dead-letters'))
  assert.equal(denied.status, 403)
  const listed = await handler(new Request('http://merchant.test/v1/admin/outbox/dead-letters', { headers: { 'x-admin': '1' } }))
  assert.equal(listed.status, 200)
  const body = await listed.json()
  assert.equal(body.items[0].id, row!.id)
  const replay = await handler(new Request(`http://merchant.test/v1/admin/outbox/${row!.id}/replay`, { method: 'POST', headers: { 'x-admin': '1' } }))
  assert.equal(replay.status, 200)
  assert.equal((await replay.json()).outcome, 'published')
  assert.equal(seen.length, 1)
  assert.equal(seen[0]?.type, 'credit.granted')
  if (seen[0]?.type === 'credit.granted') assert.equal(seen[0].data.amount, 4)
  assert.equal((await payvora.doctor()).checks.find((check) => check.id === 'outbox')?.detail, 'pending 0, dead 0')
  await assert.rejects(() => payvora.outbox.replay('missing'), (error: PayvoraError) => error.code === 'INVALID_INPUT')
  await payvora.close()
})

test('schema 7 outbox columns survive the migration to schema 8', async () => {
  const driver = await openDriver('sqlite::memory:')
  await driver.exec(`CREATE TABLE payvora_schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)`)
  await driver.exec(`INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (6, '2020-01-01T00:00:00.000Z')`)
  await driver.exec(`CREATE TABLE payvora_outbox (
    id TEXT PRIMARY KEY,
    aggregate_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    published_at TEXT
  )`)
  await driver.run(
    `INSERT INTO payvora_outbox (id, aggregate_id, kind, payload_json, created_at, published_at) VALUES (?, ?, ?, ?, ?, ?)`,
    ['out_old', 'order_old', 'ORDER_PAID', '{}', '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:01.000Z'],
  )
  const store = new PayvoraStore(driver, () => new Date('2026-01-01T00:00:00.000Z'))
  await store.migrate()
  assert.equal(await store.schemaVersion(), 20)
  const migrated = await driver.get<{ status: string; attempts: number }>('SELECT status, attempts FROM payvora_outbox WHERE id=?', ['out_old'])
  assert.equal(migrated?.status, 'published')
  assert.equal(Number(migrated?.attempts), 0)
  await driver.close()
})

test('the worker drains a pending outbox row', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'payvora-outbox-'))
  const databaseUrl = `sqlite:${dir}/payvora.sqlite`
  const now = new Date(Date.now() - 60_000)
  const { payvora } = await createTestPayvora({ databaseUrl, now: () => now })
  payvora.events.on('credit.granted', () => {
    throw new Error('leave it pending')
  })
  await payvora.credits.grant({ accountId: 'acct_worker', amount: 2, reason: 'manual', idempotencyKey: 'worker-grant' })
  assert.equal((await payvora.store.listPendingOutbox()).length, 1)
  await payvora.close()
  const registerPath = path.join(dir, 'register.mjs')
  writeFileSync(registerPath, 'export default async function register() {}\n')
  const env = { PAYVORA_DATABASE_URL: databaseUrl, PAYVORA_STRIPE_MODE: 'fake', PAYVORA_STRIPE_WEBHOOK_SECRET: 'whsec_test' }
  const ran = await workerCommand(env, { once: true, register: registerPath })
  assert.equal('processed' in ran && ran.processed, false)
  const driver = await openDriver(databaseUrl)
  const row = await driver.get<{ status: string }>('SELECT status FROM payvora_outbox WHERE kind=?', ['credit.granted'])
  assert.equal(row?.status, 'published')
  await driver.close()
})

test('expired outbox leases are reclaimed and dead letters paginate', async () => {
  const now = new Date('2026-01-01T00:00:00.000Z')
  const { payvora } = await createTestPayvora({ now: () => now })
  const seen: string[] = []
  payvora.events.on('*', (event) => {
    seen.push(event.id)
  })
  await payvora.store.insertDomainEvent({
    id: 'evt_stale',
    type: 'credit.granted',
    occurredAt: now.toISOString(),
    accountId: 'acct_lease',
    correlationId: 'lease-1',
    data: { amount: 1, balanceAfter: 1, reason: 'manual', idempotencyKey: 'lease-1' },
  })
  await payvora.store.db.run(
    `UPDATE payvora_outbox SET status='processing', lease_owner='dead_worker', lease_until=? WHERE id='evt_stale'`,
    [new Date(now.getTime() - 1000).toISOString()],
  )
  const batch = await payvora.outbox.processBatch()
  assert.equal(batch.published, 1)
  assert.deepEqual(seen, ['evt_stale'])

  for (const id of ['evt_dead_1', 'evt_dead_2']) {
    await payvora.store.insertDomainEvent({
      id,
      type: 'invoice.payment_failed',
      occurredAt: new Date(now.getTime() + (id === 'evt_dead_2' ? 1000 : 0)).toISOString(),
      accountId: 'acct_lease',
      correlationId: id,
      data: { invoiceId: id },
    })
    await payvora.store.db.run(`UPDATE payvora_outbox SET status='dead_letter', attempts=8, last_error='boom' WHERE id=?`, [id])
  }
  const page1 = await payvora.outbox.listDeadLetters({ limit: 1 })
  assert.equal(page1.items.length, 1)
  assert.ok(page1.nextCursor)
  const page2 = await payvora.outbox.listDeadLetters({ limit: 1, cursor: page1.nextCursor! })
  assert.equal(page2.items.length, 1)
  assert.notEqual(page1.items[0].id, page2.items[0].id)
  assert.equal(page2.nextCursor, null)
  const reconciled = await payvora.reconcile({ dryRun: true })
  assert.ok(reconciled.findings.some((finding) => finding.code === 'DEAD_LETTER_OUTBOX'))
  await payvora.close()
})

test('billing flows emit the typed domain event catalog', async () => {
  const now = new Date('2026-01-01T00:00:00.000Z')
  const { payvora, stripe } = await createTestPayvora({ now: () => now })
  const types: PayvoraDomainEvent['type'][] = []
  payvora.events.on('*', (event) => {
    types.push(event.type)
  })
  const urls = { successUrl: 'https://app.test/success', cancelUrl: 'https://app.test/cancel' }
  const starter = await payvora.catalog.upsertPlan({ name: 'Starter', slug: 'starter', creditsPerPeriod: 5, displayOrder: 1, fullMonthlyListAmountCents: 1000, discountedMonthlyAmountCents: 1000, annualDisplayMonthlyAmountCents: 800, topUpPackCredits: 5, topUpPackAmountCents: 500 })
  const pro = await payvora.catalog.upsertPlan({ name: 'Pro', slug: 'pro', creditsPerPeriod: 20, displayOrder: 2, fullMonthlyListAmountCents: 2500, discountedMonthlyAmountCents: 2500, annualDisplayMonthlyAmountCents: 2000, topUpPackCredits: 10, topUpPackAmountCents: 900 })
  await payvora.catalog.syncAll()

  const subSession = await payvora.checkout.createSubscription({ accountId: 'acct_all', planId: starter.id, billingInterval: 'month', ...urls })
  await payvora.webhooks.handleEvent(stripe.completeCheckout(subSession.id))
  const account = await payvora.accounts.get('acct_all')
  await payvora.credits.tryDebit({ accountId: 'acct_all', amount: 2, reason: 'use', idempotencyKey: 'deb-1' })
  await payvora.credits.refund({ accountId: 'acct_all', amount: 1, reason: 'refund', idempotencyKey: 'ref-1' })
  await payvora.accounts.updateSettings({ accountId: 'acct_all', autoPurchaseExtraCredits: true })
  await payvora.credits.tryDebitWithAutoTopUp({ accountId: 'acct_all', amount: 6, reason: 'topup-use', idempotencyKey: 'deb-topup' })

  await payvora.webhooks.handleEvent(stripe.emitRenewal(account!.stripeSubscriptionId!))
  await payvora.webhooks.handleEvent({ id: 'evt_fail_inv', type: 'invoice.payment_failed', data: { object: { id: 'in_fail', metadata: { accountId: 'acct_all' } } } })
  await payvora.subscriptions.change({ accountId: 'acct_all', planId: pro.id, billingInterval: 'month', intent: 'upgrade' })
  await payvora.subscriptions.change({ accountId: 'acct_all', planId: starter.id, billingInterval: 'month', intent: 'downgrade' })
  now.setTime(Date.parse((await payvora.accounts.get('acct_all'))!.currentPeriodEnd!) + 1000)
  await payvora.subscriptions.applyDueDowngrades()

  const subId = (await payvora.accounts.get('acct_all'))!.stripeSubscriptionId!
  await payvora.webhooks.handleEvent(stripe.emitSubscriptionUpdated(subId, { cancel_at_period_end: true }))
  await payvora.webhooks.handleEvent(stripe.emitSubscriptionUpdated(subId, { cancel_at_period_end: false }))
  await payvora.webhooks.handleEvent(stripe.emitSubscriptionDeleted(subId))

  await payvora.registerService({
    id: 'ok',
    version: '1.0',
    description: 'ok',
    inputSchema: { type: 'object', additionalProperties: true },
    pricing: { type: 'fixed', amountMinor: 500, currency: 'usd' },
    fulfillment: { mode: 'sync', handler: async () => ({ ok: true }) },
  })
  await payvora.registerService({
    id: 'fail',
    version: '1.0',
    description: 'fail',
    inputSchema: { type: 'object', additionalProperties: true },
    pricing: { type: 'fixed', amountMinor: 500, currency: 'usd' },
    fulfillment: { mode: 'sync', handler: async () => { throw new Error('boom') } },
  })
  const q1 = await payvora.quotes.create({ serviceId: 'ok', input: {} })
  const o1 = await payvora.orders.create({ quoteId: q1.id, idempotencyKey: 'o1' })
  const p1 = await payvora.orders.payCheckout({ orderId: o1.orderId, accessToken: o1.accessToken!, ...urls, idempotencyKey: 'p1' })
  await payvora.webhooks.handleEvent(stripe.completeCheckout(p1.sessionId))
  await payvora.orders.requestRefund({ orderId: o1.orderId, accessToken: o1.accessToken!, amountMinor: 200 })

  const q2 = await payvora.quotes.create({ serviceId: 'fail', input: {} })
  const o2 = await payvora.orders.create({ quoteId: q2.id, idempotencyKey: 'o2' })
  const p2 = await payvora.orders.payCheckout({ orderId: o2.orderId, accessToken: o2.accessToken!, ...urls, idempotencyKey: 'p2' })
  const completed2 = stripe.completeCheckout(p2.sessionId)
  await payvora.webhooks.handleEvent(completed2)
  await payvora.webhooks.handleEvent({ id: 'evt_disp', type: 'charge.dispute.created', data: { object: { payment_intent: completed2.data.object.payment_intent, status: 'needs_response', amount: 500 } } })
  await payvora.webhooks.handleEvent({ id: 'evt_disp_up', type: 'charge.dispute.updated', data: { object: { payment_intent: completed2.data.object.payment_intent, status: 'under_review', amount: 500 } } })
  await payvora.webhooks.handleEvent({ id: 'evt_disp_closed', type: 'charge.dispute.closed', data: { object: { payment_intent: completed2.data.object.payment_intent, status: 'won', amount: 500 } } })

  for (const expected of [
    'subscription.created',
    'subscription.renewed',
    'subscription.upgraded',
    'subscription.downgrade_scheduled',
    'subscription.downgraded',
    'subscription.cancel_scheduled',
    'subscription.cancel_reverted',
    'subscription.canceled',
    'invoice.paid',
    'invoice.payment_failed',
    'credit.granted',
    'credit.debited',
    'credit.refunded',
    'credit.expired',
    'credit.auto_top_up',
    'order.paid',
    'order.fulfilled',
    'order.failed',
    'payment.refunded',
    'dispute.created',
    'dispute.updated',
    'dispute.closed',
  ] as const) {
    assert.ok(types.includes(expected), `missing event ${expected}`)
  }
  await payvora.close()
})
