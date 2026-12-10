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

const BREAKDOWN_COLUMNS: Array<[string, string, string]> = [
  ['payvora_payment_logs', 'subtotal_minor', 'INTEGER'],
  ['payvora_payment_logs', 'discount_minor', 'INTEGER'],
  ['payvora_payment_logs', 'tax_minor', 'INTEGER'],
  ['payvora_payment_logs', 'total_minor', 'INTEGER'],
  ['payvora_payment_logs', 'tax_behavior', 'TEXT'],
  ['payvora_payment_logs', 'tax_status', 'TEXT'],
  ['payvora_payment_logs', 'tax_estimated', 'INTEGER'],
  ['payvora_payment_logs', 'reporting_total_cents', 'INTEGER'],
  ['payvora_payment_logs', 'reporting_tax_cents', 'INTEGER'],
  ['payvora_orders', 'subtotal_minor', 'INTEGER'],
  ['payvora_orders', 'discount_minor', 'INTEGER'],
  ['payvora_orders', 'tax_minor', 'INTEGER'],
  ['payvora_orders', 'tax_behavior', 'TEXT'],
  ['payvora_orders', 'tax_status', 'TEXT'],
  ['payvora_orders', 'reporting_total_minor', 'INTEGER'],
  ['payvora_orders', 'reporting_tax_minor', 'INTEGER'],
  ['payvora_purchases', 'subtotal_minor', 'INTEGER'],
  ['payvora_purchases', 'discount_minor', 'INTEGER'],
  ['payvora_purchases', 'tax_minor', 'INTEGER'],
  ['payvora_purchases', 'total_minor', 'INTEGER'],
  ['payvora_purchases', 'tax_behavior', 'TEXT'],
  ['payvora_purchases', 'tax_status', 'TEXT'],
  ['payvora_purchases', 'reporting_total_minor', 'INTEGER'],
  ['payvora_purchases', 'reporting_tax_minor', 'INTEGER'],
]

async function addColumn(host: MigrationHost, table: string, column: string, type = 'TEXT'): Promise<void> {
  try {
    await host.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`)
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
    version = 2
  }
  if (version < 3) {
    for (const [table, column, type] of BREAKDOWN_COLUMNS) {
      await addColumn(host, table, column, type)
    }
    await host.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [3, host.iso()])
  }
  host.migrated = true
}
