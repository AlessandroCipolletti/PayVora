import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { featuresListCommand, featuresListText, initCommand, inspectCommand } from '../dist/cli/commands.js'
import { main as cliMain } from '../dist/cli/main.js'
import { validateConfigEnv } from '../dist/config.js'
import { PayvoraError } from '../dist/errors.js'
import { CORE_FEATURE, FEATURE_IDS, FEATURE_PRESETS, FEATURES } from '../dist/features/registry.js'
import { createPayvora } from '../dist/server/index.js'
import { repoRoot } from './repo-root.js'

const ACCEPTED_ENV_KEYS = [
  'PAYVORA_FEATURES',
  'PAYVORA_POSTGRES_URL',
  'PAYVORA_STRIPE_TEST_KEY',
  ...new Set([
    ...CORE_FEATURE.env,
    ...Object.values(FEATURES).flatMap((feature) => feature.env),
  ]),
]

function assertEnvCatalog(text: string): void {
  for (const key of ACCEPTED_ENV_KEYS) {
    assert.match(text, new RegExp(`(?:^|\\n)#? ?${key}=`), key)
  }
}

test('features list is the registry in human and JSON form', async () => {
  const report = featuresListCommand()
  assert.deepEqual(report.features.map((feature) => feature.id), [...FEATURE_IDS])
  const credits = report.features.find((feature) => feature.id === 'credits')
  assert.equal(credits?.summary, FEATURES.credits.summary)
  assert.deepEqual(credits?.requires, { all: [...FEATURES.credits.requires.all], any: [...FEATURES.credits.requires.any] })
  assert.deepEqual(credits?.tables, [...FEATURES.credits.tables])
  assert.deepEqual(credits?.routes, [...FEATURES.credits.routes])
  assert.deepEqual(credits?.webhookEvents, [...FEATURES.credits.webhookEvents])
  assert.deepEqual(credits?.config, [...FEATURES.credits.config])
  assert.deepEqual(credits?.env, [...FEATURES.credits.env])
  assert.deepEqual(report.presets.find((preset) => preset.id === 'saas')?.features, [...FEATURE_PRESETS.saas])
  assert.deepEqual(report.presets.find((preset) => preset.id === 'paid-api')?.features, [...FEATURE_PRESETS['paid-api']])
  const text = featuresListText()
  assert.match(text, /^catalog — /)
  assert.match(text, /\nPresets\n/)
  assert.match(text, /saas — catalog, subscriptions, discounts, account-purchases/)
  const logs: string[] = []
  const original = console.log
  console.log = (line?: unknown) => {
    logs.push(String(line))
  }
  try {
    assert.equal(await cliMain(['node', 'payvora', 'features', 'list']), 0)
    assert.match(logs.at(-1) ?? '', /Presets/)
    assert.equal((logs.at(-1) ?? '').trim().startsWith('{'), false)
    logs.length = 0
    assert.equal(await cliMain(['node', 'payvora', 'features', 'list', '--json']), 0)
    const body = JSON.parse(logs.at(-1) ?? '{}') as { features: Array<{ id: string }>; presets: Array<{ id: string; features: string[] }> }
    assert.equal(body.features.length, FEATURE_IDS.length)
    assert.equal(body.presets.length, Object.keys(FEATURE_PRESETS).length)
    assert.deepEqual(body.presets.find((preset) => preset.id === 'credits-only')?.features, ['credits'])
  } finally {
    console.log = original
  }
})

test('init writes the chosen set and rejects an unknown id or preset', async () => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'payvora-init-'))
  writeFileSync(path.join(cwd, 'package.json'), JSON.stringify({ dependencies: { payvora: '0.1.0' } }))
  await assert.rejects(
    () => initCommand({ cwd, dryRun: true }),
    (error: PayvoraError) => error.code === 'FEATURES_NOT_CONFIGURED' && /--preset/.test(error.message) && /--features/.test(error.message),
  )
  const dry = await initCommand({ cwd, dryRun: true, preset: 'saas' })
  assert.equal(dry.features, 'saas')
  assert.equal(existsSync(path.join(cwd, '.env.payvora.example')), false)
  await assert.rejects(
    () => initCommand({ cwd, features: 'credts' }),
    (error: PayvoraError) => error.code === 'UNKNOWN_FEATURE' && /Did you mean "credits"/.test(error.message),
  )
  await assert.rejects(
    () => initCommand({ cwd, preset: 'saass' }),
    (error: PayvoraError) => error.code === 'UNKNOWN_FEATURE' && /Valid presets:/.test(error.message),
  )
  await assert.rejects(
    () => initCommand({ cwd, features: 'trials' }),
    (error: PayvoraError) => error.code === 'FEATURE_DEPENDENCY_MISSING' && /"trials" requires "subscriptions"/.test(error.message),
  )
  const env = { PAYVORA_DATABASE_URL: `sqlite:${cwd}/payvora.sqlite`, PAYVORA_FEATURES: 'paid-api', PAYVORA_STRIPE_MODE: 'fake' }
  await initCommand({ cwd, apply: true, preset: 'paid-api', force: true, env })
  const writtenExample = readFileSync(path.join(cwd, '.env.payvora.example'), 'utf8')
  assert.match(writtenExample, /PAYVORA_FEATURES=paid-api/)
  assertEnvCatalog(writtenExample)
  assert.match(readFileSync(path.join(cwd, 'payvora.host.example.ts'), 'utf8'), /features: 'paid-api'/)
  await initCommand({ cwd, apply: true, features: 'credits', force: true, env: { ...env, PAYVORA_FEATURES: 'credits' } })
  assert.match(readFileSync(path.join(cwd, '.env.payvora.example'), 'utf8'), /PAYVORA_FEATURES=credits/)
  assert.match(readFileSync(path.join(cwd, 'payvora.host.example.ts'), 'utf8'), /features: 'credits'/)
})

test('the repository env example lists every accepted variable and is a valid config', () => {
  const example = readFileSync(path.join(repoRoot(path.dirname(fileURLToPath(import.meta.url))), '.env.example'), 'utf8')
  assertEnvCatalog(example)
  const env: NodeJS.ProcessEnv = {}
  for (const line of example.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    env[trimmed.slice(0, eq)] = trimmed.slice(eq + 1)
  }
  const result = validateConfigEnv(env)
  assert.deepEqual(result.issues, [])
})

test('inspect suggests one preset from host files and does not change them', async () => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'payvora-inspect-'))
  writeFileSync(path.join(cwd, 'package.json'), JSON.stringify({ dependencies: { payvora: '0.1.0' } }))
  const before = readdirSync(cwd).sort()
  const empty = await inspectCommand(cwd)
  assert.equal(empty.preset, 'all')
  assert.equal(empty.signal, 'no feature-specific host files')
  assert.match(empty.warning ?? '', /not a set to install/)
  assert.equal(empty.next.includes('payvora migrate'), false)
  assert.deepEqual(readdirSync(cwd).sort(), before)
  writeFileSync(path.join(cwd, '.env'), 'PAYVORA_FEATURES=saas\nPAYVORA_STRIPE_SECRET_KEY=sk_test_hidden\n')
  const fromEnv = await inspectCommand(cwd)
  assert.equal(fromEnv.preset, 'saas')
  assert.equal(fromEnv.signal, 'PAYVORA_FEATURES=saas in .env')
  assert.equal(fromEnv.warning, null)
  assert.equal(JSON.stringify(fromEnv).includes('sk_test_hidden'), false)
  writeFileSync(path.join(cwd, 'billing.ts'), 'await payvora.subscriptions.change({})\nawait payvora.credits.tryDebit({})\n')
  writeFileSync(path.join(cwd, '.env'), 'PAYVORA_DATABASE_URL=sqlite:./payvora.sqlite\n')
  const fromCode = await inspectCommand(cwd)
  assert.equal(fromCode.preset, 'saas-credits')
  assert.equal(fromCode.signal, 'host files use subscriptions and credits')
  const orders = mkdtempSync(path.join(tmpdir(), 'payvora-orders-'))
  writeFileSync(path.join(orders, 'package.json'), JSON.stringify({ dependencies: { payvora: '0.1.0' } }))
  writeFileSync(path.join(orders, 'orders.ts'), 'await payvora.quotes.create({})\n')
  const paid = await inspectCommand(orders)
  assert.equal(paid.preset, 'paid-api')
  assert.equal(paid.signal, 'host files use guest orders')
  writeFileSync(path.join(cwd, 'orders.ts'), 'await payvora.orders.create({})\n')
  const chosen = mkdtempSync(path.join(tmpdir(), 'payvora-chosen-'))
  writeFileSync(path.join(chosen, 'package.json'), JSON.stringify({ dependencies: { payvora: '0.1.0' } }))
  writeFileSync(path.join(chosen, 'app.ts'), "createPayvora({ features: 'credits-only' })\nawait payvora.subscriptions.change({})\n")
  const explicit = await inspectCommand(chosen)
  assert.equal(explicit.preset, 'credits-only')
  assert.equal(explicit.signal, "features: 'credits-only' in host code")
  const mixed = await inspectCommand(cwd)
  assert.equal(mixed.preset, 'all')
  assert.equal(mixed.signal, 'host files use guest orders and subscriptions')
  assert.equal(mixed.warning, null)
  assert.equal(mixed.next.includes('payvora init --preset all'), true)
})

function endpointResponse(events: string[], url = 'https://example.com/internal/webhooks/stripe'): Response {
  return new Response(JSON.stringify({
    object: 'list',
    data: [{
      id: 'we_1',
      object: 'webhook_endpoint',
      status: 'enabled',
      url,
      enabled_events: events,
    }],
  }), { status: 200, headers: { 'content-type': 'application/json' } })
}

test('doctor lists webhook events and compares a real endpoint without calling Stripe in fake mode', async () => {
  let called = false
  const fake = createPayvora({
    storage: { databaseUrl: 'sqlite::memory:' },
    features: 'all',
    featureEnv: null,
    autoMigrate: true,
    stripe: {
      mode: 'fake',
      channels: ['checkout'],
      fetchImpl: async () => {
        called = true
        throw new Error('network')
      },
    },
  })
  const fakeReport = await fake.doctor()
  const events = fakeReport.checks.find((check) => check.id === 'webhook_events')
  assert.equal(events?.level, 'pass')
  assert.match(events?.detail ?? '', /checkout\.session\.completed/)
  assert.match(events?.detail ?? '', /invoice\.paid/)
  assert.equal(called, false)
  assert.equal(fakeReport.checks.find((check) => check.id === 'feature_dependencies')?.ok, true)
  assert.equal(fakeReport.checks.find((check) => check.id === 'disabled_feature_options')?.detail, 'none')
  assert.equal(fakeReport.ok, true)
  await fake.close()

  const saas = createPayvora({
    storage: { databaseUrl: 'sqlite::memory:' },
    features: 'saas',
    featureEnv: null,
    autoMigrate: true,
    creditClawback: 'unspent_full',
    stripe: { mode: 'fake', channels: ['checkout'] },
  })
  const options = await saas.doctor()
  const disabled = options.checks.find((check) => check.id === 'disabled_feature_options')
  assert.equal(disabled?.ok, false)
  assert.equal(disabled?.code, 'INVALID_CONFIG')
  assert.match(disabled?.detail ?? '', /creditClawback requires "credits"/)
  assert.equal(options.ok, false)
  await saas.close()

  const debt = createPayvora({
    storage: { databaseUrl: 'sqlite::memory:' },
    features: 'saas',
    featureEnv: null,
    autoMigrate: true,
    blockDebitWhenInDebt: false,
    stripe: { mode: 'fake', channels: ['checkout'] },
  })
  const debtReport = await debt.doctor()
  assert.match(debtReport.checks.find((check) => check.id === 'disabled_feature_options')?.detail ?? '', /blockDebitWhenInDebt requires "credit-debt"/)
  assert.equal(debtReport.ok, false)
  await debt.close()

  const url = `sqlite:${mkdtempSync(path.join(tmpdir(), 'payvora-hooks-'))}/payvora.sqlite`
  const calls: string[] = []
  const mismatch = createPayvora({
    storage: { databaseUrl: url },
    features: 'saas',
    featureEnv: null,
    autoMigrate: true,
    stripe: {
      mode: 'test',
      secretKey: 'sk_test_example',
      webhookSecret: 'whsec_example',
      channels: ['checkout'],
      fetchImpl: async (input) => {
        calls.push(String(input))
        return endpointResponse(['checkout.session.completed', 'payment_intent.succeeded'])
      },
    },
  })
  const warned = await mismatch.doctor()
  assert.ok(calls.some((call) => call.includes('/v1/webhook_endpoints')))
  const hook = warned.checks.find((check) => check.id === 'webhook_events')
  assert.equal(hook?.ok, true)
  assert.equal(hook?.level, 'warn')
  const missing = (hook?.detail ?? '').split('; need ')[0] ?? ''
  assert.match(missing, /^missing /)
  assert.match(missing, /invoice\.paid/)
  assert.equal(missing.includes('payment_intent.*'), false)
  assert.equal(warned.ok, true)
  await mismatch.close()

  const covered = createPayvora({
    storage: { databaseUrl: url },
    features: 'saas',
    featureEnv: null,
    stripe: {
      mode: 'test',
      secretKey: 'sk_test_example',
      webhookSecret: 'whsec_example',
      channels: ['checkout'],
      fetchImpl: async () => endpointResponse(['*']),
    },
  })
  assert.equal((await covered.doctor()).checks.find((check) => check.id === 'webhook_events')?.level, 'pass')
  await covered.close()

  const unrelated = createPayvora({
    storage: { databaseUrl: url },
    features: 'saas',
    featureEnv: null,
    stripe: {
      mode: 'test',
      secretKey: 'sk_test_example',
      webhookSecret: 'whsec_example',
      channels: ['checkout'],
      fetchImpl: async () => endpointResponse(['*'], 'https://example.com/other'),
    },
  })
  const elsewhere = (await unrelated.doctor()).checks.find((check) => check.id === 'webhook_events')
  assert.equal(elsewhere?.ok, true)
  assert.equal(elsewhere?.level, 'warn')
  assert.match(elsewhere?.detail ?? '', /\/internal\/webhooks\/stripe/)
  await unrelated.close()

  const broken = createPayvora({
    storage: { databaseUrl: url },
    features: 'saas',
    featureEnv: null,
    stripe: {
      mode: 'test',
      secretKey: 'sk_test_example',
      webhookSecret: 'whsec_example',
      channels: ['checkout'],
      fetchImpl: async () => new Response(JSON.stringify({ object: 'list', data: [{ foo: 1 }] }), { status: 200, headers: { 'content-type': 'application/json' } }),
    },
  })
  const failed = await broken.doctor()
  const parsed = failed.checks.find((check) => check.id === 'webhook_events')
  assert.equal(parsed?.ok, false)
  assert.equal(parsed?.level, 'fail')
  assert.match(parsed?.detail ?? '', /could not be parsed/)
  assert.equal(failed.ok, false)
  await broken.close()
})
