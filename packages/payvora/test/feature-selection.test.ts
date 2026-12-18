import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { initCommand } from '../dist/cli/commands.js'
import { main as cliMain } from '../dist/cli/main.js'
import { PayvoraError } from '../dist/errors.js'
import type { PayvoraConfigInput } from '../dist/config.js'
import { createPayvora, seedStarterCatalog } from '../dist/server/index.js'
import type { Payvora } from '../dist/server/index.js'

const stripe = { mode: 'fake' as const, channels: ['checkout' as const] }

function throwsCode(input: PayvoraConfigInput, code: PayvoraError['code'], pattern: RegExp): void {
  const open = createPayvora as (value: PayvoraConfigInput) => unknown
  assert.throws(() => open(input), (error: PayvoraError) => error.code === code && pattern.test(error.message))
}

test('feature selection fails closed on configuration', async () => {
  throwsCode(
    { storage: { databaseUrl: 'sqlite::memory:' }, featureEnv: null, stripe },
    'FEATURES_NOT_CONFIGURED',
    /PAYVORA_FEATURES/,
  )
  assert.throws(
    () => createPayvora({ storage: { databaseUrl: 'sqlite::memory:' }, featureEnv: null, stripe }),
    (error: PayvoraError) => /createPayvora\(\{ features \}\)/.test(error.message) && /saas-credits/.test(error.message),
  )
  throwsCode(
    { storage: { databaseUrl: 'sqlite::memory:' }, features: 'saas-credits', featureEnv: 'saas', stripe },
    'FEATURES_MISMATCH',
    /code has credits; PAYVORA_FEATURES has none/,
  )
  const same = createPayvora({ storage: { databaseUrl: 'sqlite::memory:' }, features: 'credits-only', featureEnv: 'credits', stripe })
  assert.deepEqual(same.config.features, ['credits'])
  await same.close()
  throwsCode(
    { storage: { databaseUrl: 'sqlite::memory:' }, features: ['trials'], featureEnv: null, stripe },
    'FEATURE_DEPENDENCY_MISSING',
    /^"trials" requires "subscriptions"\. Set PAYVORA_FEATURES=…,subscriptions,trials or add 'subscriptions' to features\.$/,
  )
  throwsCode(
    { storage: { databaseUrl: 'sqlite::memory:' }, features: ['catalog', 'agent-payments'], featureEnv: null, stripe },
    'FEATURE_DEPENDENCY_MISSING',
    /^"agent-payments" requires "guest-orders" or "account-purchases"\. Set PAYVORA_FEATURES=…,guest-orders,agent-payments or add 'guest-orders' to features\.$/,
  )
  throwsCode(
    { storage: { databaseUrl: 'sqlite::memory:' }, features: 'credit', featureEnv: null, stripe },
    'UNKNOWN_FEATURE',
    /Did you mean "credits"\?/,
  )
  throwsCode(
    { storage: { databaseUrl: 'sqlite::memory:' }, features: 'saas', featureEnv: null, stripe: { mode: 'fake', channels: ['spt', 'mpp'] } },
    'INVALID_CONFIG',
    /"spt" and "mpp" requires "agent-payments"/,
  )
  throwsCode(
    { storage: { databaseUrl: 'sqlite::memory:' }, features: 'credits', featureEnv: null, allowNegativeCreditBalance: true, stripe },
    'INVALID_CONFIG',
    /allowNegativeCreditBalance requires "credit-debt"/,
  )
})

test('a configured feature must be migrated, and dormant active data fails startup', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'payvora-features-'))
  const databaseUrl = `sqlite:${dir}/payvora.sqlite`
  const fresh = createPayvora({ storage: { databaseUrl }, features: 'credits', featureEnv: null, stripe })
  await assert.rejects(() => fresh.accounts.get('missing'), (error: PayvoraError) => error.code === 'MIGRATION_REQUIRED' && /credits/.test(error.message) && /payvora migrate/.test(error.message))
  await fresh.close()

  const migrated = createPayvora({ storage: { databaseUrl: 'sqlite::memory:' }, features: 'credits', featureEnv: null, autoMigrate: true, stripe })
  assert.equal(await migrated.accounts.get('missing'), null)
  await migrated.close()

  const full = createPayvora({ storage: { databaseUrl }, features: 'all', featureEnv: null, stripe })
  await full.migrate()
  await full.close()
  const quiet = createPayvora({ storage: { databaseUrl }, features: 'credits', featureEnv: null, stripe })
  assert.equal(await quiet.accounts.get('missing'), null)
  const warned = await quiet.doctor()
  const dormant = warned.checks.find((check) => check.id === 'dormant_features')
  assert.equal(dormant?.level, 'warn')
  assert.equal(dormant?.ok, true)
  assert.equal(warned.ok, true)
  await quiet.close()

  const activeDb = createPayvora({ storage: { databaseUrl }, features: 'all', featureEnv: null, stripe })
  await activeDb.readyPromise()
  await activeDb.store.db.run(
    'INSERT INTO payvora_accounts (account_id, credit_debt, created_at, updated_at) VALUES (?, ?, ?, ?)',
    ['acct_debt', 5, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'],
  )
  await activeDb.close()
  const blocked = createPayvora({ storage: { databaseUrl }, features: 'credits', featureEnv: null, stripe })
  await assert.rejects(
    () => blocked.accounts.get('acct_debt'),
    (error: PayvoraError) => error.code === 'FEATURE_HAS_ACTIVE_STATE' && /credit-debt/.test(error.message) && /PAYVORA_FEATURES/.test(error.message),
  )
  await blocked.close()
})

test('options owned by a disabled feature are rejected', async () => {
  const payvora = createPayvora({ storage: { databaseUrl: 'sqlite::memory:' }, features: 'saas', featureEnv: null, autoMigrate: true, stripe })
  const plan = {
    slug: 'basic',
    name: 'Basic',
    creditsPerPeriod: 10,
    fullMonthlyListAmountCents: 100,
    discountedMonthlyAmountCents: 100,
    annualDisplayMonthlyAmountCents: 80,
  }
  await assert.rejects(() => payvora.catalog.upsertPlan({ ...plan, overageMode: 'metered' }), (error: PayvoraError) => error.code === 'INVALID_CONFIG' && /metered-overage/.test(error.message))
  await assert.rejects(() => payvora.catalog.upsertPlan({ ...plan, billingThresholdMinor: 100 }), (error: PayvoraError) => error.code === 'INVALID_CONFIG' && /metered-overage/.test(error.message))
  await assert.rejects(() => payvora.catalog.upsertPlan({ ...plan, topUpPackCredits: 10 }), (error: PayvoraError) => error.code === 'INVALID_CONFIG' && /auto-top-up/.test(error.message))
  const closed = payvora as Payvora
  await assert.rejects(async () => closed.catalog.upsertPlanOveragePrice({ planId: 'plan', currency: 'usd', interval: 'month', unitAmountMinor: 1 }), (error: PayvoraError) => error.code === 'FEATURE_NOT_ENABLED' && /metered-overage/.test(error.message))
  await assert.rejects(async () => closed.catalog.upsertPlanTopUp({ planId: 'plan', currency: 'usd', amountCents: 100 }), (error: PayvoraError) => error.code === 'FEATURE_NOT_ENABLED' && /auto-top-up/.test(error.message))
  await assert.rejects(() => payvora.accounts.updateSettings({ accountId: 'acct', autoPurchaseExtraCredits: true }), (error: PayvoraError) => error.code === 'INVALID_CONFIG' && /auto-top-up/.test(error.message))
  await assert.rejects(() => payvora.accounts.updateSettings({ accountId: 'acct', overageEnabled: true }), (error: PayvoraError) => error.code === 'INVALID_CONFIG' && /metered-overage/.test(error.message))
  await assert.rejects(() => payvora.catalog.upsertPlan({ ...plan, overageMode: 'none' }), (error: PayvoraError) => error.code === 'FEATURE_NOT_ENABLED' && /credits/.test(error.message))
  const created = await payvora.catalog.upsertPlan({ ...plan, creditsPerPeriod: 0, overageMode: 'none' })
  assert.equal(created.slug, 'basic')
  await payvora.close()
})

test('the features flag replaces the env var', async () => {
  const previousDatabase = process.env.PAYVORA_DATABASE_URL
  const previousFeatures = process.env.PAYVORA_FEATURES
  const logs: string[] = []
  const original = console.log
  console.log = (line?: unknown) => {
    logs.push(String(line))
  }
  process.env.PAYVORA_DATABASE_URL = 'sqlite::memory:'
  process.env.PAYVORA_FEATURES = 'subscriptions'
  try {
    assert.equal(await cliMain(['node', 'payvora', 'migrate', 'status', '--features', 'credits', '--json']), 0)
    const report = JSON.parse(logs.at(-1) ?? '{}') as { pending: string[] }
    assert.deepEqual(report.pending, ['core', 'credits'])
  } finally {
    console.log = original
    if (previousDatabase === undefined) {
      delete process.env.PAYVORA_DATABASE_URL
    } else {
      process.env.PAYVORA_DATABASE_URL = previousDatabase
    }
    if (previousFeatures === undefined) {
      delete process.env.PAYVORA_FEATURES
    } else {
      process.env.PAYVORA_FEATURES = previousFeatures
    }
  }
})

test('starter catalog skips steps whose features are off', async () => {
  const saas = createPayvora({ storage: { databaseUrl: 'sqlite::memory:' }, features: 'saas', featureEnv: null, autoMigrate: true, stripe })
  const saasSeed = await seedStarterCatalog(saas)
  assert.equal(saasSeed.packageId, null)
  assert.equal(saasSeed.serviceId, null)
  assert.equal((await saas.catalog.getPlan(saasSeed.planId))?.creditsPerPeriod, 0)
  await saas.close()

  const paid = createPayvora({ storage: { databaseUrl: 'sqlite::memory:' }, features: 'paid-api', featureEnv: null, autoMigrate: true, stripe })
  const paidSeed = await seedStarterCatalog(paid)
  assert.equal(paidSeed.packageId, null)
  assert.equal(paidSeed.serviceId, 'starter-document')
  assert.equal((await paid.services.list()).some((service) => service.id === 'starter-document'), true)
  await paid.close()

  const dir = mkdtempSync(path.join(tmpdir(), 'payvora-init-'))
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ dependencies: { payvora: '1.0.0' } }))
  writeFileSync(path.join(dir, 'pnpm-lock.yaml'), '')
  await initCommand({ cwd: dir, apply: true, preset: 'credits-only' })
  const example = readFileSync(path.join(dir, 'payvora.host.example.ts'), 'utf8')
  assert.equal(example.includes('seedStarterCatalog'), false)
  assert.match(example, /features: 'credits-only'/)
})
