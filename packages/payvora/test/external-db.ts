import { openDriver } from '../dist/storage/driver.js'
import { schemaSql } from '../dist/storage/schema.js'
import { PayvoraStore } from '../dist/storage/store.js'

export function externalDatabaseUrls(): string[] {
  const postgres = process.env.PAYVORA_POSTGRES_URL
  const mysql = process.env.PAYVORA_MYSQL_URL
  if (process.env.PAYVORA_REQUIRE_EXTERNAL_DB === '1') {
    if (!postgres) {
      throw new Error('PAYVORA_POSTGRES_URL is required')
    }
    if (!mysql) {
      throw new Error('PAYVORA_MYSQL_URL is required')
    }
  }
  return [postgres, mysql].filter((url): url is string => Boolean(url))
}

export async function withIsolatedDatabase(baseUrl: string, run: (url: string) => Promise<void>): Promise<void> {
  const name = `payvora_${Date.now().toString(36)}_${Math.random().toString(16).slice(2, 10)}`
  const admin = await openDriver(baseUrl)
  try {
    await admin.exec(`CREATE DATABASE ${name}`)
  } finally {
    await admin.close()
  }
  try {
    await run(replaceDatabaseName(baseUrl, name))
  } finally {
    const cleanup = await openDriver(baseUrl)
    try {
      await cleanup.exec(`DROP DATABASE IF EXISTS ${name}`)
    } finally {
      await cleanup.close()
    }
  }
}

export async function adoptVersion3(url: string): Promise<void> {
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
    if (kept?.payload_json !== '{"keep":true}') {
      throw new Error('Adopt rewrote an existing audit row')
    }
    if (await schemaVersion(driver) !== before) {
      throw new Error('Adopt changed the schema version')
    }
    const report = await store.migrationReport()
    if (!report.migrated) {
      throw new Error('Adopt did not report the database as migrated')
    }
  } finally {
    await driver.run('DELETE FROM payvora_audit_logs WHERE id = ?', [id]).catch(() => undefined)
    await store.close()
  }
}

async function schemaVersion(driver: Awaited<ReturnType<typeof openDriver>>): Promise<number> {
  try {
    const row = await driver.get<{ version: number }>('SELECT version FROM payvora_schema_migrations ORDER BY version DESC LIMIT 1')
    return row ? Number(row.version) : 0
  } catch {
    return 0
  }
}

function replaceDatabaseName(baseUrl: string, name: string): string {
  const url = new URL(baseUrl)
  url.pathname = `/${name}`
  return url.toString()
}
