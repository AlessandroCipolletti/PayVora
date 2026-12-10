import { effectiveTaxBehavior, redactConfig, type ResolvedConfig } from '../../config.js'
import { dormantFeatures, incompleteActivations } from '../../features/active-state.js'
import { CORE_FEATURE, FEATURES, type FeatureId } from '../../features/registry.js'
import { hasFeature } from '../../features/runtime.js'
import { nowIso } from '../../ids.js'
import { STRIPE_API_VERSION } from '../../stripe/version.js'
import type { SqlDriver } from '../../storage/driver.js'
import type { FeatureMigrationReport } from '../../storage/migrations.js'
import type { ModuleHost } from './host.js'

export async function runDoctor(host: ModuleHost) {
  await host.ready
  const checks: Array<{ id: string; ok: boolean; level?: 'pass' | 'warn' | 'fail'; code?: string; detail?: string }> = []
  const migrations = await host.store.migrationReport(host.config.features)
  const applied = migrations.features.filter((feature: { applied: boolean }) => feature.applied).length
  checks.push({
    id: 'migrations',
    ok: migrations.migrated,
    level: migrations.migrated ? 'pass' : 'fail',
    code: migrations.migrated ? undefined : 'MIGRATION_REQUIRED',
    detail: `features ${applied}/${migrations.features.length}`,
  })
  const dormant = migrations.migrated
    ? await dormantFeatures(host.store.db, host.config.features, host.config.now().toISOString())
    : []
  const activeDormant = dormant.filter((item) => item.active)
  let dormantLevel: 'pass' | 'warn' | 'fail' = 'pass'
  if (activeDormant.length > 0) {
    dormantLevel = 'fail'
  } else if (dormant.length > 0) {
    dormantLevel = 'warn'
  }
  checks.push({
    id: 'dormant_features',
    ok: activeDormant.length === 0,
    level: dormantLevel,
    code: activeDormant.length > 0 ? 'FEATURE_HAS_ACTIVE_STATE' : undefined,
    detail: dormant.length === 0 ? 'none' : dormant.map((item) => item.feature).join(', '),
  })
  const incomplete = await incompleteActivations(host.store.db)
  checks.push({
    id: 'feature_activation',
    ok: incomplete.length === 0,
    level: incomplete.length === 0 ? 'pass' : 'fail',
    code: incomplete.length === 0 ? undefined : 'ACTIVATION_INCOMPLETE',
    detail: incomplete.length === 0 ? 'complete' : incomplete.join(', '),
  })
  const dependencyGaps = missingDependencies(host.config.features, migrations)
  checks.push({
    id: 'feature_dependencies',
    ok: dependencyGaps.length === 0,
    level: dependencyGaps.length === 0 ? 'pass' : 'fail',
    code: dependencyGaps.length === 0 ? undefined : 'FEATURE_DEPENDENCY_MISSING',
    detail: dependencyGaps.length === 0 ? 'present' : dependencyGaps.join('; '),
  })
  const disabledOptions = disabledFeatureOptions(host.config)
  checks.push({
    id: 'disabled_feature_options',
    ok: disabledOptions.length === 0,
    level: disabledOptions.length === 0 ? 'pass' : 'fail',
    code: disabledOptions.length === 0 ? undefined : 'INVALID_CONFIG',
    detail: disabledOptions.length === 0 ? 'none' : disabledOptions.join('; '),
  })
  checks.push({ id: 'stripe', ok: host.config.stripe.mode === 'fake' || Boolean(host.config.stripe.secretKey), level: host.stripe ? 'pass' : 'fail', code: host.stripe ? undefined : 'STRIPE_NOT_CONFIGURED' })
  checks.push({ id: 'webhook_secret', ok: host.config.stripe.mode === 'fake' || Boolean(host.config.stripe.webhookSecret), level: host.config.stripe.webhookSecret || host.config.stripe.mode === 'fake' ? 'pass' : 'fail', code: host.config.stripe.webhookSecret ? undefined : 'WEBHOOK_SECRET_MISSING' })
  checks.push(await webhookEventCheck(host))
  checks.push({ id: 'live_gate', ok: host.config.stripe.mode !== 'live' || host.config.liveAuthorized, level: host.config.stripe.mode === 'live' && !host.config.liveAuthorized ? 'fail' : 'pass', code: host.config.stripe.mode === 'live' && !host.config.liveAuthorized ? 'LIVE_MODE_NOT_AUTHORIZED' : undefined })
  checks.push({ id: 'channels', ok: true, level: 'pass', detail: host.config.stripe.channels.join(',') || 'none' })
  const sqliteImplementation = host.store.db.sqliteImplementation
  if (sqliteImplementation) {
    checks.push({
      id: 'sqlite_driver',
      ok: true,
      level: sqliteImplementation === 'node:sqlite' ? 'warn' : 'pass',
      code: sqliteImplementation === 'node:sqlite' ? 'SQLITE_DRIVER_FALLBACK' : undefined,
      detail: sqliteImplementation,
    })
  }
  const outbox = migrations.migrated ? await host.store.outboxCounts() : { pending: 0, dead: 0 }
  checks.push({ id: 'outbox', ok: true, level: outbox.dead > 0 ? 'warn' : 'pass', detail: `pending ${outbox.pending}, dead ${outbox.dead}` })
  const mppWithoutProfile = host.config.stripe.channels.includes('mpp') && !host.config.stripe.businessProfileId
  checks.push({
    id: 'business_profile',
    ok: true,
    level: mppWithoutProfile ? 'warn' : 'pass',
    code: mppWithoutProfile ? 'BUSINESS_PROFILE_MISSING' : undefined,
    detail: host.config.stripe.businessProfileId ? 'present' : 'absent',
  })
  const pinned = host.config.stripe.apiVersion || STRIPE_API_VERSION
  checks.push({ id: 'stripe_api_version', ok: true, level: 'pass', detail: pinned })
  const storedVersions = migrations.migrated ? await webhookApiVersions(host.store.db) : []
  const mismatched = storedVersions.filter((item) => item !== pinned)
  checks.push({
    id: 'webhook_api_version',
    ok: true,
    level: mismatched.length ? 'warn' : 'pass',
    code: mismatched.length ? 'STRIPE_WEBHOOK_VERSION_MISMATCH' : undefined,
    detail: mismatched.length ? mismatched.join(',') : pinned,
  })
  if (host.config.stripe.tax.mode === 'stripe_tax') {
    await appendTaxChecks(host, checks, migrations.migrated)
  }
  return { ok: checks.every((check) => check.ok), checks, config: redactConfig(host.config as unknown as ResolvedConfig) }
}

function requiredWebhookEvents(features: readonly FeatureId[]): string[] {
  const events = [...CORE_FEATURE.webhookEvents]
  for (const id of features) {
    for (const event of FEATURES[id].webhookEvents) {
      if (!events.includes(event)) {
        events.push(event)
      }
    }
  }
  return events
}

function missingDependencies(features: readonly FeatureId[], report: FeatureMigrationReport): string[] {
  const enabled = new Set(features)
  const applied = new Set(report.features.filter((item) => item.applied).map((item) => item.feature))
  const gaps: string[] = []
  for (const id of features) {
    for (const required of FEATURES[id].requires.all) {
      if (!enabled.has(required)) {
        gaps.push(`"${id}" requires "${required}"`)
        continue
      }
      if (!applied.has(required)) {
        gaps.push(`"${id}" requires "${required}", which is not migrated`)
      }
    }
    const any = FEATURES[id].requires.any
    if (any.length === 0) {
      continue
    }
    const listed = any.map((option) => `"${option}"`).join(' or ')
    if (!any.some((required) => enabled.has(required))) {
      gaps.push(`"${id}" requires ${listed}`)
      continue
    }
    if (!any.some((required) => enabled.has(required) && applied.has(required))) {
      gaps.push(`"${id}" requires ${listed}, which is not migrated`)
    }
  }
  return gaps
}

function disabledFeatureOptions(config: ModuleHost['config']): string[] {
  const enabled = new Set(config.features)
  const options: Array<{ feature: FeatureId; field: string; set: boolean }> = [
    { feature: 'credits', field: 'creditClawback', set: config.creditClawback != null && config.creditClawback !== 'none' },
    { feature: 'credits', field: 'blockDebitWhenPastDue', set: config.blockDebitWhenPastDue === false },
    { feature: 'credits', field: 'blockDebitWhenPaused', set: config.blockDebitWhenPaused === false },
    { feature: 'credits', field: 'creditThresholdPercents', set: config.creditThresholdPercents.join(',') !== '70,80,90,100' },
    { feature: 'credit-reservations', field: 'retention.settledReservationsDays', set: config.retention.settledReservationsDays !== 90 },
    { feature: 'agent-payments', field: 'retention.expiredChallengesDays', set: config.retention.expiredChallengesDays !== 7 },
    { feature: 'guest-orders', field: 'quoteTtlSeconds', set: config.quoteTtlSeconds !== 900 },
    { feature: 'credit-debt', field: 'allowNegativeCreditBalance', set: config.allowNegativeCreditBalance === true },
    { feature: 'credit-debt', field: 'blockDebitWhenInDebt', set: config.blockDebitWhenInDebt === false },
    { feature: 'trials', field: 'beforeStartTrial', set: config.beforeStartTrial != null },
    { feature: 'trials', field: 'trialFailedCardCap', set: config.trialFailedCardCap !== 3 },
  ]
  const found: string[] = []
  for (const option of options) {
    if (!enabled.has(option.feature) && option.set) {
      found.push(`${option.field} requires "${option.feature}"`)
    }
  }
  return found
}

function eventCovered(required: string, enabled: readonly string[]): boolean {
  if (enabled.includes('*') || enabled.includes(required)) {
    return true
  }
  if (required.endsWith('.*')) {
    const prefix = required.slice(0, -1)
    return enabled.some((event) => event.startsWith(prefix))
  }
  return false
}

const PAYVORA_WEBHOOK_PATH = '/internal/webhooks/stripe'

function parseWebhookEndpoints(body: unknown): { endpoints: Array<{ url: string; status: 'enabled' | 'disabled'; enabledEvents: string[] }> } | { error: string } {
  const error = { error: 'Webhook endpoint list could not be parsed.' }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return error
  }
  const record = body as Record<string, unknown>
  if (record.object !== 'list' || !Array.isArray(record.data)) {
    return error
  }
  const endpoints: Array<{ url: string; status: 'enabled' | 'disabled'; enabledEvents: string[] }> = []
  for (const item of record.data) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return error
    }
    const endpoint = item as Record<string, unknown>
    const events = endpoint.enabled_events
    const statusOk = endpoint.status === 'enabled' || endpoint.status === 'disabled'
    const eventsOk = Array.isArray(events) && events.every((event) => typeof event === 'string')
    if (endpoint.object !== 'webhook_endpoint' || !statusOk || typeof endpoint.url !== 'string' || !eventsOk || !Array.isArray(events)) {
      return error
    }
    const status = endpoint.status === 'enabled' ? 'enabled' : 'disabled'
    endpoints.push({
      url: endpoint.url,
      status,
      enabledEvents: events.filter((event): event is string => typeof event === 'string'),
    })
  }
  return { endpoints }
}

function isPayvoraWebhook(url: string): boolean {
  try {
    return new URL(url).pathname.replace(/\/+$/, '').endsWith(PAYVORA_WEBHOOK_PATH)
  } catch {
    return false
  }
}

async function webhookEventCheck(host: ModuleHost): Promise<{ id: string; ok: boolean; level: 'pass' | 'warn' | 'fail'; detail: string }> {
  const required = requiredWebhookEvents(host.config.features)
  const listed = required.join(', ')
  if (host.config.stripe.mode === 'fake' || !host.config.stripe.secretKey || !host.stripe) {
    return { id: 'webhook_events', ok: true, level: 'pass', detail: listed }
  }
  try {
    const parsed = parseWebhookEndpoints(await host.stripe.listWebhookEndpoints())
    if ('error' in parsed) {
      return { id: 'webhook_events', ok: false, level: 'fail', detail: parsed.error }
    }
    const payvora = parsed.endpoints.filter((endpoint) => isPayvoraWebhook(endpoint.url))
    const enabled = payvora.filter((endpoint) => endpoint.status === 'enabled')
    if (payvora.length === 0) {
      return { id: 'webhook_events', ok: true, level: 'warn', detail: `no webhook endpoint ends with ${PAYVORA_WEBHOOK_PATH}; need ${listed}` }
    }
    if (enabled.length === 0) {
      return { id: 'webhook_events', ok: true, level: 'warn', detail: `webhook endpoint ${PAYVORA_WEBHOOK_PATH} is disabled; need ${listed}` }
    }
    const enabledEvents = [...new Set(enabled.flatMap((endpoint) => endpoint.enabledEvents))]
    const missing = required.filter((event) => !eventCovered(event, enabledEvents))
    if (missing.length > 0) {
      return { id: 'webhook_events', ok: true, level: 'warn', detail: `missing ${missing.join(', ')}; need ${listed}` }
    }
    return { id: 'webhook_events', ok: true, level: 'pass', detail: listed }
  } catch {
    return { id: 'webhook_events', ok: true, level: 'warn', detail: `could not read webhook endpoints; need ${listed}` }
  }
}

async function webhookApiVersions(db: SqlDriver): Promise<string[]> {
  const versionSql = db.dialect === 'postgres'
    ? "payload_json::json->>'api_version'"
    : db.dialect === 'mysql'
      ? "JSON_UNQUOTE(JSON_EXTRACT(payload_json, '$.api_version'))"
      : "json_extract(payload_json, '$.api_version')"
  const rows = await db.all<{ version: string | null }>(`SELECT DISTINCT ${versionSql} AS version FROM payvora_webhook_inbox`)
  return rows.flatMap((row) => (row.version ? [String(row.version)] : []))
}

const TAX_EXCLUSIVE_NOTICE = 'Exclusive prices can change what existing customers pay.'

export async function runReconcile(host: ModuleHost, input: { dryRun: boolean; enableTaxOnExistingSubscriptions?: boolean } = { dryRun: true }) {
  const store = await host.use()
  const cutoff = new Date(host.config.now().getTime() - 15 * 60 * 1000).toISOString()
  const sweeps: string[] = []
  const guest = hasFeature(host, 'guest-orders')
  const purchasesOn = hasFeature(host, 'account-purchases')
  const subscriptionsOn = hasFeature(host, 'subscriptions')
  const creditsOn = hasFeature(host, 'credits')
  const contractsOn = hasFeature(host, 'custom-contracts')
  const vouchersOn = hasFeature(host, 'vouchers')
  const reservationsOn = hasFeature(host, 'credit-reservations')
  const dripsOn = hasFeature(host, 'credit-drips')
  const stale = guest ? await store.countStaleAttempts(cutoff) : []
  if (guest) sweeps.push('stale-attempts', 'recover-attempts', 'expire-stale-attempts')
  const outbox = await store.listPendingOutbox()
  sweeps.push('unpublished-outbox')
  const deadLetters = await store.listDeadLetters({ limit: 50 })
  sweeps.push('dead-letter-outbox')
  const due = subscriptionsOn ? await store.listAccountsDueDowngrade(nowIso(host.config.now())) : []
  if (subscriptionsOn) sweeps.push('due-downgrade')
  const recoverable = guest ? await store.listAttemptsWithIntent(cutoff) : []
  const recovered = guest ? await host.recoverAttempts(recoverable, input.dryRun) : { findings: [], recoveredAttempts: [] }
  const purchaseRows = purchasesOn ? await store.listPurchasesWithIntent(cutoff) : []
  const purchases = purchasesOn ? await host.recoverPurchases(purchaseRows, input.dryRun) : { findings: [], recoveredPurchases: [] }
  if (purchasesOn) sweeps.push('recover-purchases')
  const findings = [
    ...stale.map((row: { id: string; channel?: string; updated_at?: string }) => ({ code: 'STALE_ATTEMPT', detail: `${row.id} ${row.channel} since ${row.updated_at}` })),
    ...recovered.findings,
    ...purchases.findings,
    ...outbox.map((row: { id: string; kind: string }) => ({ code: 'UNPUBLISHED_OUTBOX', detail: `${row.id} ${row.kind}` })),
    ...deadLetters.items.map((row: { id: string; kind: string }) => ({ code: 'DEAD_LETTER_OUTBOX', detail: `${row.id} ${row.kind}` })),
    ...due.map((account) => ({ code: 'DUE_DOWNGRADE', detail: `${account.accountId} -> ${account.pendingDowngradePlanId}` })),
  ]
  const expiredAttempts = !guest || input.dryRun ? [] : await store.expireStaleAttempts(cutoff)
  if (guest && !input.dryRun) await host.expireStripeSessions(stale, expiredAttempts)
  const appliedDowngrades = subscriptionsOn && !input.dryRun && due.length ? (await host.subscriptions.applyDueDowngrades()).applied : []
  const dueLots = creditsOn ? await store.listDueCreditLots(host.config.now().toISOString()) : []
  if (creditsOn) sweeps.push('due-credit-lots')
  if (dueLots.length) findings.push({ code: 'DUE_CREDIT_EXPIRY', detail: `${dueLots.length} credit lots` })
  const dueManual = contractsOn ? await store.listExpiredManualPlans(nowIso(host.config.now())) : []
  if (contractsOn) sweeps.push('due-manual-plans')
  if (dueManual.length) findings.push({ code: 'DUE_MANUAL_PLAN', detail: `${dueManual.length} manual plans` })
  const dueVouchers = vouchersOn ? await host.store.listDueVoucherRedemptions(host.config.now().toISOString()) : []
  if (vouchersOn) sweeps.push('due-vouchers')
  if (dueVouchers.length) findings.push({ code: 'DUE_VOUCHER_EXPIRY', detail: `${dueVouchers.length} voucher redemptions` })
  const dueReservations = reservationsOn ? await host.store.listDueCreditReservations(host.config.now().toISOString()) : []
  if (reservationsOn) sweeps.push('due-reservations')
  if (dueReservations.length) findings.push({ code: 'DUE_CREDIT_RESERVATION', detail: `${dueReservations.length} credit reservations` })
  const dueDrips = dripsOn ? await host.store.listDueCreditDrips(host.config.now().toISOString()) : []
  if (dripsOn) sweeps.push('due-drips')
  if (dueDrips.length) findings.push({ code: 'DUE_CREDIT_DRIP', detail: `${dueDrips.length} credit drips` })
  const tax = host.config.stripe.tax.mode === 'stripe_tax' ? await reconcileTax(host, input) : undefined
  if (host.config.stripe.tax.mode === 'stripe_tax') sweeps.push('tax')
  if (tax) findings.push(...tax.findings)
  const expiredReservations = !reservationsOn || input.dryRun ? 0 : (await host.credits.expireDueReservations()).expired
  const issuedDrips = !dripsOn || input.dryRun ? 0 : (await host.credits.processDueDrips()).issued
  const expiredVouchers = !vouchersOn || input.dryRun ? 0 : (await host.vouchers.expireDue()).expired
  const expiredLots = !creditsOn || input.dryRun ? 0 : (await host.credits.expireDueLots()).expired
  const expiredManualPlans = !contractsOn || input.dryRun ? [] : (await host.accounts.expireDueManualPlans()).expired
  return {
    dryRun: input.dryRun,
    findings,
    appliedDowngrades,
    expiredAttempts,
    recoveredAttempts: recovered.recoveredAttempts,
    recoveredPurchases: purchases.recoveredPurchases,
    expiredLots,
    expiredManualPlans,
    expiredVouchers,
    expiredReservations,
    issuedDrips,
    sweeps,
    ...(tax ? { tax: { notice: TAX_EXCLUSIVE_NOTICE, enableOnExistingSubscriptions: Boolean(input.enableTaxOnExistingSubscriptions), enabledSubscriptionIds: tax.enabledSubscriptionIds } } : {}),
  }
}

async function appendTaxChecks(host: ModuleHost, checks: Array<{ id: string; ok: boolean; level?: 'pass' | 'warn' | 'fail'; code?: string; detail?: string }>, schemaReady: boolean) {
  if (!host.config.stripe.tax.defaultTaxBehavior) {
    checks.push({ id: 'tax_behavior', ok: true, level: 'warn', code: 'TAX_BEHAVIOR_MISSING', detail: 'Set stripe.tax.defaultTaxBehavior to inclusive or exclusive.' })
  }
  const stripe = host.stripe
  if (stripe) {
    const settings = await stripe.retrieveTaxSettings()
    if (settings.status !== 'active') {
      checks.push({ id: 'tax_settings', ok: true, level: 'warn', code: 'TAX_SETTINGS_INACTIVE', detail: 'Activate Stripe Tax in the Stripe Dashboard.' })
    } else {
      checks.push({ id: 'tax_settings', ok: true, level: 'pass', detail: 'active' })
    }
    if (!settings.headOfficePresent) {
      checks.push({ id: 'tax_head_office', ok: true, level: 'warn', code: 'TAX_HEAD_OFFICE_MISSING', detail: 'Add a head office address in Stripe Tax settings.' })
    } else {
      checks.push({ id: 'tax_head_office', ok: true, level: 'pass', detail: 'present' })
    }
    const registrations = (await stripe.listTaxRegistrations()).filter((row) => row.status === 'active')
    if (registrations.length === 0) {
      checks.push({ id: 'tax_registration', ok: true, level: 'warn', code: 'TAX_REGISTRATION_MISSING', detail: 'Add a tax registration in Stripe Tax settings.' })
    } else {
      checks.push({ id: 'tax_registration', ok: true, level: 'pass', detail: String(registrations.length) })
    }
    const unspecified = await unspecifiedPrices(host)
    if (unspecified.length) {
      checks.push({ id: 'tax_prices', ok: true, level: 'warn', code: 'TAX_PRICE_UNSPECIFIED', detail: 'Run payvora reconcile --apply to replace unspecified prices.' })
    }
    if (schemaReady) {
      const since = new Date(host.config.now().getTime() - 30 * 24 * 60 * 60 * 1000).toISOString()
      const untaxed = await host.store.countUntaxedPayments(since)
      if (untaxed > 0) {
        checks.push({ id: 'tax_untaxed_charges', ok: true, level: 'warn', code: 'TAX_UNTAXED_CHARGE', detail: 'Review untaxed charges from the last 30 days.' })
      }
    }
  }
  const machine = host.config.stripe.channels.filter((channel) => channel === 'spt' || channel === 'mpp')
  if (machine.length) {
    const names = machine.map((channel) => (channel === 'spt' ? 'SPT' : 'MPP')).join(' and ')
    checks.push({
      id: 'tax_machine_charges',
      ok: true,
      level: 'warn',
      code: 'TAX_MACHINE_CHARGE_UNTAXED',
      detail: `${names} charges, including guest orders, credit packs, and first subscription periods, are not taxed. Use Checkout, or collect tax outside Payvora.`,
    })
  }
}

async function unspecifiedPrices(host: ModuleHost) {
  const stripe = host.stripe
  if (!stripe) return []
  const refs = await host.store.listSyncedPriceRefs({
    catalog: hasFeature(host, 'catalog'),
    overage: hasFeature(host, 'metered-overage'),
    topup: hasFeature(host, 'auto-top-up'),
    addons: hasFeature(host, 'addons'),
    contracts: hasFeature(host, 'custom-contracts'),
  })
  const found = []
  for (const ref of refs) {
    try {
      const price = await stripe.retrievePrice(ref.stripePriceId)
      if (price.taxBehavior === 'unspecified') found.push(ref)
    } catch {
      found.push(ref)
    }
  }
  return found
}

async function reconcileTax(host: ModuleHost, input: { dryRun: boolean; enableTaxOnExistingSubscriptions?: boolean }) {
  const stripe = host.stripe
  const findings: Array<{ code: string; detail: string }> = []
  const enabledSubscriptionIds: string[] = []
  if (!stripe) return { findings, enabledSubscriptionIds }
  const live = new Set(['active', 'trialing', 'past_due', 'paused'])
  const disabled: Array<{ subscriptionId: string }> = []
  const customers = new Set<string>()
  for (const account of await host.store.listBillingAccounts()) {
    if (account.stripeCustomerId) customers.add(account.stripeCustomerId)
    if (!account.stripeSubscriptionId || !live.has(account.status)) continue
    try {
      const subscription = await stripe.retrieveSubscription(account.stripeSubscriptionId)
      if (subscription.status === 'canceled' || subscription.automaticTax === true) continue
      disabled.push({ subscriptionId: account.stripeSubscriptionId })
      findings.push({ code: 'SUBSCRIPTION_TAX_DISABLED', detail: account.stripeSubscriptionId })
    } catch {
      continue
    }
  }
  for (const customerId of customers) {
    try {
      const location = await stripe.retrieveCustomerTax(customerId)
      if (location.status === 'unrecognized_location') findings.push({ code: 'CUSTOMER_TAX_LOCATION_MISSING', detail: customerId })
    } catch {
      continue
    }
  }
  const unspecified = await unspecifiedPrices(host)
  for (const ref of unspecified) findings.push({ code: 'PRICE_TAX_UNSPECIFIED', detail: ref.stripePriceId })
  if (!input.dryRun && unspecified.length) await replaceUnspecifiedPrices(host, unspecified)
  if (input.enableTaxOnExistingSubscriptions) {
    for (const row of disabled) {
      try {
        await stripe.enableSubscriptionAutomaticTax(row.subscriptionId)
        enabledSubscriptionIds.push(row.subscriptionId)
      } catch {
        continue
      }
    }
  }
  return { findings, enabledSubscriptionIds }
}

async function replaceUnspecifiedPrices(host: ModuleHost, refs: Awaited<ReturnType<typeof unspecifiedPrices>>) {
  const seen = new Set<string>()
  for (const ref of refs) {
    const key = ref.kind === 'contract' ? `${ref.kind}:${ref.parentId}:${ref.field}` : `${ref.kind}:${ref.parentId}`
    if (seen.has(key)) continue
    seen.add(key)
    try {
      if (ref.kind === 'plan') await host.catalog.syncPlan(ref.parentId)
      else if (ref.kind === 'package') await host.catalog.syncCreditPackage(ref.parentId)
      else if (ref.kind === 'one_time') await host.catalog.syncOneTimePrice(ref.parentId)
      else if (ref.kind === 'addon') await host.catalog.syncAddon(ref.parentId)
      else await replaceContractPrice(host, ref.parentId, ref.field)
    } catch {
      continue
    }
  }
}

async function replaceContractPrice(host: ModuleHost, contractId: string, field: 'price' | 'metered') {
  const stripe = host.stripe
  if (!stripe) return
  const contract = await host.store.getCustomContract(contractId)
  if (!contract?.stripeProductId) return
  const behavior = effectiveTaxBehavior(host.config.stripe.tax, typeof contract.taxBehavior === 'string' ? contract.taxBehavior : null)
  const interval = contract.interval as 'day' | 'week' | 'month' | 'year'
  const intervalCount = Number(contract.intervalCount ?? 1)
  if (field === 'price') {
    const created = await stripe.ensureRecurringPrice({
      productId: String(contract.stripeProductId),
      unitAmount: Number(contract.unitAmountMinor),
      currency: String(contract.currency),
      interval,
      intervalCount,
      lookupKey: `contract:${contractId}:${contract.currency}:${contract.interval}:${intervalCount}:${contract.unitAmountMinor}`,
      taxBehavior: behavior,
    })
    if (created.id !== contract.stripePriceId) await host.store.updateCustomContract(contractId, { stripePriceId: created.id })
    return
  }
  const plan = contract.planId ? await host.store.getPlan(String(contract.planId)) : null
  if (!plan?.stripeMeterId || contract.overageUnitAmountMinor == null) return
  const created = await stripe.ensureMeteredRecurringPrice({
    productId: String(contract.stripeProductId),
    unitAmount: Number(contract.overageUnitAmountMinor),
    currency: String(contract.currency),
    interval,
    intervalCount,
    meterId: plan.stripeMeterId,
    lookupKey: `contract:${contractId}:overage:${contract.overageUnitAmountMinor}`,
    taxBehavior: behavior,
  })
  if (created.id !== contract.stripeMeteredPriceId) await host.store.updateCustomContract(contractId, { stripeMeteredPriceId: created.id })
}
