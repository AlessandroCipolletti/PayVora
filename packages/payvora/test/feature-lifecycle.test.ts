import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { featuresEnableCommand } from '../dist/cli/commands.js'
import { main as cliMain } from '../dist/cli/main.js'
import { PayvoraError } from '../dist/errors.js'
import { FEATURES, type FeatureId } from '../dist/features/registry.js'
import { createPayvora } from '../dist/server/index.js'

const stripe = { mode: 'fake' as const, channels: ['checkout' as const] }
const at = '2026-06-01T00:00:00.000Z'

const planInput = {
  slug: 'basic',
  name: 'Basic',
  creditsPerPeriod: 0,
  fullMonthlyListAmountCents: 100,
  discountedMonthlyAmountCents: 100,
  annualDisplayMonthlyAmountCents: 80,
  overageMode: 'none' as const,
}

function databaseUrl(name: string): string {
  return `sqlite:${mkdtempSync(path.join(tmpdir(), `payvora-${name}-`))}/payvora.sqlite`
}

async function runCli(args: string[], env: NodeJS.ProcessEnv): Promise<{ code: number; body: Record<string, unknown> }> {
  const logs: string[] = []
  const original = console.log
  const previous: NodeJS.ProcessEnv = {}
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('PAYVORA_')) {
      previous[key] = process.env[key]
      delete process.env[key]
    }
  }
  Object.assign(process.env, env)
  console.log = (line?: unknown) => {
    logs.push(String(line))
  }
  try {
    const code = await cliMain(['node', 'payvora', ...args])
    return { code, body: JSON.parse(logs.at(-1) ?? '{}') as Record<string, unknown> }
  } finally {
    console.log = original
    for (const key of Object.keys(process.env)) {
      if (key.startsWith('PAYVORA_')) {
        delete process.env[key]
      }
    }
    Object.assign(process.env, previous)
  }
}

function cliEnv(url: string, features: string): NodeJS.ProcessEnv {
  return { PAYVORA_DATABASE_URL: url, PAYVORA_FEATURES: features, PAYVORA_STRIPE_MODE: 'fake' }
}

async function openMigrated(url: string, features: 'saas' | 'saas-credits' | 'all') {
  const payvora = createPayvora({ storage: { databaseUrl: url }, features, featureEnv: null, stripe })
  await payvora.migrate()
  return payvora
}

test('enable --plan reports tables, routes, webhooks, config, and activation counts', async () => {
  const url = databaseUrl('plan')
  const payvora = await openMigrated(url, 'saas')
  const plan = await payvora.catalog.upsertPlan(planInput)
  await payvora.store.db.run('UPDATE payvora_plans SET credits_per_period=? WHERE id=?', [50, plan.id])
  await payvora.store.db.run(
    'INSERT INTO payvora_accounts (account_id, plan_id, stripe_subscription_id, status, billing_interval, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ['acct_live', plan.id, 'sub_live', 'active', 'month', at, at],
  )
  await payvora.close()

  const credits = await runCli(['features', 'enable', 'credits', '--plan'], cliEnv(url, 'saas'))
  assert.equal(credits.code, 0)
  assert.equal(credits.body.apply, false)
  assert.equal(credits.body.unchanged, false)
  assert.deepEqual(credits.body.features, ['credits'])
  assert.deepEqual(credits.body.tables, [...FEATURES.credits.tables])
  assert.deepEqual(credits.body.routes, [...FEATURES.credits.routes])
  assert.deepEqual(credits.body.webhookEvents, [])
  assert.deepEqual(credits.body.config, [...FEATURES.credits.config])
  assert.equal(credits.body.payvoraFeatures, 'PAYVORA_FEATURES=catalog,credits,subscriptions,account-purchases,discounts')
  const creditStep = (credits.body.activation as { feature: string; policy: string; summary: string; rows: number }[])[0]
  assert.equal(creditStep?.feature, 'credits')
  assert.equal(creditStep?.policy, 'grant-on-next-renewal')
  assert.match(creditStep?.summary ?? '', /next renewal/)
  assert.match(creditStep?.summary ?? '', /--grant-now/)
  assert.equal(creditStep?.rows, 1)

  const trials = await runCli(['features', 'enable', 'trials', '--plan'], cliEnv(url, 'saas'))
  assert.equal(trials.code, 0)
  assert.deepEqual(trials.body.tables, [...FEATURES.trials.tables])
  assert.deepEqual(trials.body.routes, [...FEATURES.trials.routes])
  assert.deepEqual(trials.body.webhookEvents, [...FEATURES.trials.webhookEvents])
  assert.deepEqual(trials.body.config, [...FEATURES.trials.config])
  const trialStep = (trials.body.activation as { summary: string; rows: number }[])[0]
  assert.equal(trialStep?.summary, 'This feature has no activation step.')
  assert.equal(trialStep?.rows, 0)
})

test('enable --apply grants on the next renewal, and a second apply does nothing', async () => {
  const url = databaseUrl('renew')
  const payvora = await openMigrated(url, 'saas')
  const plan = await payvora.catalog.upsertPlan(planInput)
  await payvora.store.db.run('UPDATE payvora_plans SET credits_per_period=? WHERE id=?', [50, plan.id])
  await payvora.store.db.run(
    'INSERT INTO payvora_accounts (account_id, plan_id, stripe_subscription_id, status, billing_interval, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ['acct_live', plan.id, 'sub_live', 'active', 'month', at, at],
  )
  await payvora.close()
  const env = cliEnv(url, 'saas')
  const first = await runCli(['features', 'enable', 'credits', '--apply'], env)
  assert.equal(first.code, 0)
  assert.equal(first.body.unchanged, false)
  assert.equal(first.body.payvoraFeatures, 'PAYVORA_FEATURES=catalog,credits,subscriptions,account-purchases,discounts')
  const applied = await openMigrated(url, 'saas')
  const balance = await applied.store.db.get<{ credits_balance: number }>('SELECT credits_balance FROM payvora_accounts WHERE account_id=?', ['acct_live'])
  const ledger = await applied.store.db.get<{ total: number }>('SELECT COUNT(*) AS total FROM payvora_credit_ledger')
  const status = await applied.store.db.get<{ activation_status: string }>('SELECT activation_status FROM payvora_features WHERE feature=?', ['credits'])
  assert.equal(Number(balance?.credits_balance), 0)
  assert.equal(Number(ledger?.total), 0)
  assert.equal(status?.activation_status, 'complete')
  await applied.close()
  const second = await runCli(['features', 'enable', 'credits', '--apply'], env)
  assert.equal(second.code, 0)
  assert.equal(second.body.unchanged, true)
  assert.equal((second.body.activation as { rows: number }[])[0]?.rows, 0)
  const again = await openMigrated(url, 'saas')
  const still = await again.store.db.get<{ credits_balance: number }>('SELECT credits_balance FROM payvora_accounts WHERE account_id=?', ['acct_live'])
  assert.equal(Number(still?.credits_balance), 0)
  await again.close()
})

test('--grant-now grants the current period once', async () => {
  const url = databaseUrl('now')
  const payvora = await openMigrated(url, 'saas')
  const plan = await payvora.catalog.upsertPlan(planInput)
  await payvora.store.db.run('UPDATE payvora_plans SET credits_per_period=? WHERE id=?', [50, plan.id])
  await payvora.store.db.run(
    'INSERT INTO payvora_accounts (account_id, plan_id, stripe_subscription_id, status, billing_interval, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ['acct_live', plan.id, 'sub_live', 'active', 'month', at, at],
  )
  await payvora.close()
  const env = cliEnv(url, 'saas')
  assert.equal((await runCli(['features', 'enable', 'credits', '--apply', '--grant-now'], env)).code, 0)
  assert.equal((await runCli(['features', 'enable', 'credits', '--apply', '--grant-now'], env)).body.unchanged, true)
  const check = await openMigrated(url, 'saas')
  const balance = await check.store.db.get<{ credits_balance: number }>('SELECT credits_balance FROM payvora_accounts WHERE account_id=?', ['acct_live'])
  const ledger = await check.store.db.get<{ total: number }>('SELECT COUNT(*) AS total FROM payvora_credit_ledger')
  assert.equal(Number(balance?.credits_balance), 50)
  assert.equal(Number(ledger?.total), 1)
  await check.close()
})

test('apply resumes after a simulated failure without granting twice', async () => {
  const url = databaseUrl('resume')
  const payvora = await openMigrated(url, 'saas')
  const plan = await payvora.catalog.upsertPlan(planInput)
  await payvora.store.db.run('UPDATE payvora_plans SET credits_per_period=? WHERE id=?', [40, plan.id])
  await payvora.store.db.run(
    'INSERT INTO payvora_accounts (account_id, plan_id, stripe_subscription_id, status, billing_interval, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ['acct_a', plan.id, 'sub_a', 'active', 'month', at, at],
  )
  await payvora.store.db.run(
    'INSERT INTO payvora_accounts (account_id, plan_id, stripe_subscription_id, status, billing_interval, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ['acct_b', plan.id, 'sub_b', 'active', 'month', at, at],
  )
  await payvora.close()
  const env = cliEnv(url, 'saas')
  await assert.rejects(
    () => featuresEnableCommand(env, ['credits'], { apply: true, grantNow: true, failAfter: 1 }),
    (error: PayvoraError) => error.code === 'ACTIVATION_INCOMPLETE',
  )
  const blocked = createPayvora({ storage: { databaseUrl: url }, features: 'saas', featureEnv: null, stripe })
  await assert.rejects(
    () => blocked.accounts.get('acct_a'),
    (error: PayvoraError) => error.code === 'ACTIVATION_INCOMPLETE' && /credits/.test(error.message) && /--apply/.test(error.message),
  )
  const doctor = await blocked.doctor()
  assert.equal(doctor.ok, false)
  assert.equal(doctor.checks.find((check) => check.id === 'feature_activation')?.code, 'ACTIVATION_INCOMPLETE')
  const partialA = await blocked.store.db.get<{ credits_balance: number }>('SELECT credits_balance FROM payvora_accounts WHERE account_id=?', ['acct_a'])
  const partialB = await blocked.store.db.get<{ credits_balance: number }>('SELECT credits_balance FROM payvora_accounts WHERE account_id=?', ['acct_b'])
  assert.equal(Number(partialA?.credits_balance), 40)
  assert.equal(Number(partialB?.credits_balance), 0)
  await blocked.close()
  await featuresEnableCommand(env, ['credits'], { apply: true })
  const done = createPayvora({ storage: { databaseUrl: url }, features: 'saas', featureEnv: null, stripe })
  await done.readyPromise()
  const balanceA = await done.store.db.get<{ credits_balance: number }>('SELECT credits_balance FROM payvora_accounts WHERE account_id=?', ['acct_a'])
  const balanceB = await done.store.db.get<{ credits_balance: number }>('SELECT credits_balance FROM payvora_accounts WHERE account_id=?', ['acct_b'])
  const ledger = await done.store.db.get<{ total: number }>('SELECT COUNT(*) AS total FROM payvora_credit_ledger')
  assert.equal(Number(balanceA?.credits_balance), 40)
  assert.equal(Number(balanceB?.credits_balance), 40)
  assert.equal(Number(ledger?.total), 2)
  await done.close()
})

test('catalog-versions publishes one default catalog and binds current subscribers', async () => {
  const url = databaseUrl('catalog')
  const payvora = await openMigrated(url, 'saas')
  const plan = await payvora.catalog.upsertPlan(planInput)
  await payvora.store.db.run(
    'INSERT INTO payvora_accounts (account_id, plan_id, stripe_subscription_id, status, billing_interval, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ['acct_live', plan.id, 'sub_live', 'active', 'month', at, at],
  )
  await payvora.close()
  const env = cliEnv(url, 'saas')
  await assert.rejects(
    () => featuresEnableCommand(env, ['catalog-versions'], { apply: true, failAfter: 1 }),
    (error: PayvoraError) => error.code === 'ACTIVATION_INCOMPLETE',
  )
  const resumed = await featuresEnableCommand(env, ['catalog-versions'], { apply: true })
  assert.equal(resumed.unchanged, false)
  const again = await featuresEnableCommand(env, ['catalog-versions'], { apply: true })
  assert.equal(again.unchanged, true)
  const check = await openMigrated(url, 'saas')
  const catalogs = await check.store.db.all<{ status: string }>('SELECT status FROM payvora_catalogs')
  const account = await check.store.db.get<{ catalog_id: string | null; catalog_entry_id: string | null }>('SELECT catalog_id, catalog_entry_id FROM payvora_accounts WHERE account_id=?', ['acct_live'])
  assert.equal(catalogs.length, 1)
  assert.equal(catalogs[0]?.status, 'published')
  assert.ok(account?.catalog_id)
  assert.ok(account?.catalog_entry_id)
  await check.close()
})

test('catalog-versions finishes when there are no current prices', async () => {
  const emptyUrl = databaseUrl('catalog-empty')
  const empty = await openMigrated(emptyUrl, 'saas')
  await empty.close()
  assert.equal((await featuresEnableCommand(cliEnv(emptyUrl, 'saas'), ['catalog-versions'], { apply: true })).unchanged, false)
  assert.equal((await featuresEnableCommand(cliEnv(emptyUrl, 'saas'), ['catalog-versions'], { apply: true })).unchanged, true)
  await assertCatalogActivationFinished(emptyUrl)

  const inactiveUrl = databaseUrl('catalog-inactive')
  const inactive = await openMigrated(inactiveUrl, 'saas')
  const plan = await inactive.catalog.upsertPlan(planInput)
  await inactive.store.db.run('UPDATE payvora_plan_prices SET active=0 WHERE plan_id=?', [plan.id])
  await inactive.close()
  await featuresEnableCommand(cliEnv(inactiveUrl, 'saas'), ['catalog-versions'], { apply: true })
  await assertCatalogActivationFinished(inactiveUrl)
})

async function assertCatalogActivationFinished(url: string): Promise<void> {
  const check = createPayvora({
    storage: { databaseUrl: url },
    features: ['catalog', 'subscriptions', 'account-purchases', 'discounts', 'catalog-versions'],
    featureEnv: null,
    stripe,
  })
  await check.readyPromise()
  const catalogs = await check.store.db.all('SELECT id FROM payvora_catalogs')
  const status = await check.store.db.get<{ activation_status: string }>('SELECT activation_status FROM payvora_features WHERE feature=?', ['catalog-versions'])
  assert.equal(catalogs.length, 0)
  assert.equal(status?.activation_status, 'complete')
  await check.accounts.get('missing')
  const doctor = await check.doctor()
  assert.equal(doctor.checks.find((item) => item.id === 'feature_activation')?.ok, true)
  await check.close()
}

test('metered-overage and auto-top-up sync only plans configured to use them', async () => {
  const meteredUrl = databaseUrl('meter')
  const metered = await openMigrated(meteredUrl, 'saas-credits')
  const meteredPlan = await metered.catalog.upsertPlan(planInput)
  const plain = await metered.catalog.upsertPlan({ ...planInput, slug: 'plain', name: 'Plain' })
  await metered.store.db.run('UPDATE payvora_plans SET overage_mode=? WHERE id=?', ['metered', meteredPlan.id])
  await metered.close()
  assert.equal((await runCli(['features', 'enable', 'metered-overage', '--apply'], cliEnv(meteredUrl, 'saas-credits'))).code, 0)
  const meteredCheck = await openMigrated(meteredUrl, 'saas-credits')
  const synced = await meteredCheck.store.getPlan(meteredPlan.id)
  const skipped = await meteredCheck.store.getPlan(plain.id)
  assert.ok(synced?.stripeMeterId)
  assert.equal(skipped?.stripeMeterId, null)
  const meterId = synced?.stripeMeterId
  await meteredCheck.close()
  assert.equal((await runCli(['features', 'enable', 'metered-overage', '--apply'], cliEnv(meteredUrl, 'saas-credits'))).body.unchanged, true)
  const meteredAgain = await openMigrated(meteredUrl, 'saas-credits')
  assert.equal((await meteredAgain.store.getPlan(meteredPlan.id))?.stripeMeterId, meterId)
  await meteredAgain.close()

  const topUpUrl = databaseUrl('topup')
  const topUp = await openMigrated(topUpUrl, 'saas-credits')
  const priced = await topUp.catalog.upsertPlan({ ...planInput, slug: 'priced', name: 'Priced' })
  const unused = await topUp.catalog.upsertPlan({ ...planInput, slug: 'unused', name: 'Unused' })
  await topUp.store.db.run('UPDATE payvora_plans SET top_up_pack_amount_cents=? WHERE id=?', [500, priced.id])
  await topUp.close()
  assert.equal((await runCli(['features', 'enable', 'auto-top-up', '--apply'], cliEnv(topUpUrl, 'saas-credits'))).code, 0)
  const topUpCheck = await openMigrated(topUpUrl, 'saas-credits')
  assert.ok((await topUpCheck.store.getPlan(priced.id))?.stripeTopUpPriceId)
  assert.equal((await topUpCheck.store.getPlan(unused.id))?.stripeTopUpPriceId, null)
  await topUpCheck.close()
})

test('disable --plan lists live state and does not change the database', async () => {
  const url = databaseUrl('disable')
  const payvora = await openMigrated(url, 'all')
  await payvora.store.db.run(
    'INSERT INTO payvora_credit_reservations (id, account_id, amount, status, idempotency_key, allocations_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ['res_1', 'acct', 1, 'held', 'key-res', '[]', at, at],
  )
  await payvora.store.db.run(
    'INSERT INTO payvora_accounts (account_id, credit_debt, seat_quantity, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    ['acct_debt', 4, 1, at, at],
  )
  await payvora.store.db.run(
    'INSERT INTO payvora_accounts (account_id, seat_quantity, created_at, updated_at) VALUES (?, ?, ?, ?)',
    ['acct_seats', 3, at, at],
  )
  await payvora.store.db.run(
    'INSERT INTO payvora_orders (id, quote_id, access_token_hash, payment_status, fulfillment_status, order_status, total_minor, currency, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ['ord_1', 'quo_1', 'hash', 'unpaid', 'pending', 'open', 100, 'usd', at, at],
  )
  await payvora.store.db.run(
    'INSERT INTO payvora_custom_contracts (id, account_id, name, credits_per_period, unit_amount_minor, currency, interval, collection_method, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ['con_1', 'acct', 'Deal', 0, 100, 'usd', 'month', 'charge_automatically', 'active', at, at],
  )
  await payvora.store.db.run(
    'INSERT INTO payvora_trials (id, account_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    ['trl_1', 'acct', 'active', at, at],
  )
  await payvora.store.db.run(
    'INSERT INTO payvora_voucher_batches (id, name, kind, credits_amount, grant_mode, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ['bat_1', 'Gift', 'shared', 5, 'once', at, at],
  )
  await payvora.store.db.run(
    'INSERT INTO payvora_voucher_redemptions (id, voucher_id, batch_id, account_id, credits_granted, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ['red_1', 'vou_1', 'bat_1', 'acct', 5, at],
  )
  await payvora.store.db.run(
    'INSERT INTO payvora_credit_drips (id, account_id, plan_id, credits_per_drip, total_drips, period_start, next_drip_at, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ['drp_1', 'acct', 'pln', 1, 12, at, at, 'active', at, at],
  )
  await payvora.store.db.run(
    'INSERT INTO payvora_account_addons (id, account_id, addon_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    ['aad_1', 'acct', 'add_1', 'active', at, at],
  )
  const tablesBefore = await payvora.store.db.get<{ total: number }>("SELECT COUNT(*) AS total FROM sqlite_master WHERE type='table' AND name LIKE 'payvora_%'")
  await payvora.close()
  const env = cliEnv(url, 'all')
  const blocking: FeatureId[] = ['credit-reservations', 'credit-debt', 'guest-orders', 'custom-contracts', 'trials', 'vouchers', 'credit-drips', 'addons', 'seats']
  for (const feature of blocking) {
    const report = await runCli(['features', 'disable', feature, '--plan'], env)
    assert.equal(report.code, 0, feature)
    assert.equal(report.body.feature, feature)
    assert.equal(report.body.blocked, true, feature)
    assert.equal(report.body.liveState, FEATURES[feature].liveState)
    assert.ok(Number(report.body.rows) > 0, feature)
    assert.equal(report.body.changesDatabase, false)
  }
  const quiet = await runCli(['features', 'disable', 'catalog', '--plan'], env)
  assert.equal(quiet.body.blocked, false)
  assert.equal(quiet.body.liveState, 'Nothing blocks disable.')
  assert.equal(quiet.body.rows, 0)
  const refused = await runCli(['features', 'disable', 'trials', '--apply'], env)
  assert.equal(refused.code, 1)
  assert.equal(refused.body.code, 'INVALID_INPUT')
  const after = await openMigrated(url, 'all')
  const tablesAfter = await after.store.db.get<{ total: number }>("SELECT COUNT(*) AS total FROM sqlite_master WHERE type='table' AND name LIKE 'payvora_%'")
  const held = await after.store.db.get<{ total: number }>("SELECT COUNT(*) AS total FROM payvora_credit_reservations WHERE status='held'")
  const debt = await after.store.db.get<{ total: number }>('SELECT COUNT(*) AS total FROM payvora_accounts WHERE credit_debt > 0')
  const seats = await after.store.db.get<{ total: number }>('SELECT COUNT(*) AS total FROM payvora_accounts WHERE seat_quantity > 1')
  assert.equal(Number(tablesAfter?.total), Number(tablesBefore?.total))
  assert.equal(Number(held?.total), 1)
  assert.equal(Number(debt?.total), 1)
  assert.equal(Number(seats?.total), 1)
  await after.close()
})
