import type { SqlDriver } from './driver.js'

export function quoteIdent(db: SqlDriver, name: string): string {
    if (name !== 'interval') return name
    if (db.dialect === 'mysql') return '`interval`'
    if (db.dialect === 'postgres') return '"interval"'
    return name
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
