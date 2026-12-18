import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { ERRORS } from '../dist/errors.js'
import { FEATURES, type FeatureId } from '../dist/features/registry.js'
import { HTTP_ROUTES, REQUIRED_SCHEMA_VERSION } from '../dist/server/index.js'
import { repoRoot } from './repo-root.js'

const root = repoRoot(fileURLToPath(new URL('.', import.meta.url)))

const featureFiles: Record<string, string> = {
  sqliteMetadata: 'schema-ddl.test.ts',
  mysqlMetadata: 'dialects.test.ts',
  planCatalog: 'payvora.test.ts',
  oneTimePrices: 'payvora.test.ts',
  creditPackages: 'payvora.test.ts',
  stripeSyncFake: 'payvora.test.ts',
  stripeTestModeSuite: 'stripe-suite-matrix.ts',
  stripeHttpClient: 'stripe-version.test.ts',
  subscriptionCheckout: 'payvora.test.ts',
  creditDebit: 'payvora.test.ts',
  autoTopUp: 'payvora.test.ts',
  creditRefund: 'payvora.test.ts',
  webhookReplay: 'payvora.test.ts',
  discountCodes: 'payvora.test.ts',
  billingPortal: 'payvora.test.ts',
  subscriptionUpgrade: 'payvora.test.ts',
  scheduledDowngrade: 'payvora.test.ts',
  stripeSubscriptionSchedules: 'payvora.test.ts',
  discountAdminHttp: 'payvora.test.ts',
  adminAuditApi: 'payvora.test.ts',
  guestQuoteOrder: 'payvora.test.ts',
  checkoutFulfillment: 'payvora.test.ts',
  asyncFulfillment: 'payvora.test.ts',
  staleCheckoutRetry: 'payvora.test.ts',
  sptPayment: 'payvora.test.ts',
  mppChallenge: 'payvora.test.ts',
  channelConflictRecovery: 'payvora.test.ts',
  doctor: 'payvora.test.ts',
  migrate: 'payvora.test.ts',
  migrateStatus: 'payvora.test.ts',
  defineService: 'payvora.test.ts',
  cliEntrypoint: 'payvora.test.ts',
  postgresPlaceholderSql: 'schema-ddl.test.ts',
  mysqlSchemaSql: 'schema-ddl.test.ts',
  reconcileDryRun: 'payvora.test.ts',
  reconcileApply: 'payvora.test.ts',
  mcpReadTools: 'payvora.test.ts',
  buyerClient: 'payvora.test.ts',
  buyerCli: 'payvora.test.ts',
  mcpStdio: 'payvora.test.ts',
  inspect: 'payvora.test.ts',
  initApply: 'payvora.test.ts',
  configValidate: 'payvora.test.ts',
  testScenario: 'payvora.test.ts',
  recipesCi: 'payvora.test.ts',
  openapiRoutes: 'payvora.test.ts',
  paymentIntentWebhook: 'payvora.test.ts',
  processingRecovery: 'payvora.test.ts',
  sptVerifyMocked: 'payvora.test.ts',
  creditRowLock: 'payvora.test.ts',
  jobLease: 'payvora.test.ts',
  disputeWebhook: 'payvora.test.ts',
  paymentLogJoinKeys: 'payvora.test.ts',
  guestOneTimeCatalog: 'payvora.test.ts',
  accountPackSpt: 'payvora.test.ts',
  accountSubscriptionSpt: 'payvora.test.ts',
  guestCancel: 'payvora.test.ts',
  orderReceipt: 'payvora.test.ts',
  multiCurrencyCatalog: 'payvora.test.ts',
  catalogSyncAll: 'payvora.test.ts',
  catalogAdminHttp: 'payvora.test.ts',
  starterCatalogSeed: 'payvora.test.ts',
  amountCappedRefund: 'payvora.test.ts',
  adminRefund: 'payvora.test.ts',
  workerRun: 'payvora.test.ts',
  adoptionExports: 'payvora.test.ts',
  hostRecipes: 'payvora.test.ts',
  webhookSignatureRotation: 'hardening.test.ts',
  webhookRetry: 'hardening.test.ts',
  lockAdapter: 'hardening.test.ts',
  accountCustomerSync: 'hardening.test.ts',
  concurrentSqlTransactions: 'sqlite-transactions.test.ts',
  domainEvents: 'events.test.ts',
  transactionalOutbox: 'events.test.ts',
  outboxRetry: 'events.test.ts',
  outboxDeadLetter: 'events.test.ts',
  directSubscriptionCancel: 'lifecycle.test.ts',
  subscriptionPause: 'lifecycle.test.ts',
  subscriptionProration: 'lifecycle.test.ts',
  inlineThreeDSecure: 'lifecycle.test.ts',
  billingPortalConfiguration: 'lifecycle.test.ts',
  saveOffer: 'lifecycle.test.ts',
  pastDueDunning: 'lifecycle.test.ts',
  creditLots: 'credits.test.ts',
  creditRollover: 'credits.test.ts',
  spendingLimits: 'credits.test.ts',
  creditLedger: 'credits.test.ts',
  offSessionCreditPacks: 'credits.test.ts',
  universalRefunds: 'finance.test.ts',
  disputeCorrelation: 'finance.test.ts',
  invoiceListing: 'finance.test.ts',
  reportingFx: 'finance.test.ts',
  automaticTax: 'finance.test.ts',
  customerTaxIds: 'finance.test.ts',
  discountPolicies: 'finance.test.ts',
  meteredOverage: 'overage.test.ts',
  billingMeters: 'overage.test.ts',
  overagePrices: 'overage.test.ts',
  privatePlans: 'contracts.test.ts',
  customContracts: 'contracts.test.ts',
  manualPlans: 'contracts.test.ts',
  adminAccountOps: 'contracts.test.ts',
  nativeTrials: 'trials.test.ts',
  setupIntentTrials: 'trials.test.ts',
  versionedCatalogs: 'catalogs.test.ts',
  creditVouchers: 'vouchers.test.ts',
  creditReservations: 'reservations.test.ts',
  creditDebtTracking: 'debt.test.ts',
  annualMonthlyDrips: 'drips.test.ts',
  seatSubscriptions: 'seats-addons.test.ts',
  recurringAddons: 'seats-addons.test.ts',
  retentionPruning: 'maintenance.test.ts',
}

function read(path: string): string {
  return readFileSync(join(root, path), 'utf8')
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      walk(path, out)
    } else {
      out.push(path)
    }
  }
  return out
}

function requirementVersions(text: string): number[] {
  const found: number[] = []
  const pattern = /(?:required version is|current required version is|schema version|currently)\s+(\d+)|\bVersion\s+(\d+)\b/gi
  for (const match of text.matchAll(pattern)) {
    found.push(Number(match[1] ?? match[2]))
  }
  return found
}

function publicMethodNames(): string[] {
  const names = new Set<string>()
  const modules = join(root, 'packages/payvora/src/server/modules')
  for (const file of readdirSync(modules)) {
    if (!file.endsWith('.ts')) {
      continue
    }
    const text = readFileSync(join(modules, file), 'utf8')
    for (const match of text.matchAll(/^ {4}([A-Za-z][A-Za-z0-9]*): (?:async )?\(/gm)) {
      names.add(match[1])
    }
  }
  const payvora = read('packages/payvora/src/server/payvora.ts')
  for (const match of payvora.matchAll(/^ {2}(?!private )(?:async )?(?:static async )?([A-Za-z][A-Za-z0-9]*)(?:<[^>\n]+>)?\(/gm)) {
    if (match[1] !== 'constructor') {
      names.add(match[1])
    }
  }
  const entries = [
    'packages/payvora/src/server/index.ts',
    'packages/payvora/src/http/index.ts',
    'packages/payvora/src/buyer/index.ts',
    'packages/payvora/src/mcp/index.ts',
    'packages/payvora/src/testing/index.ts',
    'packages/payvora/src/manifest/index.ts',
    'packages/payvora/src/stripe/index.ts',
  ]
  for (const file of entries) {
    const text = read(file)
    for (const match of text.matchAll(/export \{([^}]+)\}/g)) {
      for (const part of match[1].split(',')) {
        const name = part.trim().split(/\s+as\s+/).pop()?.trim()
        if (name) {
          names.add(name)
        }
      }
    }
    for (const match of text.matchAll(/export (?:async )?(?:function|class|const) ([A-Za-z][A-Za-z0-9]*)/g)) {
      names.add(match[1])
    }
  }
  const buyer = read('packages/payvora/src/buyer/client.ts')
  for (const match of buyer.matchAll(/^ {4}([A-Za-z][A-Za-z0-9]*):/gm)) {
    names.add(match[1])
  }
  return [...names]
}

function linksFrom(file: string): string[] {
  const text = readFileSync(file, 'utf8')
  const base = dirname(file)
  const found: string[] = []
  for (const match of text.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) {
    const raw = match[1].split('#')[0]
    if (!raw || raw.startsWith('http:') || raw.startsWith('https:') || raw.startsWith('mailto:')) {
      continue
    }
    found.push(resolve(base, raw))
  }
  for (const match of text.matchAll(/(?:^|[\s`(])((?:docs|skills)\/[A-Za-z0-9_./-]+\.md)/gm)) {
    found.push(resolve(root, match[1]))
  }
  return found
}

function reachableFrom(start: string): { seen: Set<string>; missing: string[] } {
  const seen = new Set<string>()
  const missing: string[] = []
  const queue = [resolve(root, start)]
  while (queue.length > 0) {
    const current = queue.pop()
    if (!current || seen.has(current)) {
      continue
    }
    seen.add(current)
    if (!existsSync(current) || !statSync(current).isFile()) {
      continue
    }
    for (const target of linksFrom(current)) {
      if (!existsSync(target)) {
        missing.push(`${relative(root, current)} -> ${relative(root, target)}`)
        continue
      }
      if (statSync(target).isFile() && (target.endsWith('.md') || target.endsWith('.txt'))) {
        queue.push(target)
      }
    }
  }
  return { seen, missing }
}

test('current schema requirements match REQUIRED_SCHEMA_VERSION', () => {
  const files = [
    'README.md',
    'docs/compatibility.md',
    'AGENTS.md',
    'docs/agents/doctor.md',
    'docs/guides/storage-and-migrations.md',
  ]
  for (const file of files) {
    const versions = requirementVersions(read(file))
    for (const version of versions) {
      assert.equal(version, REQUIRED_SCHEMA_VERSION, `${file} names schema version ${version}`)
    }
  }
  assert.match(read('docs/agents/doctor.md'), /reports each feature baseline/)
})

test('published copies of capabilities, integration, and schemas match', () => {
  assert.equal(read('docs/agents/capabilities.json'), read('packages/payvora/capabilities.json'))
  assert.equal(read('payvora.integration.json'), read('packages/payvora/payvora.integration.json'))
  const schemaDir = join(root, 'schemas')
  const packageDir = join(root, 'packages/payvora/schemas')
  const names = readdirSync(schemaDir).filter((name) => name.endsWith('.json')).sort()
  assert.deepEqual(readdirSync(packageDir).filter((name) => name.endsWith('.json')).sort(), names)
  for (const name of names) {
    assert.equal(readFileSync(join(schemaDir, name), 'utf8'), readFileSync(join(packageDir, name), 'utf8'), name)
  }
})

test('every tested capability names a test file that contains its id', () => {
  const features = JSON.parse(read('packages/payvora/capabilities.json')).features as Record<string, string>
  for (const [id, status] of Object.entries(features)) {
    if (status !== 'tested') {
      continue
    }
    const file = featureFiles[id]
    assert.equal(typeof file, 'string', `${id} has no feature-to-test-file entry`)
    const path = join(root, 'packages/payvora/test', file)
    assert.equal(existsSync(path), true, `${file} is missing for ${id}`)
    const text = readFileSync(path, 'utf8')
    assert.match(text, new RegExp(`\\b${id}\\b`), `${file} does not contain ${id}`)
  }
})

test('reference pages name every public method, route, command, event, and error', () => {
  const sdk = read('docs/reference/sdk-api.md')
  const rest = read('docs/reference/rest-api.md')
  const cli = read('docs/reference/cli.md')
  const events = read('docs/reference/events.md')
  const errors = read('docs/reference/errors.md')
  const missingMethods = publicMethodNames().filter((name) => !sdk.includes(name))
  assert.deepEqual(missingMethods, [])
  const missingRoutes = HTTP_ROUTES.map((route) => route.path).filter((path) => !rest.includes(path))
  assert.deepEqual(missingRoutes, [])
  const commands = JSON.parse(read('packages/payvora/capabilities.json')).cli as string[]
  const missingCommands = commands.filter((command) => !cli.includes(command))
  assert.deepEqual(missingCommands, [])
  const eventTypes = [...read('packages/payvora/src/types/index.ts').matchAll(/EventEnvelope<'([^']+)'/g)].map((match) => match[1])
  const missingEvents = eventTypes.filter((type) => !events.includes(type))
  assert.deepEqual(missingEvents, [])
  const missingErrors = Object.keys(ERRORS).filter((code) => !errors.includes(code))
  assert.deepEqual(missingErrors, [])
})

test('docs are linked from both agent indexes and markdown targets exist', () => {
  const docs = walk(join(root, 'docs')).filter((file) => file.endsWith('.md'))
  for (const start of ['llms.txt', 'llms-full.txt']) {
    const { seen, missing } = reachableFrom(start)
    assert.deepEqual(missing, [])
    const unreached = docs.filter((file) => !seen.has(file)).map((file) => relative(root, file))
    assert.deepEqual(unreached, [], `${start} does not reach every docs file`)
  }
  const pages = [
    ...['README.md', 'AGENTS.md', 'CONTRIBUTING.md', 'CHANGELOG.md', 'SECURITY.md', 'llms.txt', 'llms-full.txt'].map((file) => join(root, file)),
    ...['docs', 'skills', 'adr'].flatMap((dir) => walk(join(root, dir)).filter((file) => file.endsWith('.md') || file.endsWith('.txt'))),
  ]
  const missing: string[] = []
  for (const file of pages) {
    const text = readFileSync(file, 'utf8')
    for (const match of text.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) {
      const raw = match[1].split('#')[0]
      if (!raw || raw.startsWith('http:') || raw.startsWith('https:') || raw.startsWith('mailto:')) {
        continue
      }
      const target = resolve(dirname(file), raw)
      if (!existsSync(target)) {
        missing.push(`${relative(root, file)} -> ${raw}`)
      }
    }
  }
  assert.deepEqual(missing, [])
})

test('production evidence matches the manifest and the code', () => {
  const rendered = spawnSync(process.execPath, ['--experimental-strip-types', join(root, 'scripts/readme-regions.ts'), '--check'], {
    cwd: root,
    encoding: 'utf8',
  })
  assert.equal(rendered.status, 0, rendered.stderr || rendered.stdout)

  const caps = JSON.parse(read('docs/agents/capabilities.json')) as {
    descriptions: { stripeTestModeSuite: string }
    features: Record<string, string>
    productionUsage: Array<{
      project: string
      relationship: string
      since: string
      stripeMode: string
      features: string[]
      channels: string[]
      taxMode: string
      verification: { method: string; lastVerified: string | null }
    }>
    productionVerified: Record<string, { since: string; projects: string[] }>
    maintenance: { status: string; maintainers: number; pinnedStripeApiVersion: string; supportedNode: string }
    notes: string
  }
  assert.equal(caps.features.stripeTestModeSuite, 'tested')
  assert.equal(
    caps.descriptions.stripeTestModeSuite,
    'The Stripe test-mode suite exercises FakeStripe and Stripe test mode. Live mode and live MPP eligibility are not claimed. Read `stripeTestMode` with `tested` and `productionUsage`.',
  )
  assert.match(caps.notes, /Live mode and live MPP eligibility are not claimed/)
  assert.match(caps.notes, /stripeTestMode/)
  assert.match(caps.notes, /productionUsage/)
  assert.equal(verificationAgrees('2026-12-20', null), true)
  assert.equal(verificationAgrees('2020-01-01', '2024-06-01'), true)
  assert.equal(verificationAgrees('2026-12-20', '2026-12-20'), true)
  assert.equal(verificationAgrees('2026-12-21', '2026-12-20'), false)
  assert.equal(isIsoDate('2024-02-29'), true)
  assert.equal(isIsoDate('2026-02-29'), false)
  assert.equal(isIsoDate('2026-13-01'), false)
  assert.equal(['pre-1.0', 'active', 'maintenance'].includes(caps.maintenance.status), true)

  const registryIds = registryFeatureIds()
  const schema = JSON.parse(read('schemas/capabilities.schema.json')) as {
    properties: { productionUsage: { items: { properties: { features: { items: { enum: string[] } } } } } }
  }
  assert.deepEqual(schema.properties.productionUsage.items.properties.features.items.enum, registryIds)

  const knownChannels = new Set(['checkout', 'spt', 'mpp'])
  const derived: Record<string, { since: string; projects: string[] }> = {}
  for (const entry of caps.productionUsage) {
    assert.equal(isIsoDate(entry.since), true, entry.since)
    assert.equal(entry.stripeMode, 'live', entry.project)
    assert.equal(entry.verification.method, 'endpoint', entry.project)
    assert.equal(['maintainer', 'third_party'].includes(entry.relationship), true, entry.project)
    assert.equal(['off', 'stripe_tax'].includes(entry.taxMode), true, entry.project)
    assert.equal(verificationAgrees(entry.since, entry.verification.lastVerified), true, `${entry.project} since is after lastVerified`)
    assert.deepEqual(entry.features, closedFeatures(entry.features), entry.project)
    const seen = new Set<string>()
    let previous = -1
    for (const feature of entry.features) {
      const index = registryIds.indexOf(feature)
      assert.equal(index >= 0, true, feature)
      assert.equal(seen.has(feature), false, feature)
      assert.equal(index > previous, true, feature)
      seen.add(feature)
      previous = index
      const any = FEATURES[feature as FeatureId].requires.any
      if (any.length > 0) {
        assert.equal(any.some((required) => entry.features.includes(required)), true, feature)
      }
      const projectId = usageProjectId(entry.project)
      const current = derived[feature]
      if (!current) {
        derived[feature] = { since: entry.since, projects: [projectId] }
        continue
      }
      if (entry.since < current.since) {
        current.since = entry.since
      }
      if (!current.projects.includes(projectId)) {
        current.projects.push(projectId)
      }
    }
    for (const channel of entry.channels) {
      assert.equal(knownChannels.has(channel), true, channel)
    }
  }
  const ordered: Record<string, { since: string; projects: string[] }> = {}
  for (const id of registryIds) {
    const value = derived[id]
    if (value) {
      ordered[id] = value
    }
  }
  assert.deepEqual(caps.productionVerified, ordered)

  const pin = read('packages/payvora/src/stripe/version.ts').match(/export const STRIPE_API_VERSION = '([^']+)'/)
  assert.ok(pin?.[1])
  assert.equal(caps.maintenance.pinnedStripeApiVersion, pin[1])
  const packageEngines = JSON.parse(read('packages/payvora/package.json')) as { engines: { node: string } }
  const rootEngines = JSON.parse(read('package.json')) as { engines: { node: string } }
  assert.equal(caps.maintenance.supportedNode, packageEngines.engines.node)
  assert.equal(rootEngines.engines.node, packageEngines.engines.node)

  const checklist = read('docs/agents/production-checklist.md')
  for (const entry of caps.productionUsage) {
    for (const feature of entry.features) {
      assert.match(checklist, new RegExp(`\\b${feature}\\b`), feature)
    }
  }
  const verified = caps.productionUsage.some((entry) => entry.verification.lastVerified !== null)
  for (const file of ['README.md', 'packages/payvora/README.md']) {
    const text = read(file)
    const production = markedRegion(text, 'production-usage')
    const maintenance = markedRegion(text, 'maintenance')
    assert.match(production, /extracted from Boostrad/)
    assert.match(production, /FakeStripe coverage/)
    assert.match(production, /Running Payvora in production\?/)
    assert.match(production, /Add your project/)
    if (!verified) {
      assert.equal(production.toLowerCase().includes('verified automatically'), false, file)
    }
    assert.match(maintenance, new RegExp(caps.maintenance.status.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    assert.match(maintenance, caps.maintenance.maintainers === 1 ? /one maintainer/ : /maintainers/)
    assert.match(maintenance, /best effort/)
    assert.match(maintenance, /in production/)
    assert.match(maintenance, /Updates after 1\.0/)
  }

  const missingAdr: string[] = []
  for (const file of markdownFiles(root)) {
    const text = readFileSync(file, 'utf8')
    for (const match of text.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) {
      const raw = match[1]?.split('#')[0]
      if (!raw || !raw.includes('0002')) {
        continue
      }
      const target = adr0002Target(file, raw)
      if (!existsSync(target)) {
        missingAdr.push(`${relative(root, file)} -> ${raw}`)
      }
    }
  }
  assert.deepEqual(missingAdr, [])
})

function verificationAgrees(since: string, lastVerified: string | null): boolean {
  if (!isIsoDate(since)) {
    return false
  }
  if (lastVerified === null) {
    return true
  }
  if (!isIsoDate(lastVerified)) {
    return false
  }
  return since <= lastVerified
}

function closedFeatures(ids: string[]): string[] {
  const selected = new Set(ids)
  let grew = true
  while (grew) {
    grew = false
    for (const id of selected) {
      const definition = Object.hasOwn(FEATURES, id) ? FEATURES[id as FeatureId] : undefined
      if (!definition) {
        continue
      }
      for (const required of definition.requires.all) {
        if (!selected.has(required)) {
          selected.add(required)
          grew = true
        }
      }
    }
  }
  return registryFeatureIds().filter((id) => selected.has(id))
}

function markedRegion(text: string, name: string): string {
  const start = text.indexOf(`<!-- ${name}:start -->`)
  const end = text.indexOf(`<!-- ${name}:end -->`)
  assert.equal(start >= 0 && end > start, true, name)
  return text.slice(start, end)
}

function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false
  }
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

function usageProjectId(project: string): string {
  return project.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

function registryFeatureIds(): string[] {
  const ids: string[] = []
  for (const match of read('packages/payvora/src/features/registry.ts').matchAll(/id: '([^']+)'/g)) {
    const id = match[1]
    if (id && id !== 'core') {
      ids.push(id)
    }
  }
  return ids
}

function markdownFiles(dir: string, out: string[] = []): string[] {
  const skip = new Set(['node_modules', 'dist', 'test-dist', 'scripts-dist', 'examples-dist', '.git'])
  for (const name of readdirSync(dir)) {
    if (skip.has(name)) {
      continue
    }
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      markdownFiles(path, out)
      continue
    }
    if (name.endsWith('.md') || name.endsWith('.txt')) {
      out.push(path)
    }
  }
  return out
}

function adr0002Target(file: string, raw: string): string {
  if (raw.startsWith('http://') || raw.startsWith('https://')) {
    const index = raw.indexOf('adr/0002')
    if (index === -1) {
      return join(root, 'missing-adr-0002')
    }
    return join(root, raw.slice(index).split('?')[0])
  }
  return resolve(dirname(file), raw)
}
