import { configFromEnv } from '../config.js'
import { PayvoraError } from '../errors.js'
import { releaseSubscriptionCredits } from '../server/modules/credits.js'
import type { ModuleHost } from '../server/modules/host.js'
import { Payvora } from '../server/payvora.js'
import type { SqlDriver } from '../storage/driver.js'
import { featureClosure } from '../storage/baselines.js'
import type { CatalogSql } from '../storage/sql-rows.js'
import { mapCatalog, type CatalogRow, type PlanRow } from '../storage/store.js'
import { activeDataCount } from './active-state.js'
import { resolveConfiguredFeatures } from './configured.js'
import { FEATURE_IDS, FEATURES, type ActivationPolicy, type FeatureId } from './registry.js'

const ACTIVATION_CATALOG = 'catalog-versions'

export interface ActivationStepReport {
  feature: FeatureId
  policy: ActivationPolicy
  summary: string
  rows: number
}

export interface EnableReport {
  ok: true
  action: 'enable'
  apply: boolean
  unchanged: boolean
  grantNow: boolean
  features: FeatureId[]
  tables: string[]
  routes: string[]
  webhookEvents: string[]
  config: string[]
  activation: ActivationStepReport[]
  payvoraFeatures: string
}

export interface DisableReport {
  ok: true
  action: 'disable'
  feature: FeatureId
  liveState: string
  blocked: boolean
  rows: number
  changesDatabase: false
}

export async function enableFeatures(env: NodeJS.ProcessEnv, tokens: readonly string[], options: { apply?: boolean; grantNow?: boolean; failAfter?: number } = {}): Promise<EnableReport> {
  const requested = requestedIds(tokens)
  const current = resolveConfiguredFeatures({ env: env.PAYVORA_FEATURES?.trim() ? env.PAYVORA_FEATURES : null })
  const closure = featureClosure(requested)
  assertAnyRequirements(current, requested, closure)
  const combined = FEATURE_IDS.filter((id) => current.includes(id) || closure.includes(id))
  const payvora = openHost(env, combined)
  try {
    await payvora.readyPromise()
    const recorded = await activationStatus(payvora.store.db)
    const reportIds = combined.filter((id) => !current.includes(id) || recorded.get(id) !== 'complete')
    const work = reportIds.filter((id) => recorded.get(id) !== 'complete')
    const apply = options.apply === true
    const unchanged = apply && work.length === 0
    const counts = await activationCounts(payvora, reportIds)
    const present = await existingTables(payvora.store.db)
    const report = enableReport({
      apply,
      unchanged,
      grantNow: options.grantNow === true,
      requested,
      current,
      reportIds,
      combined,
      present,
      counts,
    })
    if (!apply || unchanged) {
      return report
    }
    payvora.store.allowIncompleteActivation = true
    await payvora.store.migrateSelection(combined)
    const grantNow = creditsGrantNow(options.grantNow === true, recorded.get('credits'))
    for (const id of work) {
      if (FEATURES[id].activation.policy === 'none') {
        continue
      }
      const status = id === 'credits' && grantNow ? 'grant-now' : 'pending'
      await setActivationStatus(payvora.store.db, id, status)
    }
    const processed = { count: 0 }
    for (const id of work) {
      if (FEATURES[id].activation.policy === 'none') {
        continue
      }
      await runActivation(payvora, id, grantNow, processed, options.failAfter)
      await setActivationStatus(payvora.store.db, id, 'complete')
    }
    return report
  } finally {
    await payvora.close()
  }
}

export async function disableFeature(env: NodeJS.ProcessEnv, token: string, options: { apply?: boolean } = {}): Promise<DisableReport> {
  const feature = oneFeature(token)
  if (options.apply) {
    throw new PayvoraError(
      'INVALID_INPUT',
      { field: 'apply' },
      'features disable does not change the database. Remove the id from PAYVORA_FEATURES after the plan reports nothing blocking disable.',
    )
  }
  const payvora = new Payvora({ ...configFromEnv(env), autoMigrate: false })
  try {
    await payvora.readyPromise()
    const definition = FEATURES[feature]
    const blocks = definition.liveState !== 'Nothing blocks disable.'
    const rows = blocks ? await activeDataCount(payvora.store.db, feature, payvora.config.now().toISOString()) : 0
    return {
      ok: true,
      action: 'disable',
      feature,
      liveState: definition.liveState,
      blocked: blocks && rows > 0,
      rows,
      changesDatabase: false,
    }
  } finally {
    await payvora.close()
  }
}

function enableReport(input: {
  apply: boolean
  unchanged: boolean
  grantNow: boolean
  requested: readonly FeatureId[]
  current: readonly FeatureId[]
  reportIds: readonly FeatureId[]
  combined: readonly FeatureId[]
  present: ReadonlySet<string>
  counts: ReadonlyMap<FeatureId, number>
}): EnableReport {
  const mounted = {
    routes: new Set(collect(input.current, (feature) => FEATURES[feature].routes)),
    webhookEvents: new Set(collect(input.current, (feature) => FEATURES[feature].webhookEvents)),
    config: new Set(collect(input.current, (feature) => FEATURES[feature].config)),
  }
  const tables: string[] = []
  for (const id of input.reportIds) {
    for (const table of FEATURES[id].tables) {
      if (!input.present.has(table)) {
        tables.push(table)
      }
    }
  }
  return {
    ok: true,
    action: 'enable',
    apply: input.apply,
    unchanged: input.unchanged,
    grantNow: input.grantNow,
    features: [...input.requested],
    tables,
    routes: collect(input.reportIds, (feature) => FEATURES[feature].routes).filter((route) => !mounted.routes.has(route)),
    webhookEvents: collect(input.reportIds, (feature) => FEATURES[feature].webhookEvents).filter((event) => !mounted.webhookEvents.has(event)),
    config: collect(input.reportIds, (feature) => FEATURES[feature].config).filter((key) => !mounted.config.has(key)),
    activation: input.reportIds.map((feature) => ({
      feature,
      policy: FEATURES[feature].activation.policy,
      summary: FEATURES[feature].activation.summary,
      rows: input.unchanged ? 0 : input.counts.get(feature) ?? 0,
    })),
    payvoraFeatures: `PAYVORA_FEATURES=${input.combined.join(',')}`,
  }
}

function collect(ids: readonly FeatureId[], pick: (feature: FeatureId) => readonly string[]): string[] {
  const values: string[] = []
  for (const id of ids) {
    for (const value of pick(id)) {
      if (!values.includes(value)) {
        values.push(value)
      }
    }
  }
  return values
}

function openHost(env: NodeJS.ProcessEnv, features: readonly FeatureId[]): Payvora {
  return new Payvora({ ...configFromEnv(env), features, featureEnv: null, autoMigrate: false })
}

function requestedIds(tokens: readonly string[]): FeatureId[] {
  const found: FeatureId[] = []
  for (const raw of tokens) {
    for (const part of raw.split(',')) {
      const token = part.trim()
      if (!token) {
        continue
      }
      if (!(FEATURE_IDS as readonly string[]).includes(token)) {
        throw new PayvoraError('UNKNOWN_FEATURE', {}, `Unknown feature "${token}". Valid features: ${FEATURE_IDS.join(', ')}.`)
      }
      found.push(token as FeatureId)
    }
  }
  if (found.length === 0) {
    throw new PayvoraError('INVALID_INPUT', { field: 'features' }, 'Missing feature ids.')
  }
  return FEATURE_IDS.filter((id) => found.includes(id))
}

function oneFeature(token: string): FeatureId {
  const ids = requestedIds([token])
  const id = ids[0]
  if (ids.length !== 1 || !id) {
    throw new PayvoraError('INVALID_INPUT', { field: 'features' }, 'features disable takes one feature id.')
  }
  return id
}

function assertAnyRequirements(current: readonly FeatureId[], requested: readonly FeatureId[], closure: readonly FeatureId[]): void {
  const selected = new Set<string>([...current, ...closure])
  for (const id of requested) {
    const feature = FEATURES[id]
    if (feature.requires.any.length === 0 || feature.requires.any.some((required) => selected.has(required))) {
      continue
    }
    const listed = feature.requires.any.map((option) => `"${option}"`).join(' or ')
    const first = feature.requires.any[0]
    throw new PayvoraError(
      'FEATURE_DEPENDENCY_MISSING',
      { feature: id, features: [...feature.requires.any] },
      `"${id}" requires ${listed}. Set PAYVORA_FEATURES=…,${first},${id} or add '${first}' to features.`,
    )
  }
}

function creditsGrantNow(requested: boolean, previous: string | undefined): boolean {
  return requested || previous === 'grant-now'
}

async function activationCounts(payvora: Payvora, ids: readonly FeatureId[]): Promise<Map<FeatureId, number>> {
  const counts = new Map<FeatureId, number>()
  for (const id of ids) {
    counts.set(id, await countActivation(payvora, id))
  }
  return counts
}

async function countActivation(payvora: Payvora, id: FeatureId): Promise<number> {
  if (FEATURES[id].activation.policy === 'none') {
    return 0
  }
  if (id === 'credits') {
    return (await creditGrantAccountIds(payvora.store.db)).length
  }
  if (id === 'catalog-versions') {
    return (await subscriberIds(payvora.store.db)).length
  }
  if (id === 'metered-overage') {
    return (await listPlansSafe(payvora)).filter((plan) => plan.isActive && plan.overageMode === 'metered').length
  }
  if (id === 'auto-top-up') {
    return (await listPlansSafe(payvora)).filter((plan) => plan.isActive && (plan.topUpPackAmountCents ?? 0) > 0).length
  }
  return 0
}

async function runActivation(payvora: Payvora, id: FeatureId, grantNow: boolean, processed: { count: number }, failAfter: number | undefined): Promise<void> {
  if (id === 'credits') {
    await activateCredits(payvora, grantNow, processed, failAfter)
    return
  }
  if (id === 'catalog-versions') {
    await activateCatalogVersions(payvora, processed, failAfter)
    return
  }
  if (id === 'metered-overage') {
    await activateMeteredOverage(payvora, processed, failAfter)
    return
  }
  if (id === 'auto-top-up') {
    await activateAutoTopUp(payvora, processed, failAfter)
  }
}

async function activateCredits(payvora: Payvora, grantNow: boolean, processed: { count: number }, failAfter: number | undefined): Promise<void> {
  const ids = await creditGrantAccountIds(payvora.store.db)
  if (!grantNow) {
    return
  }
  for (const accountId of ids) {
    const account = await payvora.store.getAccount(accountId)
    const plan = account?.planId ? await payvora.store.getPlan(account.planId) : null
    if (account && plan && plan.creditsPerPeriod > 0) {
      await releaseSubscriptionCredits(payvora as unknown as ModuleHost, {
        accountId: account.accountId,
        plan,
        interval: billingInterval(account.billingInterval),
        subscriptionId: account.stripeSubscriptionId,
        idempotencyKey: `activation:credits:${account.accountId}`,
        reason: 'feature_activation',
        periodStart: payvora.config.now().toISOString(),
        periodEnd: account.currentPeriodEnd,
      })
    }
    halt(processed, failAfter, 'credits')
  }
}

async function activateCatalogVersions(payvora: Payvora, processed: { count: number }, failAfter: number | undefined): Promise<void> {
  let catalog = await findActivationCatalog(payvora)
  if (!catalog) {
    const published = await payvora.store.publishedDefault()
    if (published) {
      catalog = published
    }
  }
  if (!catalog) {
    if (!(await hasCurrentPrices(payvora))) {
      return
    }
    const draft = await payvora.catalogs.createDraft({ name: 'Current', metadata: { source: 'feature-activation', feature: ACTIVATION_CATALOG } })
    catalog = draft.catalog ?? null
    halt(processed, failAfter, 'catalog-versions')
  }
  if (!catalog) {
    return
  }
  if (catalog.status === 'draft') {
    await copyCurrentPrices(payvora, catalog.id)
    const drafted = await payvora.store.listCatalogEntries(catalog.id)
    if (drafted.length === 0) {
      return
    }
    await payvora.catalogs.publish(catalog.id)
    catalog = (await payvora.store.getCatalog(catalog.id)) ?? catalog
  }
  const entries = await payvora.store.listCatalogEntries(catalog.id)
  for (const accountId of await subscriberIds(payvora.store.db)) {
    const account = await payvora.store.getAccount(accountId)
    if (!account?.planId || account.catalogId) {
      continue
    }
    const entry = entries.find((item) => item.planId === account.planId)
    if (!entry) {
      continue
    }
    await payvora.store.updateAccount(account.accountId, { catalogId: catalog.id, catalogEntryId: entry.id })
    halt(processed, failAfter, 'catalog-versions')
  }
}

async function hasCurrentPrices(payvora: Payvora): Promise<boolean> {
  for (const plan of await listPlansSafe(payvora)) {
    if (!plan.isActive) {
      continue
    }
    try {
      const prices = await payvora.store.listPrices(plan.id)
      if (prices.some((price) => price.active)) {
        return true
      }
    } catch {
      continue
    }
  }
  return false
}

async function copyCurrentPrices(payvora: Payvora, catalogId: string): Promise<void> {
  for (const plan of await listPlansSafe(payvora)) {
    if (!plan.isActive) {
      continue
    }
    const prices = (await payvora.store.listPrices(plan.id)).filter((price) => price.active)
    if (prices.length === 0) {
      continue
    }
    await payvora.catalogs.upsertEntry(catalogId, {
      planId: plan.id,
      displayOrder: plan.displayOrder,
      visibility: plan.visibility,
      creditsPerPeriod: plan.creditsPerPeriod,
      prices: prices.map((price) => ({
        currency: price.currency,
        interval: price.interval,
        intervalCount: price.intervalCount,
        promotionalAmountCents: price.promotionalAmountCents,
        listAmountCents: price.listAmountCents,
        taxBehavior: price.taxBehavior,
      })),
      rolloverPolicy: plan.rolloverPolicy,
      annualCreditReleaseMode: plan.annualCreditReleaseMode,
    })
  }
}

async function activateMeteredOverage(payvora: Payvora, processed: { count: number }, failAfter: number | undefined): Promise<void> {
  for (const plan of await listPlansSafe(payvora)) {
    if (!plan.isActive || plan.overageMode !== 'metered') {
      continue
    }
    await payvora.catalog.syncPlan(plan.id)
    halt(processed, failAfter, 'metered-overage')
  }
}

async function activateAutoTopUp(payvora: Payvora, processed: { count: number }, failAfter: number | undefined): Promise<void> {
  for (const plan of await listPlansSafe(payvora)) {
    const amount = plan.topUpPackAmountCents ?? 0
    if (!plan.isActive || amount <= 0) {
      continue
    }
    await payvora.catalog.upsertPlanTopUp({ planId: plan.id, currency: plan.currency, amountCents: amount, credits: plan.topUpPackCredits })
    await payvora.catalog.syncPlan(plan.id)
    halt(processed, failAfter, 'auto-top-up')
  }
}

async function findActivationCatalog(payvora: Payvora): Promise<CatalogRow | null> {
  try {
    const rows = await payvora.store.db.all<CatalogSql>('SELECT * FROM payvora_catalogs WHERE is_overlay=0 ORDER BY version ASC')
    for (const row of rows) {
      const catalog = mapCatalog(row)
      const metadata = catalog.metadata
      if (metadata?.source === 'feature-activation' && metadata.feature === ACTIVATION_CATALOG) {
        return catalog
      }
    }
  } catch {
    return null
  }
  return null
}

async function creditGrantAccountIds(db: SqlDriver): Promise<string[]> {
  try {
    const rows = await db.all<Record<string, unknown>>(
      `SELECT a.account_id AS account_id
       FROM payvora_accounts a
       JOIN payvora_plans p ON p.id = a.plan_id
       WHERE a.stripe_subscription_id IS NOT NULL
         AND a.status IN ('active', 'trialing')
         AND p.credits_per_period > 0
       ORDER BY a.account_id ASC`,
    )
    return rows.map((row) => field(row, 'account_id')).filter((id) => id.length > 0)
  } catch {
    return []
  }
}

async function subscriberIds(db: SqlDriver): Promise<string[]> {
  try {
    const rows = await db.all<Record<string, unknown>>(
      `SELECT account_id FROM payvora_accounts
       WHERE stripe_subscription_id IS NOT NULL AND plan_id IS NOT NULL AND status IN ('active', 'trialing')
       ORDER BY account_id ASC`,
    )
    return rows.map((row) => field(row, 'account_id')).filter((id) => id.length > 0)
  } catch {
    return []
  }
}

async function listPlansSafe(payvora: Payvora): Promise<PlanRow[]> {
  try {
    return await payvora.store.listPlans()
  } catch {
    return []
  }
}

function billingInterval(value: string | null): string {
  if (value === 'year' || value === 'month' || value === 'week' || value === 'day') {
    return value
  }
  return 'month'
}

function halt(processed: { count: number }, failAfter: number | undefined, feature: FeatureId): void {
  processed.count += 1
  if (failAfter !== undefined && processed.count >= failAfter) {
    throw new PayvoraError(
      'ACTIVATION_INCOMPLETE',
      { features: [feature] },
      `Feature "${feature}" activation stopped before it finished. Run payvora features enable ${feature} --apply.`,
    )
  }
}

async function activationStatus(db: SqlDriver): Promise<Map<string, string>> {
  const recorded = new Map<string, string>()
  try {
    const rows = await db.all<Record<string, unknown>>('SELECT feature, activation_status FROM payvora_features')
    for (const row of rows) {
      recorded.set(field(row, 'feature'), field(row, 'activation_status'))
    }
  } catch {
    return recorded
  }
  return recorded
}

async function setActivationStatus(db: SqlDriver, feature: string, status: string): Promise<void> {
  await db.run('UPDATE payvora_features SET activation_status=? WHERE feature=?', [status, feature])
}

async function existingTables(db: SqlDriver): Promise<Set<string>> {
  try {
    const rows = db.dialect === 'sqlite'
      ? await db.all<Record<string, unknown>>("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'payvora_%'")
      : db.dialect === 'postgres'
        ? await db.all<Record<string, unknown>>("SELECT tablename AS name FROM pg_tables WHERE schemaname = current_schema() AND tablename LIKE 'payvora_%'")
        : await db.all<Record<string, unknown>>("SELECT table_name AS name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name LIKE 'payvora_%'")
    return new Set(rows.map((row) => field(row, 'name')).filter((name) => name.length > 0))
  } catch {
    return new Set()
  }
}

function field(row: Record<string, unknown>, key: string): string {
  const found = Object.entries(row).find(([name]) => name.toLowerCase() === key)
  return found ? String(found[1]) : ''
}
