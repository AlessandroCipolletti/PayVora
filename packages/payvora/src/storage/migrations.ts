import { schemaSql } from './schema.js'
import type { SqlDriver } from './driver.js'

export interface MigrationHost {
  db: SqlDriver
  migrated: boolean
  iso(): string
  schemaVersion(): Promise<number>
}

const TAX_COLUMNS: Array<[string, string]> = [
  ['payvora_plans', 'tax_code'],
  ['payvora_plan_prices', 'tax_behavior'],
  ['payvora_plan_overage_prices', 'tax_behavior'],
  ['payvora_custom_contracts', 'tax_behavior'],
  ['payvora_credit_packages', 'tax_code'],
  ['payvora_credit_packages', 'tax_behavior'],
  ['payvora_one_time_prices', 'tax_code'],
  ['payvora_one_time_prices', 'tax_behavior'],
  ['payvora_credit_package_prices', 'tax_behavior'],
  ['payvora_one_time_amounts', 'tax_behavior'],
  ['payvora_plan_topup_prices', 'tax_behavior'],
  ['payvora_addons', 'tax_code'],
  ['payvora_addons', 'tax_behavior'],
  ['payvora_catalog_entries', 'tax_code'],
]

async function addColumn(host: MigrationHost, table: string, column: string): Promise<void> {
  try {
    await host.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT`)
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (!/duplicate column|already exists/i.test(message)) {
      throw error
    }
  }
}

export async function runMigrations(host: MigrationHost): Promise<void> {
  await host.db.exec(schemaSql(host.db.dialect))
  let version = await host.schemaVersion()
  if (version < 1) {
    await host.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [1, host.iso()])
    version = 1
  }
  if (version < 2) {
    for (const [table, column] of TAX_COLUMNS) {
      await addColumn(host, table, column)
    }
    await host.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [2, host.iso()])
  }
  host.migrated = true
}
