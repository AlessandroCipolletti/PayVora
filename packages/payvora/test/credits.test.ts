// Feature coverage: creditLots creditRollover spendingLimits creditLedger offSessionCreditPacks
import assert from 'node:assert/strict'
import test from 'node:test'
import { PayvoraError } from '../dist/errors.js'
import { createPayvoraHandler } from '../dist/http/index.js'
import { createMcpServer } from '../dist/mcp/index.js'
import { openDriver } from '../dist/storage/driver.js'
import { PayvoraStore } from '../dist/storage/store.js'
import { createTestPayvora } from '../dist/testing/index.js'

const urls = { successUrl: 'https://app.test/success', cancelUrl: 'https://app.test/cancel' }

async function subscribed(accountId = 'ws_credits') {
  const now = new Date('2026-06-01T00:00:00.000Z')
  const ctx = await createTestPayvora({ now: () => now })
  const plan = await ctx.payvora.catalog.upsertPlan({
    slug: 'starter',
    name: 'Starter',
    creditsPerPeriod: 1000,
    displayOrder: 1,
    fullMonthlyListAmountCents: 3900,
    discountedMonthlyAmountCents: 2900,
    annualDisplayMonthlyAmountCents: 1900,
    topUpPackCredits: 500,
    topUpPackAmountCents: 900,
  })
  await ctx.payvora.catalog.syncPlan(plan.id)
  const session = await ctx.payvora.checkout.createSubscription({ accountId, planId: plan.id, billingInterval: 'month', ...urls })
  await ctx.payvora.webhooks.handleEvent(ctx.stripe.completeCheckout(session.id))
  return { ...ctx, now, plan, accountId }
}

test('debits spend rollover, plan, promo, trial, and top-up in that order', async () => {
  const { payvora } = await createTestPayvora()
  const accountId = 'ws_order'
  const grant = (bucket: string, amount: number, expiresAt: string | null, key: string) =>
    payvora.credits.grant({ accountId, amount, reason: 'seed', idempotencyKey: key, metadata: expiresAt ? { bucket, expiresAt } : { bucket } })
  await grant('rollover', 2, '2027-03-01T00:00:00.000Z', 'lot-roll-late')
  await grant('rollover', 2, '2027-02-01T00:00:00.000Z', 'lot-roll-soon')
  await grant('plan', 2, null, 'lot-plan')
  await grant('promo', 2, '2027-05-01T00:00:00.000Z', 'lot-promo')
  await grant('trial', 2, '2027-04-01T00:00:00.000Z', 'lot-trial')
  await grant('topup', 2, null, 'lot-top')
  const spent = await payvora.credits.tryDebit({ accountId, amount: 7, reason: 'use', idempotencyKey: 'spend-order' })
  assert.equal(spent.balanceAfter, 5)
  const ledger = await payvora.credits.listLedger({ accountId, kind: 'debit' })
  const allocations = ledger.items[0]?.metadata?.allocations as Array<{ bucket: string; amount: number }>
  assert.deepEqual(allocations.map((item) => `${item.bucket}:${item.amount}`), ['rollover:2', 'rollover:2', 'plan:2', 'trial:1'])
  const balance = await payvora.credits.getBalance(accountId)
  assert.equal(balance.byBucket.trial, 1)
  assert.equal(balance.byBucket.promo, 2)
  assert.equal(balance.byBucket.topup, 2)
  assert.equal(balance.available, 5)
  const restored = await payvora.credits.refund({ accountId, amount: 2, reason: 'undo', idempotencyKey: 'refund-lots', originalDebitKey: 'spend-order' })
  assert.equal(restored.balanceAfter, 7)
  const again = await payvora.credits.getBalance(accountId)
  assert.equal(again.byBucket.rollover, 2)
  const standalone = await payvora.credits.refund({ accountId, amount: 3, reason: 'goodwill', idempotencyKey: 'refund-promo' })
  assert.equal((await payvora.credits.getBalance(accountId)).byBucket.promo, 5)
  assert.equal(standalone.balanceAfter, 10)
  const page = await payvora.credits.listLedger({ accountId, limit: 1 })
  assert.equal(page.items.length, 1)
  assert.ok(page.nextCursor)
  const next = await payvora.credits.listLedger({ accountId, limit: 1, cursor: page.nextCursor! })
  assert.notEqual(next.items[0]?.id, page.items[0]?.id)
  await payvora.close()
})

test('rollover policy, frozen top-ups, and lot expiry', async () => {
  const { payvora, stripe, now, plan, accountId } = await subscribed()
  await payvora.catalog.upsertPlan({
    slug: 'starter',
    name: 'Starter',
    creditsPerPeriod: 1000,
    displayOrder: 1,
    fullMonthlyListAmountCents: 3900,
    discountedMonthlyAmountCents: 2900,
    annualDisplayMonthlyAmountCents: 1900,
    rolloverPolicy: { enabled: true, maxRolloverCredits: 100, expiresAfterPeriods: 1 },
  })
  await payvora.credits.grant({ accountId, amount: 25, reason: 'credit_package', idempotencyKey: 'pack-grant', kind: 'topup' })
  await payvora.webhooks.handleEvent(stripe.emitRenewal((await payvora.accounts.get(accountId))?.stripeSubscriptionId ?? ''))
  const rolled = await payvora.credits.getBalance(accountId)
  assert.equal(rolled.byBucket.rollover, 100)
  assert.equal(rolled.byBucket.plan, 1000)
  assert.equal(rolled.byBucket.topup, 25)
  now.setTime(Date.parse(rolled.lots.find((lot) => lot.bucket === 'rollover')?.expiresAt ?? '') + 1000)
  const dry = await payvora.reconcile({ dryRun: true })
  assert.ok(dry.findings.some((finding) => finding.code === 'DUE_CREDIT_EXPIRY'))
  assert.equal(dry.expiredLots, 0)
  const applied = await payvora.reconcile({ dryRun: false })
  assert.equal(applied.expiredLots, 1)
  assert.equal((await payvora.credits.getBalance(accountId)).byBucket.rollover, 0)
  await payvora.subscriptions.cancel({ accountId, mode: 'immediate' })
  const frozen = await payvora.credits.getBalance(accountId)
  assert.equal(frozen.available, 0)
  assert.equal(frozen.frozen, 25)
  assert.equal(frozen.byBucket.topup, 25)
  const again = await payvora.checkout.createSubscription({ accountId, planId: plan.id, billingInterval: 'month', ...urls })
  await payvora.webhooks.handleEvent(stripe.completeCheckout(again.id))
  const resumed = await payvora.credits.getBalance(accountId)
  assert.equal(resumed.frozen, 0)
  assert.equal(resumed.byBucket.topup, 25)
  assert.equal(resumed.byBucket.plan, 1000)
  await payvora.close()
})

test('disabled rollover drops leftover plan credits and a due downgrade applies the cap', async () => {
  const { payvora, stripe, now, plan, accountId } = await subscribed('ws_drop')
  const lower = await payvora.catalog.upsertPlan({
    slug: 'basic',
    name: 'Basic',
    creditsPerPeriod: 100,
    displayOrder: 0,
    fullMonthlyListAmountCents: 900,
    discountedMonthlyAmountCents: 900,
    annualDisplayMonthlyAmountCents: 700,
  })
  await payvora.catalog.syncPlan(lower.id)
  await payvora.catalog.upsertPlan({
    slug: 'starter',
    name: 'Starter',
    creditsPerPeriod: 1000,
    displayOrder: 1,
    fullMonthlyListAmountCents: 3900,
    discountedMonthlyAmountCents: 2900,
    annualDisplayMonthlyAmountCents: 1900,
    rolloverPolicy: { enabled: false },
  })
  await payvora.webhooks.handleEvent(stripe.emitRenewal((await payvora.accounts.get(accountId))?.stripeSubscriptionId ?? ''))
  assert.equal((await payvora.accounts.get(accountId))?.creditsBalance, 1000)
  await payvora.catalog.upsertPlan({
    slug: 'starter',
    name: 'Starter',
    creditsPerPeriod: 1000,
    displayOrder: 1,
    fullMonthlyListAmountCents: 3900,
    discountedMonthlyAmountCents: 2900,
    annualDisplayMonthlyAmountCents: 1900,
    rolloverPolicy: { enabled: true, maxRolloverCredits: 40 },
  })
  await payvora.subscriptions.change({ accountId, planId: lower.id, billingInterval: 'month', intent: 'downgrade' })
  now.setTime(Date.parse((await payvora.accounts.get(accountId))?.currentPeriodEnd ?? '') + 1000)
  const applied = await payvora.subscriptions.applyDueDowngrades()
  assert.deepEqual(applied.applied, [accountId])
  const balance = await payvora.credits.getBalance(accountId)
  assert.equal(balance.byBucket.rollover, 40)
  assert.equal(balance.byBucket.plan, 0)
  assert.equal((await payvora.accounts.get(accountId))?.planId, lower.id)
  await payvora.close()
  assert.equal(plan.slug, 'starter')
})

test('spending limits, milestones, ledger routes, and off-session packs', async () => {
  const { payvora, stripe, now, plan, accountId } = await subscribed('ws_caps')
  await payvora.store.updateAccount(accountId, { currentPeriodEnd: new Date(now.getTime() + 20 * 24 * 60 * 60 * 1000).toISOString() })
  const seen: number[] = []
  payvora.events.on('credit.threshold_crossed', (event) => {
    if (event.type === 'credit.threshold_crossed') seen.push(event.data.threshold)
  })
  await payvora.accounts.setSpendingLimit({ accountId, credits: 800, period: 'day' })
  await payvora.credits.tryDebit({ accountId, amount: 700, reason: 'use', idempotencyKey: 'cap-700' })
  await payvora.credits.tryDebit({ accountId, amount: 100, reason: 'use', idempotencyKey: 'cap-800' })
  await assert.rejects(() => payvora.credits.tryDebit({ accountId, amount: 1, reason: 'use', idempotencyKey: 'cap-over' }), (error: PayvoraError) => error.code === 'SPENDING_LIMIT_REACHED' && error.httpStatus === 403)
  assert.deepEqual(seen, [70, 80])
  await payvora.credits.tryDebit({ accountId, amount: 1, reason: 'replay-check', idempotencyKey: 'cap-800' })
  assert.deepEqual(seen, [70, 80])
  now.setUTCDate(now.getUTCDate() + 7)
  await payvora.accounts.setSpendingLimit({ accountId, credits: 10, period: 'week' })
  await payvora.credits.tryDebit({ accountId, amount: 10, reason: 'week', idempotencyKey: 'week-ok' })
  await assert.rejects(() => payvora.credits.tryDebit({ accountId, amount: 1, reason: 'week', idempotencyKey: 'week-over' }), (error: PayvoraError) => error.code === 'SPENDING_LIMIT_REACHED')
  now.setUTCMonth(now.getUTCMonth() + 1)
  await payvora.accounts.setSpendingLimit({ accountId, credits: 5, period: 'month' })
  const month = await payvora.accounts.getSpendingLimitUsage(accountId)
  assert.equal(month.used, 0)
  assert.equal(month.remaining, 5)
  const topupBefore = (await payvora.credits.getBalance(accountId)).byBucket.topup
  await assert.rejects(() => payvora.credits.tryDebitWithAutoTopUp({ accountId, amount: 5000, reason: 'cap-before-charge', idempotencyKey: 'cap-auto-1' }), (error: PayvoraError) => error.code === 'SPENDING_LIMIT_REACHED')
  assert.equal((await payvora.credits.getBalance(accountId)).byBucket.topup, topupBefore)

  const handler = createPayvoraHandler({ payvora, authenticate: async () => ({ accountId, isOwner: true }) })
  const listed = await handler(new Request(`http://merchant.test/v1/accounts/${accountId}/credits/ledger?limit=1`))
  assert.equal(listed.status, 200)
  const denied = await handler(new Request('http://merchant.test/v1/credits/debit', { method: 'POST', body: JSON.stringify({ amount: 9, reason: 'http', idempotencyKey: 'http-over' }) }))
  assert.equal(denied.status, 403)
  const body = await denied.json()
  assert.equal(body.code, 'SPENDING_LIMIT_REACHED')
  const admin = createPayvoraHandler({ payvora, authenticate: async () => ({ isAdmin: true }) })
  const adminLedger = await admin(new Request(`http://merchant.test/v1/admin/accounts/${accountId}/credits/ledger`))
  assert.equal(adminLedger.status, 200)

  const mcp = createMcpServer(payvora)
  const mcpDenied = await mcp.handle({ id: 9, method: 'tools/call', params: { name: 'debit_credits', arguments: { accountId, amount: 9, idempotencyKey: 'mcp-over' } } })
  assert.equal(mcpDenied.error?.data?.code, 'SPENDING_LIMIT_REACHED')
  assert.equal(mcpDenied.error?.data?.httpStatus, 403)
  const mcpBalance = await mcp.handle({ id: 10, method: 'tools/call', params: { name: 'get_credit_balance', arguments: { accountId } } })
  assert.match(JSON.stringify(mcpBalance), /available/)

  const pack = await payvora.catalog.upsertCreditPackage({ slug: 'pack', name: 'Pack', creditsAmount: 30, amountCents: 500 })
  await payvora.catalog.syncCreditPackage(pack.id)
  const bought = await payvora.purchases.buyCreditPackageOffSession({ accountId, packageId: pack.id, successUrl: urls.successUrl, cancelUrl: urls.cancelUrl, idempotencyKey: 'pack-1' })
  assert.equal(bought.status, 'paid')
  assert.equal((await payvora.credits.getBalance(accountId)).byBucket.topup, 30)
  stripe.offSessionResult = 'failed'
  const fallback = await payvora.purchases.buyCreditPackageOffSession({ accountId, packageId: pack.id, successUrl: urls.successUrl, cancelUrl: urls.cancelUrl, idempotencyKey: 'pack-2' })
  assert.equal(fallback.status, 'checkout')
  assert.match(fallback.url ?? '', /checkout\.stripe\.test/)

  await payvora.catalog.upsertPlanPrice({ planId: plan.id, currency: 'eur', interval: 'month', promotionalAmountCents: 2500, listAmountCents: 3500 })
  await payvora.catalog.upsertPlanTopUp({ planId: plan.id, currency: 'eur', amountCents: 300, credits: 7 })
  await payvora.catalog.syncPlan(plan.id)
  const eur = (await payvora.store.listPrices(plan.id)).find((price) => price.currency === 'eur' && price.interval === 'month')
  const sub = stripe.subscriptions.get((await payvora.accounts.get(accountId))?.stripeSubscriptionId ?? '')
  assert.ok(sub && eur?.stripePriceId)
  sub.items.data[0]!.price.id = eur.stripePriceId
  await payvora.accounts.setSpendingLimit({ accountId, credits: null })
  const before = (await payvora.accounts.get(accountId))?.creditsBalance ?? 0
  stripe.offSessionResult = 'paid'
  await payvora.credits.tryDebitWithAutoTopUp({ accountId, amount: before + 1, reason: 'eur-top', idempotencyKey: 'eur-top' })
  const after = await payvora.accounts.get(accountId)
  assert.equal(after?.creditsBalance, before + 7 - (before + 1))
  await payvora.close()
})

test('schema 9 backfills an existing balance into a plan lot', async () => {
  const driver = await openDriver('sqlite::memory:')
  const store = new PayvoraStore(driver, () => new Date('2026-06-01T00:00:00.000Z'))
  await store.migrate()
  await driver.run('DELETE FROM payvora_schema_migrations WHERE version>=9')
  await store.ensureAccount('legacy')
  await store.updateAccount('legacy', { creditsBalance: 42 })
  await driver.run('DELETE FROM payvora_credit_lots')
  store.migrated = false
  await store.migrate()
  const lots = await store.listCreditLots('legacy')
  assert.equal(lots.length, 1)
  assert.equal(lots[0]?.bucket, 'plan')
  assert.equal(lots[0]?.remainingAmount, 42)
  assert.equal(await store.schemaVersion(), 20)
  await driver.close()
})
