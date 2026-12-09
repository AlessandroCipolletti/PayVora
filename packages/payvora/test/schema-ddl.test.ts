// Feature coverage: sqliteMetadata postgresPlaceholderSql mysqlSchemaSql
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { openDriver } from '../dist/storage/driver.js'
import { schemaSql } from '../dist/storage/schema.js'
import { PayvoraStore } from '../dist/storage/store.js'

const SCHEMA_SQL_SHA256 = {
  sqlite: '38234982085bd78a05cc635e14a49459cfb9fa79451c9cf5c5958bb2e652c5d5',
  postgres: '3e25f117c4871227a386cb6894dc752b7516d13b613db096dba29a95755b94f6',
  mysql: '7bb846cc1fa42b97be5a9c5cd59731203e4792aa9847ff1cca2c88cc93f91303',
}

const SQLITE_MASTER_SHA256 = '4266400278422f54ede9ec552cda068c951241c075b3f9edda7ab365bd8b5868'

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

test('schema sql and a fresh sqlite migrate keep their ddl hashes', async () => {
  assert.equal(sha256(schemaSql('sqlite')), SCHEMA_SQL_SHA256.sqlite)
  assert.equal(sha256(schemaSql('postgres')), SCHEMA_SQL_SHA256.postgres)
  assert.equal(sha256(schemaSql('mysql')), SCHEMA_SQL_SHA256.mysql)
  const driver = await openDriver('sqlite::memory:')
  const store = new PayvoraStore(driver)
  await store.migrate()
  const rows = await driver.all<{ sql: string }>('SELECT sql FROM sqlite_master WHERE sql IS NOT NULL')
  const sorted = rows.map((row) => row.sql).sort().join('\n')
  assert.equal(sha256(sorted), SQLITE_MASTER_SHA256)
  await driver.close()
})
