// Feature coverage: creditReservations
import assert from 'node:assert/strict'
import test from 'node:test'
import { PayvoraError } from '../dist/errors.js'
import { createPayvoraHandler } from '../dist/http/index.js'
import type { PayvoraDomainEvent } from '../dist/types/index.js'
import { createTestPayvora } from '../dist/testing/index.js'

test('reserve, replay, partial capture, exact capture, over capture, and release', async () => {
  const { payvora } = await createTestPayvora()
  const seen: PayvoraDomainEvent[] = []
  payvora.events.on('*', (event) => {
    seen.push(event)
  })
  await payvora.credits.grant({ accountId: 'job', amount: 50, reason: 'seed', idempotencyKey: 'plan-50', metadata: { bucket: 'plan' } })
  await payvora.credits.grant({ accountId: 'job', amount: 50, reason: 'seed', idempotencyKey: 'promo-50', metadata: { bucket: 'promo' } })
  const held = await payvora.credits.reserve({ accountId: 'job', amount: 70, reason: 'render', idempotencyKey: 'hold-1' })
  const replay = await payvora.credits.reserve({ accountId: 'job', amount: 70, reason: 'render', idempotencyKey: 'hold-1' })
  assert.equal(replay.replayed, true)
  assert.equal(replay.id, held.id)
  const mid = await payvora.credits.getBalance('job')
  assert.equal(mid.available, 30)
  assert.equal(mid.reserved, 70)
  assert.equal(mid.byBucket.plan, 0)
  assert.equal(mid.byBucket.promo, 30)
  const partial = await payvora.credits.capture({ reservationId: held.id, actualAmount: 10, idempotencyKey: 'cap-1' })
  assert.equal(partial.status, 'captured')
  assert.equal(partial.capturedAmount, 10)
  const afterPartial = await payvora.credits.getBalance('job')
  assert.equal(afterPartial.available, 90)
  assert.equal(afterPartial.reserved, 0)
  assert.equal(afterPartial.byBucket.plan, 40)
  assert.equal(afterPartial.byBucket.promo, 50)
  await assert.rejects(() => payvora.credits.release({ reservationId: held.id, idempotencyKey: 'rel-late' }), (error: unknown) => error instanceof PayvoraError && error.code === 'RESERVATION_SETTLED')

  const exactHold = await payvora.credits.reserve({ accountId: 'job', amount: 20, reason: 'exact', idempotencyKey: 'hold-exact' })
  const exact = await payvora.credits.capture({ reservationId: exactHold.id, idempotencyKey: 'cap-exact' })
  assert.equal(exact.capturedAmount, 20)
  const exactReplay = await payvora.credits.capture({ reservationId: exactHold.id, idempotencyKey: 'cap-exact' })
  assert.equal(exactReplay.replayed, true)
  assert.equal(exactReplay.capturedAmount, 20)
  assert.equal((await payvora.credits.getBalance('job')).available, 70)

  const zeroHold = await payvora.credits.reserve({ accountId: 'job', amount: 5, reason: 'zero', idempotencyKey: 'hold-zero' })
  const zeroCap = await payvora.credits.capture({ reservationId: zeroHold.id, actualAmount: 0, idempotencyKey: 'cap-zero' })
  assert.equal(zeroCap.capturedAmount, 0)
  assert.equal((await payvora.credits.getBalance('job')).available, 70)

  const overHold = await payvora.credits.reserve({ accountId: 'job', amount: 10, reason: 'over', idempotencyKey: 'hold-over' })
  const beforeOver = (await payvora.credits.getBalance('job')).available
  await assert.rejects(() => payvora.credits.capture({ reservationId: overHold.id, actualAmount: beforeOver + 10 + 1, idempotencyKey: 'cap-fail' }), (error: unknown) => error instanceof PayvoraError && error.code === 'INSUFFICIENT_CREDITS')
  assert.equal((await payvora.credits.getBalance('job')).reserved, 10)
  const over = await payvora.credits.capture({ reservationId: overHold.id, actualAmount: 25, idempotencyKey: 'cap-over' })
  assert.equal(over.capturedAmount, 25)
  assert.equal((await payvora.credits.getBalance('job')).available, 70 - 25)

  const releaseHold = await payvora.credits.reserve({ accountId: 'job', amount: 15, reason: 'cancel', idempotencyKey: 'hold-rel' })
  const released = await payvora.credits.release({ reservationId: releaseHold.id, reason: 'job failed', idempotencyKey: 'rel-1' })
  assert.equal(released.status, 'released')
  const releaseReplay = await payvora.credits.release({ reservationId: releaseHold.id, reason: 'job failed', idempotencyKey: 'rel-1' })
  assert.equal(releaseReplay.replayed, true)
  assert.equal((await payvora.credits.getBalance('job')).reserved, 0)
  assert.ok(seen.some((event) => event.type === 'credit.reserved'))
  assert.ok(seen.some((event) => event.type === 'credit.captured'))
  assert.ok(seen.some((event) => event.type === 'credit.released'))
  await payvora.close()
})

test('holds count toward the spending limit and expire through reconcile', async () => {
  const clock = { now: new Date('2026-08-01T00:00:00.000Z') }
  const { payvora } = await createTestPayvora({ now: () => clock.now })
  const expiredEvents: PayvoraDomainEvent[] = []
  payvora.events.on('credit.reservation_expired', (event) => {
    expiredEvents.push(event)
  })
  await payvora.credits.grant({ accountId: 'capped', amount: 100, reason: 'seed', idempotencyKey: 'cap-seed' })
  await payvora.accounts.setSpendingLimit({ accountId: 'capped', credits: 50, period: 'month' })
  const firstHold = await payvora.credits.reserve({ accountId: 'capped', amount: 40, reason: 'first', idempotencyKey: 'cap-hold' })
  const usage = await payvora.accounts.getSpendingLimitUsage('capped')
  assert.equal(usage.used, 40)
  assert.equal(usage.remaining, 10)
  await assert.rejects(() => payvora.credits.reserve({ accountId: 'capped', amount: 20, reason: 'second', idempotencyKey: 'cap-hold-2' }), (error: unknown) => error instanceof PayvoraError && error.code === 'SPENDING_LIMIT_REACHED')
  await assert.rejects(() => payvora.credits.capture({ reservationId: firstHold.id, actualAmount: 55, idempotencyKey: 'cap-over-limit' }), (error: unknown) => error instanceof PayvoraError && error.code === 'SPENDING_LIMIT_REACHED')

  await payvora.admin.blockAccount({ accountId: 'capped', reason: 'abuse' })
  await assert.rejects(() => payvora.credits.reserve({ accountId: 'capped', amount: 5, reason: 'blocked', idempotencyKey: 'cap-blocked' }), (error: unknown) => error instanceof PayvoraError && error.code === 'ACCOUNT_BLOCKED')

  await payvora.credits.grant({ accountId: 'later', amount: 12, reason: 'seed', idempotencyKey: 'later-seed' })
  await payvora.credits.reserve({ accountId: 'later', amount: 12, reason: 'timed', idempotencyKey: 'timed', ttlSeconds: 60 })
  clock.now = new Date('2026-08-01T00:01:01.000Z')
  const dry = await payvora.reconcile({ dryRun: true })
  assert.equal(dry.expiredReservations, 0)
  assert.ok(dry.findings.some((finding) => finding.code === 'DUE_CREDIT_RESERVATION'))
  const applied = await payvora.reconcile({ dryRun: false })
  assert.equal(applied.expiredReservations, 1)
  assert.equal((await payvora.credits.expireDueReservations()).expired, 0)
  assert.equal(expiredEvents.length, 1)
  const balance = await payvora.credits.getBalance('later')
  assert.equal(balance.available, 12)
  assert.equal(balance.reserved, 0)
  await payvora.close()
})

test('owner reservation routes hold, capture, release, and isolate accounts', async () => {
  const { payvora } = await createTestPayvora()
  await payvora.credits.grant({ accountId: 'ws_http', amount: 30, reason: 'seed', idempotencyKey: 'http-seed' })
  await payvora.credits.grant({ accountId: 'ws_other', amount: 30, reason: 'seed', idempotencyKey: 'other-seed' })
  const handler = createPayvoraHandler({
    payvora,
    authenticate: async (request) => ({ accountId: request.headers.get('x-account') ?? 'ws_http', isOwner: true }),
  })
  const created = await handler(new Request('http://payvora.test/v1/accounts/ws_http/credits/reservations', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': 'http-hold' },
    body: JSON.stringify({ amount: 18, reason: 'clip' }),
  }))
  assert.equal(created.status, 201)
  const body = await created.json() as { id: string }

  const foreignCapture = await handler(new Request(`http://payvora.test/v1/accounts/ws_other/credits/reservations/${body.id}/capture`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': 'foreign-cap', 'x-account': 'ws_other' },
    body: JSON.stringify({ actualAmount: 8 }),
  }))
  assert.equal(foreignCapture.status, 404)

  const captured = await handler(new Request(`http://payvora.test/v1/accounts/ws_http/credits/reservations/${body.id}/capture`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': 'http-cap' },
    body: JSON.stringify({ actualAmount: 8 }),
  }))
  assert.equal(captured.status, 200)
  assert.equal((await payvora.credits.getBalance('ws_http')).available, 22)

  const createdTwo = await handler(new Request('http://payvora.test/v1/accounts/ws_http/credits/reservations', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': 'http-hold-2' },
    body: JSON.stringify({ amount: 10, reason: 'clip-2' }),
  }))
  const bodyTwo = await createdTwo.json() as { id: string }
  const released = await handler(new Request(`http://payvora.test/v1/accounts/ws_http/credits/reservations/${bodyTwo.id}/release`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': 'http-rel' },
    body: JSON.stringify({ reason: 'aborted' }),
  }))
  assert.equal(released.status, 200)
  assert.equal((await payvora.credits.getBalance('ws_http')).available, 22)
  assert.equal((await payvora.credits.getBalance('ws_http')).reserved, 0)
  await payvora.close()
})

test('over capture bills the meter when the remaining lots cannot cover the delta', async () => {
  const { payvora, stripe } = await createTestPayvora()
  const plan = await payvora.catalog.upsertPlan({
    slug: 'meter-hold',
    name: 'Meter hold',
    creditsPerPeriod: 100,
    displayOrder: 1,
    fullMonthlyListAmountCents: 4900,
    discountedMonthlyAmountCents: 3900,
    annualDisplayMonthlyAmountCents: 2900,
    overageMode: 'metered',
    billingThresholdMinor: 250,
  })
  await payvora.catalog.upsertPlanOveragePrice({ planId: plan.id, currency: 'usd', interval: 'month', unitAmountMinor: 100 })
  await payvora.catalog.syncPlan(plan.id)
  await payvora.accounts.ensure('ws_meter_hold')
  await payvora.accounts.updateSettings({ accountId: 'ws_meter_hold', overageEnabled: true })
  const session = await payvora.checkout.createSubscription({ accountId: 'ws_meter_hold', planId: plan.id, billingInterval: 'month', successUrl: 'https://app.test/success', cancelUrl: 'https://app.test/cancel' })
  await payvora.webhooks.handleEvent(stripe.completeCheckout(session.id))
  const held = await payvora.credits.reserve({ accountId: 'ws_meter_hold', amount: 80, reason: 'render', idempotencyKey: 'meter-hold' })
  const captured = await payvora.credits.capture({ reservationId: held.id, actualAmount: 110, idempotencyKey: 'meter-cap' })
  assert.equal(captured.capturedAmount, 110)
  assert.equal((await payvora.credits.getBalance('ws_meter_hold')).available, 0)
  assert.equal((await payvora.accounts.get('ws_meter_hold'))?.meteredOverageCredits, 10)
  assert.equal(stripe.meterEvents.filter((event) => event.value === 10 && event.identifier === 'meter:meter-cap').length, 1)
  await payvora.close()
})
