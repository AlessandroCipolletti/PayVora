import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PayvoraError } from '../dist/errors.js'
import { createPayvora, type Payvora } from '../dist/server/index.js'
import { FakeStripe } from '../dist/stripe/fake.js'
import { RealStripe } from '../dist/stripe/real.js'
import { randomBytes } from 'node:crypto'
import { suiteTaxRateBps } from './address.js'
import { scenarios } from './catalog.js'
import { createActions } from './act.js'
import { cleanupCreated, runJanitor } from './cleanup.js'
import { CLOCK_EPOCH, simulatedClock, stripeClock, type Clock } from './clock.js'
import { deliverEvents, startCliListener, type CliListener } from './events.js'
import { cards } from './cards.js'
import { runProbes, type ProbeResult } from './probes.js'
import { createRunId, markdownSummary, writeReport } from './report.js'
import { createStripeSession, paceStripeFetch, redact, stripeCall, wrapStripeFetch, type StripeSession } from './safety.js'
import { STRIPE_API_VERSION } from '../dist/stripe/version.js'
import { startServer, type LocalServer } from './server.js'
import type { ReportEntry, Scenario, ScenarioAssert, ScenarioBackend, ScenarioContext, SuiteFlags } from './types.js'

const API_TIMEOUT_MS = 5 * 60 * 1000
const UI_TIMEOUT_MS = 8 * 60 * 1000
const API_DEADLINE_MS = 150 * 60 * 1000
const CLI_DEADLINE_MS = 40 * 60 * 1000
const UI_DEADLINE_MS = 70 * 60 * 1000
const API_STRIPE_WORKERS = 8
const CHECKOUT_UI_WORKERS = 2
const CLI_STRIPE_WORKERS = 4
const FAKE_WORKERS = 8

export async function runSuite(flags: SuiteFlags, secretKey: string): Promise<number> {
  const runId = createRunId()
  const chosen = scenarios.filter((scenario) => selected(scenario, flags))
  const unknown = flags.scenarios.filter((id) => !scenarios.some((scenario) => scenario.id === id))
  if (unknown.length > 0) {
    throw new Error(`Unknown scenario ${unknown.join(', ')}`)
  }
  if (chosen.length === 0) {
    throw new Error('No scenarios match the filters')
  }
  const wantsStripe = chosen.some((scenario) => backendsFor(scenario, flags).includes('stripe'))
  const seenEvents = new Set<string>()
  let probes: ProbeResult[] = []
  const jobs: Array<{ scenario: Scenario; backend: ScenarioBackend; index: number }> = []
  for (const scenario of chosen) {
    for (const backend of backendsFor(scenario, flags)) {
      jobs.push({ scenario, backend, index: jobs.length })
    }
  }
  const entries: Array<ReportEntry | undefined> = new Array(jobs.length)
  const started = Date.now()
  const paced = paceStripeFetch(fetch)
  if (wantsStripe) {
    const session = createStripeSession()
    const fetchImpl = wrapStripeFetch(paced, secretKey, session)
    await runJanitor(fetchImpl, secretKey)
    probes = await runProbes(fetchImpl, secretKey)
  }
  const stripeJobs = jobs.filter((job) => job.backend === 'stripe')
  const fakeJobs = jobs.filter((job) => job.backend === 'fake')
  const runJob = async (job: { scenario: Scenario; backend: ScenarioBackend; index: number }) => {
    if (Date.now() - started > deadlineMs(flags)) {
      entries[job.index] = entry(job.scenario, job.backend, 'failed', 'The suite deadline elapsed', 0, [])
    } else {
      entries[job.index] = await runOne(job.scenario, job.backend, flags, secretKey, runId, paced, probes, seenEvents)
    }
    const report = entries[job.index]
    if (report) {
      const seconds = Math.round(report.durationMs / 1000)
      const reason = report.reason ? ` — ${report.reason.slice(0, 180)}` : ''
      console.error(`${report.id} ${report.backend} ${report.status} (${seconds}s)${reason}`)
    }
  }
  await Promise.all([
    pooled(stripeJobs, Math.min(stripeWorkers(flags), Math.max(stripeJobs.length, 1)), runJob),
    pooled(fakeJobs, Math.min(FAKE_WORKERS, Math.max(fakeJobs.length, 1)), runJob),
  ])
  const summary = markdownSummary(entries.filter((item): item is ReportEntry => item !== undefined))
  console.log(summary)
  const finished = entries.filter((item): item is ReportEntry => item !== undefined)
  if (flags.report) {
    writeReport(flags.report, runId, finished)
  }
  return finished.some((item) => item.status === 'failed') ? 1 : 0
}

async function runOne(scenario: Scenario, backend: ScenarioBackend, flags: SuiteFlags, secretKey: string, runId: string, fetchImpl: typeof fetch, probes: ProbeResult[], seenEvents: Set<string>): Promise<ReportEntry> {
  if (scenario.skipReason) {
    return entry(scenario, backend, 'skipped', scenario.skipReason, 0, [])
  }
  const missing = backend === 'stripe' ? scenario.requires.filter((name) => probes.find((probe) => probe.name === name)?.ok === false) : []
  if (missing.length > 0) {
    const reason = missing.map((name) => probes.find((probe) => probe.name === name)?.reason ?? name).join('; ')
    return entry(scenario, backend, 'skipped', reason, 0, [])
  }
  const attempts = scenario.tier === 'checkout-ui' ? 2 : 1
  let report: ReportEntry | undefined
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    report = await runAttempt(scenario, backend, flags, secretKey, runId, fetchImpl, seenEvents)
    if (report.status !== 'failed') {
      return report
    }
  }
  return report ?? entry(scenario, backend, 'failed', 'Scenario failed', 0, [])
}

async function runAttempt(scenario: Scenario, backend: ScenarioBackend, flags: SuiteFlags, secretKey: string, runId: string, fetchImpl: typeof fetch, seenEvents: Set<string>): Promise<ReportEntry> {
  const started = Date.now()
  const session = createStripeSession()
  const directory = mkdtempSync(join(tmpdir(), 'payvora-stripe-'))
  const databaseUrl = `sqlite:${join(directory, 'payvora.sqlite')}`
  let payvora: Payvora | undefined
  let clock: Clock | undefined
  let wrapped: typeof fetch | undefined
  let server: LocalServer | undefined
  let listener: CliListener | undefined
  let report: ReportEntry | undefined
  try {
    server = await startServer()
    if (flags.events === 'cli' && backend === 'stripe') {
      listener = await startCliListener(server.baseUrl, secretKey)
    }
    const webhookSecret = listener?.secret ?? `whsec_${randomBytes(16).toString('hex')}`
    wrapped = wrapStripeFetch(fetchImpl, secretKey, session)
    clock = backend === 'stripe' ? await stripeClock(wrapped, secretKey, `${runId}-${scenario.id}`) : simulatedClock(runId)
    const activeClock = clock
    const fake = backend === 'fake' ? new FakeStripe({ testMode: { customerTestClock: activeClock.id }, now: () => activeClock.now() }) : undefined
    if (fake && scenario.tax?.mode === 'stripe_tax') {
      fake.taxRateBps = suiteTaxRateBps
    }
    const stripe = fake ?? new RealStripe({
      secretKey,
      fetchImpl: wrapped,
      requestMetadataTag: () => ({ payvora_test_run: runId }),
      testMode: { customerTestClock: clock.id },
    })
    const channels = scenario.features.includes('agent-payments') ? ['checkout', 'spt', 'mpp'] as const : ['checkout'] as const
    payvora = createPayvora({
      storage: { databaseUrl },
      features: scenario.features.filter((feature) => feature !== 'core'),
      featureEnv: null,
      autoMigrate: true,
      now: () => clock!.now(),
      verifiedChannels: [...channels],
      stripe: {
        mode: backend === 'fake' ? 'fake' : 'test',
        secretKey: backend === 'fake' ? 'sk_test_fake' : secretKey,
        webhookSecret,
        businessProfileId: 'profile_test',
        channels: [...channels],
        fetchImpl: wrapped,
        requestMetadataTag: () => ({ payvora_test_run: runId }),
        ...(scenario.tax ? { tax: scenario.tax } : {}),
      },
      ...(scenario.creditClawback ? { creditClawback: scenario.creditClawback } : {}),
      ...(scenario.allowNegativeCreditBalance ? { allowNegativeCreditBalance: true } : {}),
      ...(scenario.trialCardPolicy ? { beforeStartTrial: trialCardPolicy() } : {}),
    }, { stripe })
    await payvora.migrate()
    server.setHandler({
      payvora,
      authenticate: async (request) => {
        const accountId = request.headers.get('x-payvora-account') ?? undefined
        const role = request.headers.get('x-payvora-role') ?? ''
        if (!accountId) {
          return null
        }
        return { accountId, isOwner: role === 'owner' || role === 'admin', isAdmin: role === 'admin' }
      },
    })
    const since = Math.floor(CLOCK_EPOCH.getTime() / 1000)
    const ctx = createContext({ payvora, scenarioBackend: backend, fake, clock, server, secretKey, wrapped, webhookSecret, runId, since, session, seenEvents, flags, databaseUrl })
    await withTimeout(scenario.run(ctx), scenario.tier === 'checkout-ui' ? UI_TIMEOUT_MS : API_TIMEOUT_MS, scenario.id)
    await ctx.events.deliverPendingEvents()
    const versionError = server.takeVersionError()
    if (versionError) {
      throw new Error(versionError)
    }
    report = entry(scenario, backend, 'passed', null, Date.now() - started, [])
  } catch (error) {
    const message = redact(error instanceof Error ? error.message : 'Scenario failed', secretKey)
    report = entry(scenario, backend, 'failed', message, Date.now() - started, session.failures.map((failure) => failure.requestId))
  } finally {
    if (!flags.keep && backend === 'stripe' && wrapped) {
      try {
        await cleanupCreated(wrapped, secretKey, runId, session.created)
      } catch (error) {
        if (report?.status === 'passed') {
          const message = redact(error instanceof Error ? error.message : 'Stripe cleanup failed', secretKey)
          report = entry(scenario, backend, 'failed', message, Date.now() - started, session.failures.map((failure) => failure.requestId))
        }
      }
    }
    if (!flags.keep) {
      await clock?.close().catch(() => undefined)
    }
    await listener?.stop().catch(() => undefined)
    await server?.close().catch(() => undefined)
    await payvora?.close().catch(() => undefined)
    rmSync(directory, { recursive: true, force: true })
  }
  return report ?? entry(scenario, backend, 'failed', 'Scenario failed', Date.now() - started, [])
}

function createContext(input: {
  payvora: Payvora
  scenarioBackend: ScenarioBackend
  fake?: FakeStripe
  clock: Clock
  server: LocalServer
  secretKey: string
  wrapped: typeof fetch
  webhookSecret: string
  runId: string
  since: number
  session: StripeSession
  seenEvents: Set<string>
  flags: SuiteFlags
  databaseUrl: string
}): ScenarioContext {
  const assertApi: ScenarioAssert = {
    equal: (actual, expected) => assert.equal(actual, expected),
    ok: (value) => assert.ok(value),
    match: (value, pattern) => assert.match(value, pattern),
  }
  const deliverPendingEvents = () => deliverEvents({
    backend: input.scenarioBackend,
    events: input.flags.events,
    fake: input.fake,
    fetchImpl: input.wrapped,
    secretKey: input.secretKey,
    baseUrl: input.server.baseUrl,
    webhookSecret: input.webhookSecret,
    runId: input.runId,
    since: input.since,
    created: input.session.created,
    now: input.clock.now(),
    seen: input.seenEvents,
  })
  const drainOutbox = async () => {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const batch = await input.payvora.outbox.processBatch()
      if (batch.claimed === 0) {
        return
      }
    }
  }
  const runWorkerOnce = async () => {
    const features = new Set(input.payvora.config.features)
    if (features.has('guest-orders')) {
      await input.payvora.fulfillment.runOnce()
    }
    await drainOutbox()
    if (features.has('vouchers')) {
      await input.payvora.vouchers.expireDue()
    }
    if (features.has('credit-reservations')) {
      await input.payvora.credits.expireDueReservations()
    }
    if (features.has('credit-drips')) {
      await input.payvora.credits.processDueDrips()
    }
    if (features.has('credits')) {
      await input.payvora.credits.expireDueLots()
    }
    if (features.has('custom-contracts')) {
      await input.payvora.accounts.expireDueManualPlans()
    }
    if (features.has('trials')) {
      await input.payvora.trials.processDue()
    }
    if (input.payvora.config.retention.autoPruneInWorker) {
      await input.payvora.maintenance.prune()
    }
  }
  const runReconcile = (options?: { dryRun?: boolean; enableTaxOnExistingSubscriptions?: boolean }) => input.payvora.reconcile({
    dryRun: options?.dryRun ?? false,
    enableTaxOnExistingSubscriptions: options?.enableTaxOnExistingSubscriptions,
  })
  const executionId = randomBytes(3).toString('hex')
  const advanceClock = async (to: Date) => {
    const delta = to.getTime() - input.clock.now().getTime()
    if (delta < 0) {
      throw new Error('A test clock only moves forward')
    }
    if (delta > input.clock.maxAdvanceMs()) {
      throw new Error('A test clock advances at most two intervals of the shortest subscription, or two years when there is none')
    }
    await input.clock.advance(to)
    await deliverPendingEvents()
    await drainOutbox()
    await runWorkerOnce()
    await runReconcile()
  }
  const act = createActions({
    payvora: input.payvora,
    fake: input.fake,
    fetchImpl: input.wrapped,
    secretKey: input.secretKey,
    baseUrl: input.server.baseUrl,
    webhookSecret: input.webhookSecret,
    now: () => input.clock.now(),
    takeVersionError: () => input.server.takeVersionError(),
    versions: () => input.session.versions,
    checkoutBodies: () => input.session.checkoutBodies,
    deliverPendingEvents,
    advanceClock,
    moveClock: (to) => input.clock.advance(to),
    runId: input.runId,
  })
  return {
    payvora: input.payvora,
    http: { baseUrl: input.server.baseUrl },
    stripeBackend: {
      kind: input.scenarioBackend,
      customer: (id) => readCustomer(input.scenarioBackend, input.fake, input.wrapped, input.secretKey, id),
    },
    clock: {
      id: input.clock.id,
      now: () => input.clock.now(),
      advance: (to) => input.clock.advance(to),
      noteShortestInterval: (interval, count) => input.clock.noteShortestInterval(interval, count),
    },
    events: {
      waitForEvent: (type, predicate, timeoutMs) => waitForEvent(input.payvora, type, predicate, timeoutMs),
      deliverPendingEvents,
      drainOutbox,
      runWorkerOnce,
      runReconcile,
    },
    cards,
    assert: assertApi,
    act,
    runId: input.runId,
    databaseUrl: input.databaseUrl,
    advanceClock,
    ids: {
      account: (name) => scoped(input.runId, name),
      slug: (name) => scoped(input.runId, name),
      lookupKey: (name) => scoped(input.runId, name),
      meterEvent: (name) => scoped(input.runId, name),
      idempotency: (name) => `${input.runId}:${executionId}:${name}`,
    },
  }
}

async function readCustomer(backend: ScenarioBackend, fake: FakeStripe | undefined, fetchImpl: typeof fetch, secretKey: string, id: string) {
  if (backend === 'fake') {
    const customer = fake?.customers.get(id)
    if (!customer) {
      throw new Error('The fake customer is missing')
    }
    return { id: customer.id, email: customer.email ?? null, name: customer.name ?? null, metadata: { account_id: customer.accountId } }
  }
  const result = await stripeCall(fetchImpl, secretKey, STRIPE_API_VERSION, 'GET', `/v1/customers/${id}`)
  if (!result.ok) {
    throw new Error(typeof result.json?.error?.message === 'string' ? result.json.error.message : `Stripe customer read failed (${result.status})`)
  }
  const metadata = result.json?.metadata && typeof result.json.metadata === 'object' ? result.json.metadata as Record<string, string> : {}
  return { id: String(result.json.id), email: result.json.email ?? null, name: result.json.name ?? null, metadata }
}

function waitForEvent(payvora: Payvora, type: string, predicate: (event: { type: string; accountId?: string | null; data?: Record<string, unknown> }) => boolean, timeoutMs: number): Promise<{ type: string; accountId?: string | null; data?: Record<string, unknown> }> {
  const promise = new Promise<{ type: string; accountId?: string | null; data?: Record<string, unknown> }>((resolve, reject) => {
    const timer = setTimeout(() => {
      payvora.events.off(type as '*', handler)
      reject(new Error(`timed out waiting for ${type}`))
    }, timeoutMs)
    const handler = async (event: { type: string; accountId?: string | null; data?: Record<string, unknown> }) => {
      if (!predicate(event)) {
        return
      }
      clearTimeout(timer)
      payvora.events.off(type as '*', handler)
      resolve(event)
    }
    payvora.events.on(type as '*', handler)
  })
  void promise.catch(() => undefined)
  return promise
}

function withTimeout(work: Promise<void>, timeoutMs: number, id: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${id} timed out after ${timeoutMs}ms`)), timeoutMs)
    work.then(() => {
      clearTimeout(timer)
      resolve()
    }, (error) => {
      clearTimeout(timer)
      reject(error)
    })
  })
}

function stripeWorkers(flags: SuiteFlags): number {
  if (flags.concurrency) {
    return flags.concurrency
  }
  if (flags.events === 'cli') {
    return CLI_STRIPE_WORKERS
  }
  if (flags.tier === 'checkout-ui') {
    return CHECKOUT_UI_WORKERS
  }
  return API_STRIPE_WORKERS
}

async function pooled<T>(items: T[], limit: number, run: (item: T) => Promise<void>): Promise<void> {
  if (items.length === 0 || limit < 1) {
    return
  }
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = next
      next += 1
      if (index >= items.length) {
        return
      }
      await run(items[index]!)
    }
  })
  await Promise.all(workers)
}

function selected(scenario: Scenario, flags: SuiteFlags): boolean {
  if (flags.scenarios.length > 0 && !flags.scenarios.includes(scenario.id)) {
    return false
  }
  if (flags.features.length > 0 && !flags.features.some((feature) => scenario.features.includes(feature))) {
    return false
  }
  if (flags.tier === 'api') {
    return scenario.tier === 'api'
  }
  if (flags.tier === 'checkout-ui') {
    return scenario.tier === 'checkout-ui'
  }
  return true
}

function backendsFor(scenario: Scenario, flags: SuiteFlags): ScenarioBackend[] {
  const wanted: ScenarioBackend[] = flags.backend === 'both' ? ['fake', 'stripe'] : [flags.backend]
  return wanted.filter((backend) => scenario.backends.includes(backend))
}

function deadlineMs(flags: SuiteFlags): number {
  if (flags.tier === 'checkout-ui') {
    return UI_DEADLINE_MS
  }
  if (flags.events === 'cli') {
    return CLI_DEADLINE_MS
  }
  return API_DEADLINE_MS
}

function scoped(runId: string, name: string): string {
  return `${runId}_${name}`.replace(/[^A-Za-z0-9_]/g, '_').slice(0, 80)
}

function entry(scenario: Scenario, backend: ScenarioBackend, status: ReportEntry['status'], reason: string | null, durationMs: number, requestIds: string[]): ReportEntry {
  return {
    id: scenario.id,
    description: scenario.description,
    backend,
    status,
    reason,
    durationMs,
    features: scenario.features,
    capabilities: scenario.capabilities,
    realStripeMethods: scenario.realStripeMethods,
    revalidates: scenario.revalidates,
    requestIds,
  }
}

function trialCardPolicy() {
  const seen = new Set<string>()
  return async (input: { cardFunding: string | null; cardFingerprint: string | null }) => {
    if (input.cardFunding === 'prepaid') {
      throw new PayvoraError('TRIAL_NOT_ALLOWED')
    }
    if (input.cardFingerprint && seen.has(input.cardFingerprint)) {
      throw new PayvoraError('TRIAL_NOT_ALLOWED')
    }
    if (input.cardFingerprint) {
      seen.add(input.cardFingerprint)
    }
  }
}
