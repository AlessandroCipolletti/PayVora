import assert from 'node:assert/strict'
import test from 'node:test'
import { CORE_FEATURE, FEATURE_IDS, FEATURES, type FeatureId } from '../dist/features/registry.js'
import { featureClosure } from '../dist/storage/baselines.js'
import { openDriver } from '../dist/storage/driver.js'
import { schemaSql } from '../dist/storage/schema.js'
import { PayvoraStore } from '../dist/storage/store.js'
import type { SqlDriver } from '../dist/storage/driver.js'

function expectedTables(id: FeatureId): string[] {
  const tables = new Set<string>(CORE_FEATURE.tables)
  for (const feature of featureClosure([id])) {
    for (const table of FEATURES[feature].tables) {
      tables.add(table)
    }
  }
  return [...tables].sort()
}

async function tableNames(driver: SqlDriver): Promise<string[]> {
  const rows = await driver.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'payvora_%' ORDER BY name")
  return rows.map((row) => row.name)
}

test('each feature migrates only its tables and the tables of its requirements', async () => {
  for (const id of FEATURE_IDS) {
    const driver = await openDriver('sqlite::memory:')
    const store = new PayvoraStore(driver)
    await store.migrateSelection([id])
    assert.deepEqual(await tableNames(driver), expectedTables(id), id)
    await store.close()
  }
})

test('subscriptions do not create credit tables, and agent payments do not require an order table', async () => {
  const subscriptions = expectedTables('subscriptions')
  assert.equal(subscriptions.includes('payvora_plans'), true)
  assert.equal(subscriptions.includes('payvora_credit_lots'), false)
  const agent = expectedTables('agent-payments')
  assert.equal(agent.includes('payvora_challenges'), true)
  assert.equal(agent.includes('payvora_plans'), true)
  assert.equal(agent.includes('payvora_orders'), false)
  assert.equal(agent.includes('payvora_purchases'), false)
})

test('a version 3 sqlite database is adopted without rewriting rows', async () => {
  const driver = await openDriver('sqlite::memory:')
  await driver.exec(schemaSql('sqlite'))
  await driver.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [3, '2026-01-01T00:00:00.000Z'])
  await driver.run(
    'INSERT INTO payvora_audit_logs (id, account_id, actor_type, action, payload_json, created_at) VALUES (?, NULL, NULL, ?, ?, ?)',
    ['audit_keep', 'adopt', '{"keep":true}', '2026-01-01T00:00:00.000Z'],
  )
  const store = new PayvoraStore(driver)
  await store.migrate()
  const kept = await driver.get<{ payload_json: string; created_at: string }>('SELECT payload_json, created_at FROM payvora_audit_logs WHERE id = ?', ['audit_keep'])
  assert.equal(kept?.payload_json, '{"keep":true}')
  assert.equal(kept?.created_at, '2026-01-01T00:00:00.000Z')
  const versions = await driver.all<{ version: number }>('SELECT version FROM payvora_schema_migrations ORDER BY version')
  assert.deepEqual(versions.map((row) => Number(row.version)), [3])
  const report = await store.migrationReport()
  assert.equal(report.migrated, true)
  assert.equal(report.features.length, FEATURE_IDS.length + 1)
  assert.equal(report.pending.length, 0)
  const enabled = await driver.get<{ activation_status: string }>('SELECT activation_status FROM payvora_features WHERE feature = ?', ['core'])
  assert.equal(enabled?.activation_status, 'complete')
  const applied = await driver.get<{ applied_at: string }>('SELECT applied_at FROM payvora_migrations WHERE feature = ?', ['core'])
  await store.migrate()
  const appliedAgain = await driver.get<{ applied_at: string }>('SELECT applied_at FROM payvora_migrations WHERE feature = ?', ['core'])
  assert.equal(appliedAgain?.applied_at, applied?.applied_at)
  const count = await driver.get<{ total: number }>('SELECT COUNT(*) AS total FROM payvora_migrations')
  assert.equal(Number(count?.total), FEATURE_IDS.length + 1)
  const keptAgain = await driver.get<{ payload_json: string }>('SELECT payload_json FROM payvora_audit_logs WHERE id = ?', ['audit_keep'])
  assert.equal(keptAgain?.payload_json, '{"keep":true}')
  await store.close()
})

async function schemaVersion(driver: SqlDriver): Promise<number> {
  try {
    const row = await driver.get<{ version: number }>('SELECT version FROM payvora_schema_migrations ORDER BY version DESC LIMIT 1')
    return row ? Number(row.version) : 0
  } catch {
    return 0
  }
}

async function adoptLive(url: string): Promise<void> {
  const driver = await openDriver(url)
  const store = new PayvoraStore(driver)
  const id = `adopt-${Date.now()}-${Math.random().toString(16).slice(2)}`
  try {
    await driver.exec(schemaSql(driver.dialect))
    if (await schemaVersion(driver) < 3) {
      await driver.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [3, '2026-01-01T00:00:00.000Z'])
    }
    const before = await schemaVersion(driver)
    await driver.run(
      'INSERT INTO payvora_audit_logs (id, account_id, actor_type, action, payload_json, created_at) VALUES (?, NULL, NULL, ?, ?, ?)',
      [id, 'adopt', '{"keep":true}', '2026-01-01T00:00:00.000Z'],
    )
    await store.migrate()
    const kept = await driver.get<{ payload_json: string }>('SELECT payload_json FROM payvora_audit_logs WHERE id = ?', [id])
    assert.equal(kept?.payload_json, '{"keep":true}')
    assert.equal(await schemaVersion(driver), before)
    const report = await store.migrationReport()
    assert.equal(report.migrated, true)
  } finally {
    await driver.run('DELETE FROM payvora_audit_logs WHERE id = ?', [id]).catch(() => undefined)
    await store.close()
  }
}

test('postgres and mysql adopt a version 3 database when those urls are set', async () => {
  if (process.env.PAYVORA_POSTGRES_URL) {
    await adoptLive(process.env.PAYVORA_POSTGRES_URL)
  }
  if (process.env.PAYVORA_MYSQL_URL) {
    await adoptLive(process.env.PAYVORA_MYSQL_URL)
  }
})
