// Feature coverage: sqliteMetadata postgresPlaceholderSql mysqlSchemaSql
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { openDriver } from '../dist/storage/driver.js'
import { schemaSql } from '../dist/storage/schema.js'
import { PayvoraStore } from '../dist/storage/store.js'

const SCHEMA_SQL_SHA256 = {
  sqlite: '3a38ef3ef77876ff62d7b6b8a8165fab39c9b5fec29994c9355466152a4e9019',
  postgres: 'deaa7d3119cae755ea21fb8b1d216bd8c7b6f81e181a923937e12a0727f0a7da',
  mysql: '46c06af7985edc4d6a84993452c8872c460ba4f8ba0106810fd58b14f7287052',
}

const SQLITE_MASTER_SHA256 = '4acb2f29aa6ddb2f8c3ac05d986e6f086fb22e9f0390a54dcad5f5badbd7ba70'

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
