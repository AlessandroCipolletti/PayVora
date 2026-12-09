import { redactConfig, type ResolvedConfig } from '../../config.js'
import { nowIso } from '../../ids.js'
import { STRIPE_API_VERSION } from '../../stripe/version.js'
import type { SqlDriver } from '../../storage/driver.js'
import type { ModuleHost } from './host.js'

export async function runDoctor(host: ModuleHost, requiredVersion: number) {
  await host.ready
  const checks: Array<{ id: string; ok: boolean; level?: 'pass' | 'warn' | 'fail'; code?: string; detail?: string }> = []
  const version = await host.store.schemaVersion()
  checks.push({
    id: 'migrations',
    ok: version >= requiredVersion,
    level: version >= requiredVersion ? 'pass' : 'fail',
    code: version >= requiredVersion ? undefined : 'MIGRATION_REQUIRED',
    detail: `version ${version}/${requiredVersion}`,
  })
  checks.push({ id: 'stripe', ok: host.config.stripe.mode === 'fake' || Boolean(host.config.stripe.secretKey), level: host.stripe ? 'pass' : 'fail', code: host.stripe ? undefined : 'STRIPE_NOT_CONFIGURED' })
  checks.push({ id: 'webhook_secret', ok: host.config.stripe.mode === 'fake' || Boolean(host.config.stripe.webhookSecret), level: host.config.stripe.webhookSecret || host.config.stripe.mode === 'fake' ? 'pass' : 'fail', code: host.config.stripe.webhookSecret ? undefined : 'WEBHOOK_SECRET_MISSING' })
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
  const outbox = version >= requiredVersion ? await host.store.outboxCounts() : { pending: 0, dead: 0 }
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
  const storedVersions = version >= requiredVersion ? await webhookApiVersions(host.store.db) : []
  const mismatched = storedVersions.filter((item) => item !== pinned)
  checks.push({
    id: 'webhook_api_version',
    ok: true,
    level: mismatched.length ? 'warn' : 'pass',
    code: mismatched.length ? 'STRIPE_WEBHOOK_VERSION_MISMATCH' : undefined,
    detail: mismatched.length ? mismatched.join(',') : pinned,
  })
  return { ok: checks.every((check) => check.ok), checks, config: redactConfig(host.config as unknown as ResolvedConfig) }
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

export async function runReconcile(host: ModuleHost, input: { dryRun: boolean } = { dryRun: true }) {
  const store = await host.use()
  const cutoff = new Date(host.config.now().getTime() - 15 * 60 * 1000).toISOString()
  const stale = await store.countStaleAttempts(cutoff)
  const outbox = await store.listPendingOutbox()
  const deadLetters = await store.listDeadLetters({ limit: 50 })
  const due = await store.listAccountsDueDowngrade(nowIso(host.config.now()))
  const recoverable = await store.listAttemptsWithIntent(cutoff)
  const recovered = await host.recoverAttempts(recoverable, input.dryRun)
  const purchases = await host.recoverPurchases(await store.listPurchasesWithIntent(cutoff), input.dryRun)
  const findings = [
    ...stale.map((row: { id: string; channel?: string; updated_at?: string }) => ({ code: 'STALE_ATTEMPT', detail: `${row.id} ${row.channel} since ${row.updated_at}` })),
    ...recovered.findings,
    ...purchases.findings,
    ...outbox.map((row: { id: string; kind: string }) => ({ code: 'UNPUBLISHED_OUTBOX', detail: `${row.id} ${row.kind}` })),
    ...deadLetters.items.map((row: { id: string; kind: string }) => ({ code: 'DEAD_LETTER_OUTBOX', detail: `${row.id} ${row.kind}` })),
    ...due.map((account) => ({ code: 'DUE_DOWNGRADE', detail: `${account.accountId} -> ${account.pendingDowngradePlanId}` })),
  ]
  const expiredAttempts = input.dryRun ? [] : await store.expireStaleAttempts(cutoff)
  if (!input.dryRun) await host.expireStripeSessions(stale, expiredAttempts)
  const appliedDowngrades = !input.dryRun && due.length ? (await host.subscriptions.applyDueDowngrades()).applied : []
  const dueLots = await store.listDueCreditLots(host.config.now().toISOString())
  if (dueLots.length) findings.push({ code: 'DUE_CREDIT_EXPIRY', detail: `${dueLots.length} credit lots` })
  const dueManual = await store.listExpiredManualPlans(nowIso(host.config.now()))
  if (dueManual.length) findings.push({ code: 'DUE_MANUAL_PLAN', detail: `${dueManual.length} manual plans` })
  const dueVouchers = await host.store.listDueVoucherRedemptions(host.config.now().toISOString())
  if (dueVouchers.length) findings.push({ code: 'DUE_VOUCHER_EXPIRY', detail: `${dueVouchers.length} voucher redemptions` })
  const dueReservations = await host.store.listDueCreditReservations(host.config.now().toISOString())
  if (dueReservations.length) findings.push({ code: 'DUE_CREDIT_RESERVATION', detail: `${dueReservations.length} credit reservations` })
  const dueDrips = await host.store.listDueCreditDrips(host.config.now().toISOString())
  if (dueDrips.length) findings.push({ code: 'DUE_CREDIT_DRIP', detail: `${dueDrips.length} credit drips` })
  const expiredReservations = input.dryRun ? 0 : (await host.credits.expireDueReservations()).expired
  const issuedDrips = input.dryRun ? 0 : (await host.credits.processDueDrips()).issued
  const expiredVouchers = input.dryRun ? 0 : (await host.vouchers.expireDue()).expired
  const expiredLots = input.dryRun ? 0 : (await host.credits.expireDueLots()).expired
  const expiredManualPlans = input.dryRun ? [] : (await host.accounts.expireDueManualPlans()).expired
  return { dryRun: input.dryRun, findings, appliedDowngrades, expiredAttempts, recoveredAttempts: recovered.recoveredAttempts, recoveredPurchases: purchases.recoveredPurchases, expiredLots, expiredManualPlans, expiredVouchers, expiredReservations, issuedDrips }
}
