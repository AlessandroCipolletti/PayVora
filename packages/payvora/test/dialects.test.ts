// Feature coverage: mysqlMetadata
import assert from 'node:assert/strict'
import test from 'node:test'
import { addCalendarMonths } from '../dist/server/modules/period.js'
import { createTestPayvora } from '../dist/testing/index.js'
import { adoptVersion3, externalDatabaseUrls, withIsolatedDatabase } from './external-db.js'

const start = '2024-01-31T15:00:00.000Z'
const urls = { successUrl: 'https://app.test/success', cancelUrl: 'https://app.test/cancel' }

async function runBehavior(databaseUrl: string): Promise<void> {
  const clock = { now: new Date(start) }
  const { payvora, stripe } = await createTestPayvora({ databaseUrl, now: () => clock.now })
  try {
    if (databaseUrl.startsWith('mysql:') || databaseUrl.startsWith('mariadb:')) {
      assert.equal(payvora.store.db.dialect, 'mysql')
    }
    if (databaseUrl.startsWith('postgres:') || databaseUrl.startsWith('postgresql:')) {
      assert.equal(payvora.store.db.dialect, 'postgres')
    }

    await payvora.credits.grant({ accountId: 'debit', amount: 5, reason: 'seed', idempotencyKey: 'debit-seed' })
    await payvora.store.transaction(async () => {
      await payvora.store.lockAccount('debit')
    })
    const debited = await payvora.credits.tryDebit({ accountId: 'debit', amount: 2, reason: 'use', idempotencyKey: 'debit-1' })
    assert.equal(debited.balanceAfter, 3)
    assert.equal(debited.replayed, false)

    await payvora.credits.grant({ accountId: 'hold', amount: 40, reason: 'seed', idempotencyKey: 'hold-seed' })
    const held = await payvora.credits.reserve({ accountId: 'hold', amount: 15, reason: 'job', idempotencyKey: 'hold-1' })
    const partial = await payvora.credits.capture({ reservationId: held.id, actualAmount: 6, idempotencyKey: 'cap-1' })
    assert.equal(partial.capturedAmount, 6)
    assert.equal((await payvora.credits.getBalance('hold')).available, 34)
    const releaseHold = await payvora.credits.reserve({ accountId: 'hold', amount: 4, reason: 'cancel', idempotencyKey: 'hold-rel' })
    const released = await payvora.credits.release({ reservationId: releaseHold.id, idempotencyKey: 'rel-1' })
    assert.equal(released.status, 'released')
    assert.equal((await payvora.credits.getBalance('hold')).reserved, 0)

    const plan = await payvora.catalog.upsertPlan({
      slug: 'dialect-annual',
      name: 'Annual',
      creditsPerPeriod: 100,
      displayOrder: 2,
      fullMonthlyListAmountCents: 3900,
      discountedMonthlyAmountCents: 2900,
      annualDisplayMonthlyAmountCents: 1900,
      annualCreditReleaseMode: 'monthly_drip',
    })
    await payvora.catalog.syncPlan(plan.id)
    const session = await payvora.checkout.createSubscription({ accountId: 'sub', planId: plan.id, billingInterval: 'year', ...urls })
    await payvora.webhooks.handleEvent(stripe.completeCheckout(session.id))
    const account = await payvora.accounts.get('sub')
    assert.equal(account?.status, 'active')
    assert.ok(account?.stripeSubscriptionId)
    assert.equal((await payvora.credits.getBalance('sub')).available, 100)
    const drip = await payvora.store.getActiveCreditDrip('sub')
    assert.equal(drip?.nextDripAt, addCalendarMonths(start, 1))
    clock.now = new Date(addCalendarMonths(start, 1))
    assert.equal((await payvora.credits.processDueDrips()).issued, 1)
    assert.equal((await payvora.credits.getBalance('sub')).available, 200)
  } finally {
    await payvora.close()
  }
}

async function runEngine(databaseUrl: string): Promise<void> {
  await adoptVersion3(databaseUrl)
  await runBehavior(databaseUrl)
}

test('sqlite, postgres, and mysql adopt a version 3 schema and run debit, reservation, webhook, and drip', async () => {
  await runEngine('sqlite::memory:')
  for (const url of externalDatabaseUrls()) {
    await withIsolatedDatabase(url, runEngine)
  }
})
