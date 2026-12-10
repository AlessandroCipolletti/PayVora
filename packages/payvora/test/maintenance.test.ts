// Feature coverage: retentionPruning
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { configValidateCommand, pruneCommand, workerCommand } from '../dist/cli/commands.js'
import { PayvoraError } from '../dist/errors.js'
import { createPayvoraHandler } from '../dist/http/index.js'
import { createPayvora } from '../dist/server/payvora.js'
import { createTestPayvora } from '../dist/testing/index.js'

const old = '2026-01-01T00:00:00.000Z'
const recent = '2026-02-20T00:00:00.000Z'
const now = '2026-03-01T00:00:00.000Z'

test('dry run counts terminal rows and apply keeps financial and active records', async () => {
  const clock = { now: new Date(old) }
  const { payvora } = await createTestPayvora({
    now: () => clock.now,
    retention: { batchSize: 1, settledReservationsDays: 30 },
  })
  const store = payvora.store
  await store.beginWebhook('evt_old_1', 'invoice.paid', {})
  await store.finishWebhook('evt_old_1')
  await store.beginWebhook('evt_old_2', 'invoice.paid', {})
  await store.finishWebhook('evt_old_2')
  await store.beginWebhook('evt_failed', 'invoice.paid', {})
  await store.failWebhook('evt_failed', 'nope')
  await store.beginWebhook('evt_open', 'invoice.paid', {})
  const published = await store.insertOutbox('acct', 'credit.granted', { keep: false })
  await store.markOutboxPublished(published)
  const pending = await store.insertOutbox('acct', 'credit.granted', { keep: true })
  const dead = await store.insertOutbox('acct', 'credit.granted', { dead: true })
  for (let attempt = 0; attempt < 8; attempt += 1) await store.failOutbox(dead, 'nope', clock.now)
  await store.insertChallenge({ id: 'ch_old', orderId: 'ord_old', attemptId: 'att_old', bindingDigest: 'digest', amount: 100, currency: 'usd', expiresAt: old, state: 'expired' })
  await store.insertChallenge({ id: 'ch_fresh', orderId: 'ord_fresh', attemptId: 'att_fresh', bindingDigest: 'digest', amount: 100, currency: 'usd', expiresAt: '2026-02-25T00:00:00.000Z', state: 'open' })
  await payvora.credits.grant({ accountId: 'acct_prune', amount: 100, reason: 'seed', idempotencyKey: 'seed-grant' })
  const held = await payvora.credits.reserve({ accountId: 'acct_prune', amount: 10, reason: 'job', idempotencyKey: 'hold' })
  const captured = await payvora.credits.reserve({ accountId: 'acct_prune', amount: 10, reason: 'job', idempotencyKey: 'capture-old' })
  await payvora.credits.capture({ reservationId: captured.id, idempotencyKey: 'capture-old-do' })
  const released = await payvora.credits.reserve({ accountId: 'acct_prune', amount: 10, reason: 'job', idempotencyKey: 'release-old' })
  await payvora.credits.release({ reservationId: released.id, idempotencyKey: 'release-old-do' })
  await store.insertPayment({ accountId: 'acct_prune', type: 'initial', amountCents: 500, currency: 'usd', providerObjectId: 'pi_keep' })
  await store.insertOrder({ id: 'ord_keep', quoteId: 'quo_keep', accessTokenHash: 'hash', total: 500, currency: 'usd' })
  const purchase = await store.insertPurchase({ kind: 'one_time', accountId: 'acct_prune', targetId: 'offer', amountMinor: 500, currency: 'usd', state: 'succeeded' })
  await store.audit({ accountId: 'acct_prune', action: 'keep_me', payload: { ok: true } })

  clock.now = new Date(recent)
  await store.beginWebhook('evt_recent', 'invoice.paid', {})
  await store.finishWebhook('evt_recent')
  const recentReservation = await payvora.credits.reserve({ accountId: 'acct_prune', amount: 10, reason: 'job', idempotencyKey: 'capture-recent' })
  await payvora.credits.capture({ reservationId: recentReservation.id, idempotencyKey: 'capture-recent-do' })

  clock.now = new Date(now)
  const preview = await payvora.maintenance.prune({ dryRun: true })
  assert.equal(preview.dryRun, true)
  assert.equal(preview.webhookInbox, 2)
  assert.equal(preview.outbox, 7)
  assert.equal(preview.challenges, 1)
  assert.equal(preview.reservations, 2)
  assert.equal(await store.webhookInboxStatus('evt_old_1'), 'handled')

  const applied = await payvora.maintenance.prune()
  assert.deepEqual(applied, { dryRun: false, webhookInbox: 2, outbox: 7, challenges: 1, reservations: 2 })
  assert.equal(await store.webhookInboxStatus('evt_old_1'), null)
  assert.equal(await store.webhookInboxStatus('evt_old_2'), null)
  assert.equal(await store.webhookInboxStatus('evt_failed'), 'failed')
  assert.equal(await store.webhookInboxStatus('evt_open'), 'received')
  assert.equal(await store.webhookInboxStatus('evt_recent'), 'handled')
  assert.equal(await store.outboxStatus(published), null)
  assert.equal(await store.outboxStatus(pending), 'pending')
  assert.equal(await store.outboxStatus(dead), 'dead_letter')
  assert.equal(await store.getChallenge('ch_old'), null)
  assert.equal((await store.getChallenge('ch_fresh'))?.state, 'open')
  assert.equal((await store.getCreditReservation(held.id))?.status, 'held')
  assert.equal(await store.getCreditReservation(captured.id), null)
  assert.equal(await store.getCreditReservation(released.id), null)
  assert.equal((await store.getCreditReservation(recentReservation.id))?.status, 'captured')
  assert.equal((await payvora.credits.getBalance('acct_prune')).available, 70)
  assert.equal((await payvora.credits.listLedger({ accountId: 'acct_prune', limit: 20 })).items.length > 0, true)
  assert.equal((await payvora.admin.listPayments({ accountId: 'acct_prune' })).items.length, 1)
  assert.equal((await store.getOrder('ord_keep'))?.id, 'ord_keep')
  assert.equal((await store.getPurchase(purchase.id))?.state, 'succeeded')
  const audit = await payvora.admin.listAudit({ limit: 50 })
  assert.equal(audit.items.filter((row: { action: string }) => row.action === 'keep_me').length, 1)
  assert.equal(audit.items.filter((row: { action: string }) => row.action === 'operational_prune').length, 1)
  const again = await payvora.maintenance.prune()
  assert.deepEqual(again, { dryRun: false, webhookInbox: 0, outbox: 0, challenges: 0, reservations: 0 })
  const auditAfter = await payvora.admin.listAudit({ limit: 50 })
  assert.equal(auditAfter.items.filter((row: { action: string }) => row.action === 'operational_prune').length, 1)
  await payvora.close()
})

test('a one-day window prunes only older handled webhooks', async () => {
  const clock = { now: new Date('2026-03-01T00:00:00.000Z') }
  const { payvora } = await createTestPayvora({ now: () => clock.now, retention: { webhookInboxDays: 1, batchSize: 1 } })
  clock.now = new Date('2026-02-27T00:00:00.000Z')
  await payvora.store.beginWebhook('evt_aged', 'invoice.paid', {})
  await payvora.store.finishWebhook('evt_aged')
  clock.now = new Date('2026-03-01T00:00:00.000Z')
  await payvora.store.beginWebhook('evt_today', 'invoice.paid', {})
  await payvora.store.finishWebhook('evt_today')
  const result = await payvora.maintenance.prune()
  assert.equal(result.webhookInbox, 1)
  assert.equal(await payvora.store.webhookInboxStatus('evt_aged'), null)
  assert.equal(await payvora.store.webhookInboxStatus('evt_today'), 'handled')
  await payvora.close()
})

test('the prune command, worker flag, and admin route follow the retention switch', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'payvora-prune-'))
  const databaseUrl = `sqlite:${dir}/payvora.sqlite`
  const clock = { now: new Date('2020-01-01T00:00:00.000Z') }
  const seeded = await createTestPayvora({ databaseUrl, now: () => clock.now })
  await seeded.payvora.store.beginWebhook('evt_cli', 'invoice.paid', {})
  await seeded.payvora.store.finishWebhook('evt_cli')
  await seeded.payvora.close()
  const env = { PAYVORA_DATABASE_URL: databaseUrl, PAYVORA_FEATURES: 'all', PAYVORA_STRIPE_MODE: 'fake', PAYVORA_STRIPE_WEBHOOK_SECRET: 'whsec_test' }
  const dry = await pruneCommand(env, { dryRun: true })
  assert.equal(dry.dryRun, true)
  assert.equal(dry.webhookInbox, 1)
  const applied = await pruneCommand(env)
  assert.equal(applied.dryRun, false)
  assert.equal(applied.webhookInbox, 1)

  const workerDir = mkdtempSync(path.join(tmpdir(), 'payvora-prune-worker-'))
  const workerUrl = `sqlite:${workerDir}/payvora.sqlite`
  const workerSeed = await createTestPayvora({ databaseUrl: workerUrl, now: () => clock.now })
  await workerSeed.payvora.store.beginWebhook('evt_worker', 'invoice.paid', {})
  await workerSeed.payvora.store.finishWebhook('evt_worker')
  await workerSeed.payvora.close()
  const registerPath = path.join(workerDir, 'register.mjs')
  writeFileSync(registerPath, 'export default async function register() {}\n')
  const workerEnv = { PAYVORA_DATABASE_URL: workerUrl, PAYVORA_FEATURES: 'all', PAYVORA_STRIPE_MODE: 'fake', PAYVORA_STRIPE_WEBHOOK_SECRET: 'whsec_test' }
  await workerCommand(workerEnv, { once: true, register: registerPath })
  const stillThere = await createTestPayvora({ databaseUrl: workerUrl })
  assert.equal(await stillThere.payvora.store.webhookInboxStatus('evt_worker'), 'handled')
  await stillThere.payvora.close()
  await workerCommand({ ...workerEnv, PAYVORA_RETENTION_AUTO_PRUNE: 'true' }, { once: true, register: registerPath })
  const pruned = await createTestPayvora({ databaseUrl: workerUrl })
  assert.equal(await pruned.payvora.store.webhookInboxStatus('evt_worker'), null)
  const handler = createPayvoraHandler({ payvora: pruned.payvora, authenticate: async () => ({ isAdmin: true, accountId: 'admin' }) })
  const response = await handler(new Request('https://app.test/v1/admin/maintenance/prune', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ dryRun: true }) }))
  assert.equal(response.status, 200)
  const body = await response.json() as { dryRun: boolean; webhookInbox: number }
  assert.equal(body.dryRun, true)
  assert.equal(body.webhookInbox, 0)
  await pruned.payvora.close()
})

test('retention days and batch size must be positive integers', async () => {
  assert.throws(() => createPayvora({ storage: { databaseUrl: 'sqlite::memory:' }, retention: { batchSize: 0 }, stripe: { mode: 'fake' } }), (error: PayvoraError) => error.code === 'INVALID_INPUT')
  assert.throws(() => createPayvora({ storage: { databaseUrl: 'sqlite::memory:' }, retention: { webhookInboxDays: 1.5 }, stripe: { mode: 'fake' } }), (error: PayvoraError) => error.code === 'INVALID_INPUT')
  const invalid = configValidateCommand({ PAYVORA_DATABASE_URL: 'sqlite::memory:', PAYVORA_RETENTION_AUTO_PRUNE: 'yes' })
  assert.equal(invalid.ok, false)
  const dir = mkdtempSync(path.join(tmpdir(), 'payvora-unmigrated-'))
  await assert.rejects(() => pruneCommand({ PAYVORA_DATABASE_URL: `sqlite:${dir}/payvora.sqlite`, PAYVORA_FEATURES: 'all', PAYVORA_STRIPE_MODE: 'fake', PAYVORA_STRIPE_WEBHOOK_SECRET: 'whsec_test' }, { dryRun: true }), (error: PayvoraError) => error.code === 'MIGRATION_REQUIRED')
})
