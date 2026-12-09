import { AsyncLocalStorage } from 'node:async_hooks'
import { PayvoraError } from '../errors.js'

export interface SqlDriver {
  dialect: 'sqlite' | 'postgres' | 'mysql'
  exec(sql: string): Promise<void>
  get<T>(sql: string, params?: unknown[]): Promise<T | undefined>
  all<T>(sql: string, params?: unknown[]): Promise<T[]>
  run(sql: string, params?: unknown[]): Promise<{ changes: number }>
  transaction<T>(fn: () => Promise<T>): Promise<T>
  close(): Promise<void>
}

function clean(params: unknown[] = []): Array<string | number | bigint | null | Uint8Array> {
  return params.map((value) => (value === undefined ? null : value)) as Array<string | number | bigint | null | Uint8Array>
}

export function sqlitePath(databaseUrl: string): string {
  if (databaseUrl === ':memory:' || databaseUrl === 'sqlite::memory:' || databaseUrl === 'sqlite://:memory:') return ':memory:'
  if (databaseUrl.startsWith('sqlite://')) return databaseUrl.slice('sqlite://'.length)
  if (databaseUrl.startsWith('sqlite:')) return databaseUrl.slice('sqlite:'.length)
  return databaseUrl
}

export function isSqliteUrl(databaseUrl: string): boolean {
  return databaseUrl === ':memory:' || databaseUrl.startsWith('sqlite:') || databaseUrl.startsWith('file:') || databaseUrl.endsWith('.sqlite')
}

export function isMysqlUrl(databaseUrl: string): boolean {
  return databaseUrl.startsWith('mysql://') || databaseUrl.startsWith('mariadb://')
}

export function isPostgresUrl(databaseUrl: string): boolean {
  return databaseUrl.startsWith('postgres://') || databaseUrl.startsWith('postgresql://')
}

export function mysqlConnectionUrl(databaseUrl: string): string {
  return databaseUrl.replace(/^mariadb:/i, 'mysql:')
}

function splitStatements(sql: string): string[] {
  const parts: string[] = []
  let quote = false
  let start = 0
  for (let cursor = 0; cursor < sql.length; cursor += 1) {
    const char = sql[cursor]
    if (char === "'") {
      if (quote && sql[cursor + 1] === "'") {
        cursor += 1
        continue
      }
      quote = !quote
    }
    if (char === ';' && !quote) {
      const statement = sql.slice(start, cursor).trim()
      if (statement) parts.push(statement)
      start = cursor + 1
    }
  }
  const tail = sql.slice(start).trim()
  if (tail) parts.push(tail)
  return parts
}

function normalizeRow<T extends Record<string, unknown>>(row: T): T {
  const output: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(row)) {
    if (typeof value === 'bigint') output[key] = Number(value)
    else if (value instanceof Date) output[key] = value.toISOString()
    else output[key] = value
  }
  return output as T
}

function isIgnorableDdlError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /duplicate|already exists/i.test(message)
}

const sqliteTransaction = new AsyncLocalStorage<true>()

class SqliteDriver implements SqlDriver {
  dialect = 'sqlite' as const
  private queue: Promise<void> = Promise.resolve()
  private readonly db: import('node:sqlite').DatabaseSync
  constructor(db: import('node:sqlite').DatabaseSync) {
    this.db = db
    db.exec('PRAGMA foreign_keys = ON')
  }

  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn)
    this.queue = run.then(() => undefined, () => undefined)
    return run
  }

  async exec(sql: string): Promise<void> {
    this.db.exec(sql)
  }

  async get<T>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    return this.db.prepare(sql).get(...clean(params)) as T | undefined
  }

  async all<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    return this.db.prepare(sql).all(...clean(params)) as T[]
  }

  async run(sql: string, params: unknown[] = []): Promise<{ changes: number }> {
    const result = this.db.prepare(sql).run(...clean(params))
    return { changes: Number(result.changes ?? 0) }
  }

  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    if (sqliteTransaction.getStore()) {
      return fn()
    }
    return this.exclusive(() => sqliteTransaction.run(true, async () => {
      this.db.exec('BEGIN IMMEDIATE')
      try {
        const result = await fn()
        this.db.exec('COMMIT')
        return result
      } catch (error) {
        this.db.exec('ROLLBACK')
        throw error
      }
    }))
  }

  async close(): Promise<void> {
    this.db.close()
  }
}

export function toPg(sql: string): string {
  let index = 0
  let quote = false
  let output = ''
  for (let cursor = 0; cursor < sql.length; cursor += 1) {
    const char = sql[cursor]
    if (char === "'") {
      if (quote && sql[cursor + 1] === "'") {
        output += "''"
        cursor += 1
        continue
      }
      quote = !quote
      output += char
      continue
    }
    if (char === '?' && !quote) {
      index += 1
      output += `$${index}`
      continue
    }
    output += char
  }
  return output
}

type PgClient = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount: number | null }>; release?: () => void }

const postgresTransaction = new AsyncLocalStorage<PgClient>()

export class PostgresDriver implements SqlDriver {
  dialect = 'postgres' as const
  private readonly pool: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount: number | null }>; connect: () => Promise<PgClient>; end: () => Promise<void> }

  constructor(pool: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount: number | null }>; connect: () => Promise<PgClient>; end: () => Promise<void> }) {
    this.pool = pool
  }

  private async query(sql: string, params: unknown[] = []): Promise<{ rows: any[]; rowCount: number | null }> {
    const text = toPg(sql)
    const client = postgresTransaction.getStore()
    if (client) return client.query(text, clean(params))
    return this.pool.query(text, clean(params))
  }

  async exec(sql: string): Promise<void> {
    for (const statement of splitStatements(sql)) await this.query(statement)
  }

  async get<T>(sql: string, params?: unknown[]): Promise<T | undefined> {
    const result = await this.query(sql, params)
    return result.rows[0] as T | undefined
  }

  async all<T>(sql: string, params?: unknown[]): Promise<T[]> {
    const result = await this.query(sql, params)
    return result.rows as T[]
  }

  async run(sql: string, params?: unknown[]): Promise<{ changes: number }> {
    const result = await this.query(sql, params)
    return { changes: result.rowCount ?? 0 }
  }

  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    const existing = postgresTransaction.getStore()
    if (existing) return fn()
    const client = await this.pool.connect()
    return postgresTransaction.run(client, async () => {
      try {
        await client.query('BEGIN')
        const result = await fn()
        await client.query('COMMIT')
        return result
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      } finally {
        client.release?.()
      }
    })
  }

  async close(): Promise<void> {
    await this.pool.end()
  }
}

type MysqlQueryable = {
  query: (sql: string, params?: unknown[]) => Promise<[any, any]>
  release?: () => void
}

const mysqlTransaction = new AsyncLocalStorage<MysqlQueryable>()

export class MysqlDriver implements SqlDriver {
  dialect = 'mysql' as const
  private readonly pool: MysqlQueryable & { getConnection: () => Promise<MysqlQueryable>; end: () => Promise<void> }

  constructor(pool: MysqlQueryable & { getConnection: () => Promise<MysqlQueryable>; end: () => Promise<void> }) {
    this.pool = pool
  }

  private active(): MysqlQueryable {
    return mysqlTransaction.getStore() ?? this.pool
  }

  private async queryRows(sql: string, params: unknown[] = []): Promise<any[]> {
    const [rows] = await this.active().query(sql, clean(params))
    if (!Array.isArray(rows)) return []
    return rows.map((row) => normalizeRow(row as Record<string, unknown>))
  }

  async exec(sql: string): Promise<void> {
    for (const statement of splitStatements(sql)) {
      try {
        await this.active().query(statement)
      } catch (error) {
        if (!isIgnorableDdlError(error)) throw error
      }
    }
  }

  async get<T>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    const rows = await this.queryRows(sql, params)
    return rows[0] as T | undefined
  }

  async all<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    return (await this.queryRows(sql, params)) as T[]
  }

  async run(sql: string, params: unknown[] = []): Promise<{ changes: number }> {
    const [result] = await this.active().query(sql, clean(params))
    const changes = result && typeof result === 'object' && 'affectedRows' in result ? Number((result as { affectedRows: number }).affectedRows ?? 0) : 0
    return { changes }
  }

  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    if (mysqlTransaction.getStore()) return fn()
    const connection = await this.pool.getConnection()
    return mysqlTransaction.run(connection, async () => {
      try {
        await connection.query('BEGIN')
        const result = await fn()
        await connection.query('COMMIT')
        return result
      } catch (error) {
        try {
          await connection.query('ROLLBACK')
        } catch {
          // Prefer the original error.
        }
        throw error
      } finally {
        connection.release?.()
      }
    })
  }

  async close(): Promise<void> {
    await this.pool.end()
  }
}

async function loadOptional(moduleName: string): Promise<any> {
  try {
    const importer = new Function('moduleName', 'return import(moduleName)') as (name: string) => Promise<any>
    return await importer(moduleName)
  } catch {
    throw new PayvoraError('STORAGE_DRIVER_MISSING', { module: moduleName })
  }
}

export async function openDriver(databaseUrl: string): Promise<SqlDriver> {
  if (isSqliteUrl(databaseUrl)) {
    const sqlite = await import('node:sqlite')
    return new SqliteDriver(new sqlite.DatabaseSync(sqlitePath(databaseUrl)))
  }
  if (isPostgresUrl(databaseUrl)) {
    const pg = await loadOptional('pg')
    return new PostgresDriver(new pg.Pool({ connectionString: databaseUrl }))
  }
  if (isMysqlUrl(databaseUrl)) {
    const mysql = await loadOptional('mysql2/promise')
    const pool = mysql.createPool(mysqlConnectionUrl(databaseUrl))
    return new MysqlDriver(pool)
  }
  throw new PayvoraError('UNSUPPORTED_DATABASE', { databaseUrl: 'redacted' })
}
