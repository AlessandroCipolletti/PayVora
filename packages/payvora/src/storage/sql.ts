import type { SqlDriver } from './driver.js'

export function quoteIdent(db: SqlDriver, name: string): string {
    if (name !== 'interval') return name
    if (db.dialect === 'mysql') return '`interval`'
    if (db.dialect === 'postgres') return '"interval"'
    return name
}

export function jsonText(db: SqlDriver, path: string): string {
    if (db.dialect === 'postgres') return `(metadata_json::json->>'${path}')`
    if (db.dialect === 'mysql') return `JSON_UNQUOTE(JSON_EXTRACT(metadata_json, '$.${path}'))`
    return `json_extract(metadata_json, '$.${path}')`
}

export async function addColumn(db: SqlDriver, table: string, column: string, type: string): Promise<void> {
    try {
      await db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`)
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      if (!/duplicate column|already exists/i.test(message)) throw error
    }
}

export async function ensureIndex(db: SqlDriver, table: string, sql: string): Promise<void> {
    if (db.dialect === 'sqlite') {
      const exists = await db.get<{ ok: number }>('SELECT 1 AS ok FROM sqlite_master WHERE type=\'table\' AND name=?', [table])
      if (!exists) return
    }
    const statement = db.dialect === 'mysql' ? sql.replace(/CREATE INDEX IF NOT EXISTS/g, 'CREATE INDEX') : sql
    try {
      await db.exec(statement)
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      if (!/already exists|duplicate|no such table/i.test(message)) throw error
    }
}

export async function pruneBatch(db: SqlDriver, countSql: string, countParams: unknown[], deleteSql: string, filterParams: unknown[], batchSize: number, dryRun: boolean): Promise<number> {
    const row = await db.get<{ total: number | string | null }>(countSql, countParams)
    const total = Number(row?.total ?? 0)
    if (dryRun || total === 0) return total
    let deleted = 0
    while (deleted < total) {
      const result = await db.run(deleteSql, [...filterParams, batchSize])
      if (!result.changes) break
      deleted += result.changes
    }
    return deleted
}
