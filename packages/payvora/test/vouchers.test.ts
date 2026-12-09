// Feature coverage: creditVouchers
import assert from 'node:assert/strict'
import test from 'node:test'
import { PayvoraError } from '../dist/errors.js'
import { createPayvoraHandler } from '../dist/http/index.js'
import type { PayvoraDomainEvent } from '../dist/types/index.js'
import { createTestPayvora } from '../dist/testing/index.js'

test('shared codes grant promo lots, cross depletion thresholds once, and replay', async () => {
  const clock = { now: new Date('2026-08-01T00:00:00.000Z') }
  const { payvora } = await createTestPayvora({ now: () => clock.now })
  const seen: PayvoraDomainEvent[] = []
  payvora.events.on('*', (event) => {
    seen.push(event)
  })
  const created = await payvora.admin.vouchers.createBatch({
    name: 'Partner week',
    kind: 'shared',
    code: 'team-2026',
    creditsAmount: 40,
    maxRedemptions: 5,
    grantMode: 'standalone_access_or_credits',
    expiresAt: '2026-09-01T00:00:00.000Z',
    metadata: { campaign: 'partner' },
  })
  assert.equal(created.codes.length, 1)
  assert.equal(created.codes[0]?.code, 'TEAM-2026')
  assert.equal(created.batch.metadata?.campaign, 'partner')
  assert.equal(created.batch.grantMode, 'standalone_access_or_credits')
  const first = await payvora.vouchers.redeem({ accountId: 'free_a', code: 'team-2026', idempotencyKey: 'redeem-a' })
  const replay = await payvora.vouchers.redeem({ accountId: 'free_a', code: 'TEAM-2026', idempotencyKey: 'redeem-a' })
  assert.equal(replay.replayed, true)
  assert.equal(replay.redemptionId, first.redemptionId)
  assert.equal((await payvora.credits.getBalance('free_a')).byBucket.promo, 40)
  await payvora.vouchers.redeem({ accountId: 'free_b', code: 'TEAM-2026', idempotencyKey: 'redeem-b' })
  await payvora.vouchers.redeem({ accountId: 'free_c', code: 'TEAM-2026', idempotencyKey: 'redeem-c' })
  assert.deepEqual(thresholds(seen), [50])
  await payvora.vouchers.redeem({ accountId: 'free_d', code: 'TEAM-2026', idempotencyKey: 'redeem-d' })
  assert.deepEqual(thresholds(seen), [50, 80])
  await payvora.vouchers.redeem({ accountId: 'free_e', code: 'TEAM-2026', idempotencyKey: 'redeem-e' })
  assert.deepEqual(thresholds(seen), [50, 80, 100])
  await assert.rejects(() => payvora.vouchers.redeem({ accountId: 'free_f', code: 'TEAM-2026', idempotencyKey: 'redeem-f' }), (error: unknown) => error instanceof PayvoraError && error.code === 'VOUCHER_EXHAUSTED')
  await assert.rejects(() => payvora.vouchers.redeem({ accountId: 'free_a', code: 'TEAM-2026', idempotencyKey: 'redeem-a2' }), (error: unknown) => error instanceof PayvoraError && error.code === 'VOUCHER_ALREADY_REDEEMED')
  const lot = (await payvora.credits.getBalance('free_a')).lots.find((item) => item.bucket === 'promo')
  assert.equal(lot?.expiresAt, '2026-09-01T00:00:00.000Z')
  assert.equal(lot?.sourceType, 'voucher')
  await payvora.close()
})

test('personal codes lock the recipient, reject a second code from the same account, and cap at 1000', async () => {
  const { payvora } = await createTestPayvora()
  const created = await payvora.admin.vouchers.createBatch({
    name: 'Invites',
    kind: 'personal',
    creditsAmount: 15,
    count: 2,
    recipientHints: ['guest@example.com', 'hash_subject'],
  })
  assert.equal(created.codes.length, 2)
  assert.match(created.codes[0]?.code ?? '', /^INV-[A-Z2-9]{4}-[A-Z2-9]{4}$/)
  const [first, second] = created.codes
  await assert.rejects(() => payvora.vouchers.redeem({ accountId: 'guest', code: first!.code, recipientHint: 'other@example.com', idempotencyKey: 'bad-hint' }), (error: unknown) => error instanceof PayvoraError && error.code === 'VOUCHER_RECIPIENT_MISMATCH')
  await payvora.vouchers.redeem({ accountId: 'guest', code: first!.code, recipientHint: 'Guest@Example.com', idempotencyKey: 'good-hint' })
  await assert.rejects(() => payvora.vouchers.redeem({ accountId: 'guest', code: second!.code, recipientHint: 'hash_subject', idempotencyKey: 'second-code' }), (error: unknown) => error instanceof PayvoraError && error.code === 'VOUCHER_ALREADY_REDEEMED')
  await payvora.vouchers.redeem({ accountId: 'other', code: second!.code, recipientHint: 'hash_subject', idempotencyKey: 'other-code' })
  await assert.rejects(() => payvora.admin.vouchers.createBatch({ name: 'Too many', kind: 'personal', creditsAmount: 1, count: 1001 }), (error: unknown) => error instanceof PayvoraError && error.code === 'INVALID_INPUT')
  const bulk = await payvora.admin.vouchers.createBatch({ name: 'Bulk', kind: 'personal', creditsAmount: 1, count: 1000 })
  assert.equal(new Set(bulk.codes.map((item: { code: string }) => item.code)).size, 1000)
  await payvora.close()
})

test('disable leaves grants, expiry extends active lots, top-up can apply retroactively, and revoke claws unspent credits', async () => {
  const clock = { now: new Date('2026-08-01T00:00:00.000Z') }
  const { payvora } = await createTestPayvora({ now: () => clock.now })
  const created = await payvora.admin.vouchers.createBatch({
    name: 'Support',
    kind: 'shared',
    creditsAmount: 100,
    maxRedemptions: 5,
    expiresAt: '2026-08-15T00:00:00.000Z',
  })
  const code = created.codes[0]!.code
  await payvora.vouchers.redeem({ accountId: 'holder', code, idempotencyKey: 'hold' })
  await payvora.admin.vouchers.disableBatch(created.batch.id)
  await assert.rejects(() => payvora.vouchers.redeem({ accountId: 'late', code, idempotencyKey: 'late' }), (error: unknown) => error instanceof PayvoraError && error.code === 'VOUCHER_DISABLED')
  assert.equal((await payvora.credits.getBalance('holder')).available, 100)
  const extended = await payvora.admin.vouchers.extendExpiry(created.batch.id, '2026-10-01T00:00:00.000Z')
  assert.equal(extended.expiresAt, '2026-10-01T00:00:00.000Z')
  assert.equal((await payvora.credits.getBalance('holder')).lots.find((item) => item.bucket === 'promo')?.expiresAt, '2026-10-01T00:00:00.000Z')
  const topped = await payvora.admin.vouchers.topUpBatch(created.batch.id, 25, { applyRetroactively: true })
  assert.equal(topped.toppedUp, 1)
  assert.equal((await payvora.credits.getBalance('holder')).available, 125)
  await payvora.credits.tryDebit({ accountId: 'holder', amount: 30, reason: 'use', idempotencyKey: 'spend-30' })
  const revoked = await payvora.admin.vouchers.revokeBatch(created.batch.id)
  assert.equal(revoked.clawedBack, 95)
  assert.equal((await payvora.credits.getBalance('holder')).available, 0)
  const ledger = await payvora.credits.listLedger({ accountId: 'holder', limit: 20 })
  assert.ok(ledger.items.some((item) => item.reason === 'voucher_revoked' && item.amount === 95))
  await payvora.close()
})

test('expireDue ends overdue grants and reconcile applies the same sweep', async () => {
  const clock = { now: new Date('2026-08-01T00:00:00.000Z') }
  const { payvora } = await createTestPayvora({ now: () => clock.now })
  const seen: PayvoraDomainEvent[] = []
  payvora.events.on('*', (event) => {
    seen.push(event)
  })
  const created = await payvora.admin.vouchers.createBatch({
    name: 'Trial access',
    kind: 'personal',
    creditsAmount: 20,
    count: 1,
    expiresAt: '2026-08-10T00:00:00.000Z',
  })
  await payvora.vouchers.redeem({ accountId: 'trial_user', code: created.codes[0]!.code, idempotencyKey: 'trial-code' })
  clock.now = new Date('2026-08-10T00:00:00.000Z')
  const dry = await payvora.reconcile({ dryRun: true })
  assert.equal(dry.expiredVouchers, 0)
  assert.ok(dry.findings.some((finding) => finding.code === 'DUE_VOUCHER_EXPIRY'))
  const swept = await payvora.vouchers.expireDue()
  assert.equal(swept.expired, 1)
  assert.equal((await payvora.vouchers.expireDue()).expired, 0)
  const ledger = await payvora.credits.listLedger({ accountId: 'trial_user', limit: 20 })
  assert.ok(ledger.items.some((item) => item.reason === 'voucher_expired' && item.amount === 20))
  assert.ok(seen.some((event) => event.type === 'voucher.expired'))
  const again = await payvora.admin.vouchers.createBatch({
    name: 'Reconcile',
    kind: 'shared',
    creditsAmount: 5,
    maxRedemptions: 1,
    expiresAt: '2026-08-10T00:00:01.000Z',
  })
  await payvora.vouchers.redeem({ accountId: 'reconcile_user', code: again.codes[0]!.code, idempotencyKey: 'reconcile-code' })
  clock.now = new Date('2026-08-10T00:00:01.000Z')
  const applied = await payvora.reconcile({ dryRun: false })
  assert.equal(applied.expiredVouchers, 1)
  await payvora.accounts.ensure('blocked')
  await payvora.admin.blockAccount({ accountId: 'blocked', reason: 'fraud' })
  const open = await payvora.admin.vouchers.createBatch({ name: 'Open', kind: 'shared', creditsAmount: 5, maxRedemptions: 2 })
  await assert.rejects(() => payvora.vouchers.redeem({ accountId: 'blocked', code: open.codes[0]!.code, idempotencyKey: 'blocked-code' }), (error: unknown) => error instanceof PayvoraError && error.code === 'ACCOUNT_BLOCKED')
  await payvora.close()
})

test('owner redeem and admin batch routes are exposed over HTTP', async () => {
  const { payvora } = await createTestPayvora()
  const handler = createPayvoraHandler({
    payvora,
    authenticate: async (request) => request.headers.get('x-admin') === '1'
      ? { isAdmin: true, accountId: 'admin' }
      : { accountId: 'ws_http', isOwner: true },
  })
  const created = await handler(new Request('http://payvora.test/v1/admin/vouchers/batches', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-admin': '1' },
    body: JSON.stringify({ name: 'HTTP', kind: 'shared', creditsAmount: 8, maxRedemptions: 2, code: 'HTTP-CODE' }),
  }))
  assert.equal(created.status, 201)
  const redeemed = await handler(new Request('http://payvora.test/v1/accounts/ws_http/vouchers/redeem', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': 'http-redeem' },
    body: JSON.stringify({ code: 'HTTP-CODE' }),
  }))
  assert.equal(redeemed.status, 201)
  assert.equal((await payvora.credits.getBalance('ws_http')).byBucket.promo, 8)
  await payvora.close()
})

test('retroactive top-up refills depleted active grants, code-level disable/revoke are scoped, and vouchers attach to paid accounts', async () => {
  const clock = { now: new Date('2026-08-01T00:00:00.000Z') }
  const { payvora } = await createTestPayvora({ now: () => clock.now })
  const batch = await payvora.admin.vouchers.createBatch({
    name: 'Scoped personal',
    kind: 'personal',
    creditsAmount: 10,
    count: 3,
    expiresAt: '2026-09-01T00:00:00.000Z',
  })
  const [c1, c2, c3] = batch.codes
  await payvora.credits.grant({ accountId: 'paid_user', amount: 50, reason: 'subscription_checkout', idempotencyKey: 'sub-50' })
  await payvora.vouchers.redeem({ accountId: 'paid_user', code: c1!.code, idempotencyKey: 'paid-vch' })
  const balance = await payvora.credits.getBalance('paid_user')
  assert.equal(balance.byBucket.plan, 50)
  assert.equal(balance.byBucket.promo, 10)

  await payvora.vouchers.redeem({ accountId: 'spender', code: c2!.code, idempotencyKey: 'spend-vch' })
  await payvora.credits.tryDebit({ accountId: 'spender', amount: 10, reason: 'use', idempotencyKey: 'spend-all' })
  assert.equal((await payvora.credits.getBalance('spender')).available, 0)
  const topped = await payvora.admin.vouchers.topUpBatch(batch.batch.id, 15, { applyRetroactively: true })
  assert.equal(topped.toppedUp, 2)
  assert.equal((await payvora.credits.getBalance('spender')).available, 15)

  await payvora.admin.vouchers.disableCode(c3!.id)
  await assert.rejects(() => payvora.vouchers.redeem({ accountId: 'blocked_c3', code: c3!.code, idempotencyKey: 'c3-red' }), (error: unknown) => error instanceof PayvoraError && error.code === 'VOUCHER_DISABLED')

  const revoked = await payvora.admin.vouchers.revokeCode(c2!.id)
  assert.equal(revoked.clawedBack, 15)
  assert.equal((await payvora.credits.getBalance('spender')).available, 0)
  assert.equal((await payvora.credits.getBalance('paid_user')).byBucket.promo, 25)

  await payvora.admin.vouchers.revokeBatch(batch.batch.id)
  await assert.rejects(() => payvora.admin.vouchers.extendExpiry(batch.batch.id, '2026-10-01T00:00:00.000Z'), (error: unknown) => error instanceof PayvoraError && error.code === 'VOUCHER_REVOKED')
  await assert.rejects(() => payvora.admin.vouchers.topUpBatch(batch.batch.id, 5), (error: unknown) => error instanceof PayvoraError && error.code === 'VOUCHER_REVOKED')
  await payvora.close()
})

function thresholds(events: PayvoraDomainEvent[]): number[] {
  return events.flatMap((event) => event.type === 'voucher.batch_threshold_crossed' ? [event.data.threshold] : [])
}
