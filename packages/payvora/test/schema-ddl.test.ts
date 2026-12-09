// Feature coverage: sqliteMetadata postgresPlaceholderSql mysqlSchemaSql
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { openDriver } from '../dist/storage/driver.js'
import { schemaSql } from '../dist/storage/schema.js'
import { PayvoraStore } from '../dist/storage/store.js'

const SCHEMA_SQL_SHA256 = {
  sqlite: '683b2d72930d1bfd5dff2d7157751cf1aa77127ba7cefe77acc54860a56086ad',
  postgres: 'f5343621bb510deaf6a5ee547c9dc2f009c7bce416837dd88551b4c1edd0f211',
  mysql: 'e196af858c9153a4125786ea601bd827a049bddb6c202ab9d90dd59fd48179bd',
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
