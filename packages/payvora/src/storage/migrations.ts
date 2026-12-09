import { schemaSql } from './schema.js'
import type { SqlDriver } from './driver.js'

export interface MigrationHost {
  db: SqlDriver
  migrated: boolean
  iso(): string
  schemaVersion(): Promise<number>
}

export async function runMigrations(host: MigrationHost): Promise<void> {
  await host.db.exec(schemaSql(host.db.dialect))
  const version = await host.schemaVersion()
  if (version < 1) {
    await host.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [1, host.iso()])
  }
  host.migrated = true
}
