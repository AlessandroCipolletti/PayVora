import { PayvoraError } from '../errors.js'

export interface SqlDriver {
  dialect: 'sqlite' | 'postgres'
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

class SqliteDriver implements SqlDriver {
  dialect = 'sqlite' as const
  private depth = 0
  private readonly db: import('node:sqlite').DatabaseSync
  constructor(db: import('node:sqlite').DatabaseSync) {
    this.db = db
    db.exec('PRAGMA foreign_keys = ON')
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
    if (this.depth > 0) {
      this.depth += 1
      try {
        return await fn()
      } finally {
        this.depth -= 1
      }
    }
    this.depth = 1
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = await fn()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    } finally {
      this.depth = 0
    }
  }

  async close(): Promise<void> {
    this.db.close()
  }
}

export function toPg(sql: string): string {
  let index = 0
  return sql.replace(/\?/g, () => `$${++index}`)
}

class PostgresDriver implements SqlDriver {
  dialect = 'postgres' as const
  private depth = 0
  private current: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount: number | null }> ; release?: () => void } | null = null
  private readonly pool: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount: number | null }>; connect: () => Promise<any>; end: () => Promise<void> }

  constructor(pool: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount: number | null }>; connect: () => Promise<any>; end: () => Promise<void> }) {
    this.pool = pool
  }

  private async query(sql: string, params: unknown[] = []): Promise<{ rows: any[]; rowCount: number | null }> {
    const text = toPg(sql)
    if (this.current) return this.current.query(text, clean(params))
    return this.pool.query(text, clean(params))
  }

  async exec(sql: string): Promise<void> {
    const statements = sql.split(';').map((part) => part.trim()).filter(Boolean)
    for (const statement of statements) await this.query(statement)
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
    if (this.depth > 0) {
      this.depth += 1
      try {
        return await fn()
      } finally {
        this.depth -= 1
      }
    }
    const client = await this.pool.connect()
    this.current = client
    this.depth = 1
    try {
      await client.query('BEGIN')
      const result = await fn()
      await client.query('COMMIT')
      return result
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      this.current = null
      this.depth = 0
      client.release()
    }
  }

  async close(): Promise<void> {
    await this.pool.end()
  }
}

export async function openDriver(databaseUrl: string): Promise<SqlDriver> {
  if (isSqliteUrl(databaseUrl)) {
    const sqlite = await import('node:sqlite')
    return new SqliteDriver(new sqlite.DatabaseSync(sqlitePath(databaseUrl)))
  }
  if (databaseUrl.startsWith('postgres://') || databaseUrl.startsWith('postgresql://')) {
    try {
      const importer = new Function('moduleName', 'return import(moduleName)') as (name: string) => Promise<{ Pool: new (config: { connectionString: string }) => any }>
      const pg = await importer('pg')
      return new PostgresDriver(new pg.Pool({ connectionString: databaseUrl }))
    } catch {
      throw new PayvoraError('STORAGE_DRIVER_MISSING')
    }
  }
  throw new PayvoraError('UNSUPPORTED_DATABASE', { databaseUrl: 'redacted' })
}
