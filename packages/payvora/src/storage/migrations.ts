import { CORE_FEATURE, FEATURES, type FeatureId } from '../features/registry.js'
import type { SqlDriver } from './driver.js'
import {
  BASELINE_VERSION,
  BOOKKEEPING_TABLES,
  REQUIRED_SCHEMA_VERSION,
  baselineChecksum,
  baselineSql,
  bookkeepingSql,
  isPayvoraTable,
  legacyColumns,
  legacyIndexNames,
  migrationOrder,
} from './baselines.js'

export interface MigrationHost {
  db: SqlDriver
  migrated: boolean
  iso(): string
  schemaVersion(): Promise<number>
}

export interface FeatureMigrationState {
  feature: string
  version: number | null
  applied: boolean
}

export interface FeatureMigrationReport {
  migrated: boolean
  features: FeatureMigrationState[]
  pending: string[]
}

const ACTIVATION_STATUS = 'complete'

function expectedFeatures(selected: readonly FeatureId[]): string[] {
  return ['core', ...selected]
}

function ownedTables(feature: string): readonly string[] {
  const tables = feature === 'core' ? CORE_FEATURE.tables : FEATURES[feature as FeatureId].tables
  return tables.filter((table) => !(BOOKKEEPING_TABLES as readonly string[]).includes(table))
}

function rowText(row: Record<string, unknown>, key: string): string {
  const found = Object.entries(row).find(([name]) => name.toLowerCase() === key)
  return found ? String(found[1]) : ''
}

async function columnSet(db: SqlDriver, table: string): Promise<Set<string> | null> {
  if (!isPayvoraTable(table)) {
    return null
  }
  try {
    const rows = db.dialect === 'sqlite'
      ? await db.all<Record<string, unknown>>(`PRAGMA table_info(${table})`)
      : db.dialect === 'postgres'
        ? await db.all<Record<string, unknown>>(
          'SELECT column_name AS name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ?',
          [table],
        )
        : await db.all<Record<string, unknown>>(
          'SELECT column_name AS name FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ?',
          [table],
        )
    if (rows.length === 0) {
      return null
    }
    return new Set(rows.map((row) => rowText(row, 'name').toLowerCase()).filter((name) => name.length > 0))
  } catch {
    return null
  }
}

async function indexNames(db: SqlDriver): Promise<Set<string>> {
  const rows = db.dialect === 'sqlite'
    ? await db.all<Record<string, unknown>>("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_payvora_%'")
    : db.dialect === 'postgres'
      ? await db.all<Record<string, unknown>>("SELECT indexname AS name FROM pg_indexes WHERE schemaname = current_schema() AND indexname LIKE 'idx_payvora_%'")
      : await db.all<Record<string, unknown>>("SELECT DISTINCT index_name AS name FROM information_schema.statistics WHERE table_schema = DATABASE() AND index_name LIKE 'idx_payvora_%'")
  return new Set(rows.map((row) => rowText(row, 'name')).filter((name) => name.length > 0))
}

async function legacyDdlMatches(db: SqlDriver): Promise<boolean> {
  for (const [table, columns] of legacyColumns()) {
    const live = await columnSet(db, table)
    if (!live || live.size !== columns.length) {
      return false
    }
    for (const column of columns) {
      if (!live.has(column)) {
        return false
      }
    }
  }
  const liveIndexes = await indexNames(db)
  for (const name of legacyIndexNames()) {
    if (!liveIndexes.has(name)) {
      return false
    }
  }
  return true
}

async function existingTables(db: SqlDriver): Promise<Set<string>> {
  const rows = db.dialect === 'sqlite'
    ? await db.all<Record<string, unknown>>("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'payvora_%'")
    : db.dialect === 'postgres'
      ? await db.all<Record<string, unknown>>("SELECT tablename AS name FROM pg_tables WHERE schemaname = current_schema() AND tablename LIKE 'payvora_%'")
      : await db.all<Record<string, unknown>>("SELECT table_name AS name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name LIKE 'payvora_%'")
  return new Set(rows.map((row) => rowText(row, 'name')).filter((name) => name.length > 0))
}

export async function readMigrationStatus(db: SqlDriver, selected: readonly FeatureId[] | 'all' = 'all'): Promise<FeatureMigrationReport> {
  const order = expectedFeatures(migrationOrder(selected))
  let recorded = new Map<string, number>()
  try {
    const rows = await db.all<{ feature: string; version: number }>('SELECT feature, version FROM payvora_migrations')
    recorded = new Map(rows.map((row) => [String(row.feature), Number(row.version)]))
  } catch {
    recorded = new Map()
  }
  const features = order.map((feature) => {
    const version = recorded.get(feature)
    return { feature, version: version ?? null, applied: version !== undefined }
  })
  const pending = features.filter((feature) => !feature.applied).map((feature) => feature.feature)
  return { migrated: pending.length === 0, features, pending }
}

async function recordFeature(host: MigrationHost, feature: string): Promise<void> {
  const at = host.iso()
  const checksum = baselineChecksum(feature, host.db.dialect)
  const migration = await host.db.get<{ feature: string }>('SELECT feature FROM payvora_migrations WHERE feature = ?', [feature])
  if (!migration) {
    await host.db.run(
      'INSERT INTO payvora_migrations (feature, version, checksum, applied_at) VALUES (?, ?, ?, ?)',
      [feature, BASELINE_VERSION, checksum, at],
    )
  }
  const enabled = await host.db.get<{ feature: string }>('SELECT feature FROM payvora_features WHERE feature = ?', [feature])
  if (!enabled) {
    await host.db.run(
      'INSERT INTO payvora_features (feature, enabled_at, activation_status) VALUES (?, ?, ?)',
      [feature, at, ACTIVATION_STATUS],
    )
  }
}

async function applyFeature(host: MigrationHost, feature: string): Promise<void> {
  let recorded: { feature: string } | undefined
  try {
    recorded = await host.db.get<{ feature: string }>('SELECT feature FROM payvora_migrations WHERE feature = ?', [feature])
  } catch {
    recorded = undefined
  }
  if (!recorded) {
    const sql = baselineSql(feature, host.db.dialect)
    if (sql.length > 0) {
      await host.db.exec(sql)
    }
  }
  await recordFeature(host, feature)
}

async function adopt(host: MigrationHost): Promise<void> {
  await host.db.exec(bookkeepingSql(host.db.dialect))
  const present = await existingTables(host.db)
  const features = expectedFeatures(migrationOrder('all')).filter((feature) => ownedTables(feature).every((table) => present.has(table)))
  for (const feature of features) {
    await recordFeature(host, feature)
  }
}

export async function runMigrations(host: MigrationHost, features: readonly FeatureId[] | 'all' = 'all'): Promise<void> {
  const version = await host.schemaVersion()
  if (version === REQUIRED_SCHEMA_VERSION && await legacyDdlMatches(host.db)) {
    await adopt(host)
  } else {
    const selected = migrationOrder(features)
    await applyFeature(host, 'core')
    for (const feature of selected) {
      await applyFeature(host, feature)
    }
  }
  const status = await readMigrationStatus(host.db, features)
  host.migrated = status.migrated
}
