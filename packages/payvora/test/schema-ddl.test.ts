// Feature coverage: sqliteMetadata postgresPlaceholderSql mysqlSchemaSql
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { legacyStatements, legacyUnionSql, statementsFor } from '../dist/storage/baselines.js'
import { FEATURE_IDS } from '../dist/features/registry.js'
import { openDriver } from '../dist/storage/driver.js'
import { schemaSql } from '../dist/storage/schema.js'
import { PayvoraStore } from '../dist/storage/store.js'

const SCHEMA_SQL_SHA256 = {
  sqlite: '3ad3980d84b49e075fb90e30635c14a0670866a4969015686a40a1f3fec220c7',
  postgres: 'c57e790f358168aba6084b0f3fc5ff28a7e050f460562c3536f98b199da0e7ae',
  mysql: '0d546f712b420188e2a6a293248a77d430b35bbea1e3af95f287aadc459be972',
}

const SQLITE_MASTER_SHA256 = 'ec9a53a52da2608ef15d67461814a72512e4374ff8bcbb5c4a2fc54707b2db14'

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

test('schema sql and a fresh sqlite migrate keep their ddl hashes', async () => {
  const owners = new Map<string, string>()
  for (const feature of ['core', ...FEATURE_IDS]) {
    for (const statement of statementsFor(feature)) {
      assert.equal(owners.has(statement), false, statement.slice(0, 60))
      owners.set(statement, feature)
    }
  }
  assert.deepEqual([...owners.keys()].sort(), [...legacyStatements()].sort())
  for (const dialect of ['sqlite', 'postgres', 'mysql'] as const) {
    assert.equal(legacyUnionSql(dialect), schemaSql(dialect))
    assert.equal(sha256(legacyUnionSql(dialect)), SCHEMA_SQL_SHA256[dialect])
  }
  const driver = await openDriver('sqlite::memory:')
  const store = new PayvoraStore(driver)
  await store.migrate()
  const rows = await driver.all<{ name: string; sql: string }>('SELECT name, sql FROM sqlite_master WHERE sql IS NOT NULL')
  const sorted = rows
    .filter((row) => row.name !== 'payvora_migrations' && row.name !== 'payvora_features')
    .map((row) => row.sql)
    .sort()
    .join('\n')
  assert.equal(sha256(sorted), SQLITE_MASTER_SHA256)
  await driver.close()
})
