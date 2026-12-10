import { createHash } from 'node:crypto'
import { CORE_FEATURE, FEATURE_IDS, FEATURES, type FeatureId } from '../features/registry.js'
import { SCHEMA_SQL, dialectSql, type SchemaDialect } from './schema.js'

export const BASELINE_VERSION = 1
export const REQUIRED_SCHEMA_VERSION = 3
export const BOOKKEEPING_TABLES = ['payvora_migrations', 'payvora_features'] as const

const BOOKKEEPING_SQL = `CREATE TABLE IF NOT EXISTS payvora_migrations (
  feature TEXT NOT NULL,
  version INTEGER NOT NULL,
  checksum TEXT NOT NULL,
  applied_at TEXT NOT NULL,
  PRIMARY KEY (feature, version)
);
CREATE TABLE IF NOT EXISTS payvora_features (
  feature TEXT PRIMARY KEY,
  enabled_at TEXT NOT NULL,
  activation_status TEXT NOT NULL
);
`

const MYSQL_BOOKKEEPING_SQL = `CREATE TABLE IF NOT EXISTS payvora_migrations (
  feature VARCHAR(64) NOT NULL,
  version INTEGER NOT NULL,
  checksum VARCHAR(64) NOT NULL,
  applied_at TEXT NOT NULL,
  PRIMARY KEY (feature, version)
);
CREATE TABLE IF NOT EXISTS payvora_features (
  feature VARCHAR(64) PRIMARY KEY,
  enabled_at TEXT NOT NULL,
  activation_status VARCHAR(32) NOT NULL
);
`

const owners = new Map<string, string>()
for (const table of CORE_FEATURE.tables) {
  owners.set(table, 'core')
}
for (const id of FEATURE_IDS) {
  for (const table of FEATURES[id].tables) {
    if (owners.has(table)) {
      throw new Error(`Table ${table} is owned twice`)
    }
    owners.set(table, id)
  }
}

function sqlChunks(sql: string): string[] {
  const parts = sql.trim().split(';').map((part) => part.trim()).filter((part) => part.length > 0)
  return parts
}

function tableOf(statement: string): string {
  const created = statement.match(/^CREATE TABLE IF NOT EXISTS (payvora_[a-z0-9_]+)/)
  if (created?.[1]) {
    return created[1]
  }
  const indexed = statement.match(/\bON (payvora_[a-z0-9_]+)\s*\(/)
  if (indexed?.[1]) {
    return indexed[1]
  }
  throw new Error(`Cannot assign a baseline for: ${statement.slice(0, 80)}`)
}

const legacyChunks = sqlChunks(SCHEMA_SQL)
const rebuilt = `\n${legacyChunks.join(';\n')};\n`
if (rebuilt !== SCHEMA_SQL) {
  throw new Error('Feature baselines do not rebuild the current schema')
}

const statementsByFeature = new Map<string, string[]>()
for (const chunk of legacyChunks) {
  const table = tableOf(chunk)
  const feature = owners.get(table)
  if (!feature) {
    throw new Error(`Table ${table} has no feature owner`)
  }
  const list = statementsByFeature.get(feature) ?? []
  list.push(chunk)
  statementsByFeature.set(feature, list)
}

function script(statements: readonly string[]): string {
  if (statements.length === 0) {
    return ''
  }
  return `${statements.join(';\n')};\n`
}

export function featureClosure(ids: readonly FeatureId[]): FeatureId[] {
  const selected = new Set<FeatureId>(ids)
  let grew = true
  while (grew) {
    grew = false
    for (const id of [...selected]) {
      for (const required of FEATURES[id].requires.all) {
        if (!selected.has(required)) {
          selected.add(required)
          grew = true
        }
      }
    }
  }
  return FEATURE_IDS.filter((id) => selected.has(id))
}

export function migrationOrder(ids: readonly FeatureId[] | 'all'): FeatureId[] {
  if (ids === 'all') {
    return [...FEATURE_IDS]
  }
  return featureClosure(ids)
}

export function legacyStatements(): readonly string[] {
  return legacyChunks
}

export function statementsFor(feature: string): readonly string[] {
  return statementsByFeature.get(feature) ?? []
}

export function legacyUnionSql(dialect: SchemaDialect): string {
  return dialectSql(rebuilt, dialect)
}

export function bookkeepingSql(dialect: SchemaDialect): string {
  if (dialect === 'mysql') {
    return MYSQL_BOOKKEEPING_SQL
  }
  return BOOKKEEPING_SQL
}

export function baselineSql(feature: string, dialect: SchemaDialect): string {
  const legacy = dialectSql(script(statementsFor(feature)), dialect)
  if (feature !== 'core') {
    return legacy
  }
  return `${legacy}${bookkeepingSql(dialect)}`
}

export function baselineChecksum(feature: string, dialect: SchemaDialect): string {
  return createHash('sha256').update(baselineSql(feature, dialect)).digest('hex')
}

function splitCommas(body: string): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index]
    if (char === '(') {
      depth += 1
    } else if (char === ')') {
      depth -= 1
    } else if (char === ',' && depth === 0) {
      parts.push(body.slice(start, index))
      start = index + 1
    }
  }
  parts.push(body.slice(start))
  return parts
}

function columnNames(statement: string): string[] {
  const open = statement.indexOf('(')
  const close = statement.lastIndexOf(')')
  const body = statement.slice(open + 1, close)
  const names: string[] = []
  for (const part of splitCommas(body)) {
    const trimmed = part.trim()
    if (/^(PRIMARY|UNIQUE|CONSTRAINT|KEY|INDEX|FOREIGN)\b/i.test(trimmed)) {
      continue
    }
    const name = trimmed.split(/\s+/)[0]?.replace(/["`]/g, '').toLowerCase()
    if (name) {
      names.push(name)
    }
  }
  return names
}

const legacyColumnMap = new Map<string, string[]>()
const legacyIndexes: string[] = []
for (const statement of legacyChunks) {
  if (statement.startsWith('CREATE TABLE')) {
    legacyColumnMap.set(tableOf(statement), columnNames(statement))
    continue
  }
  const name = statement.match(/^CREATE INDEX IF NOT EXISTS (idx_payvora_[a-z0-9_]+)/)
  if (name?.[1]) {
    legacyIndexes.push(name[1])
  }
}

export function legacyColumns(): ReadonlyMap<string, readonly string[]> {
  return legacyColumnMap
}

export function legacyIndexNames(): readonly string[] {
  return legacyIndexes
}

export function isPayvoraTable(name: string): boolean {
  return /^payvora_[a-z0-9_]+$/.test(name)
}
