// Feature coverage: concurrentSqlTransactions
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createPayvora } from '../dist/server/index.js'
import { openDriver, type SqlDriver } from '../dist/storage/driver.js'

export async function assertConcurrentTransactionsCommit(driver: SqlDriver): Promise<void> {
  await driver.exec('CREATE TABLE payvora_tx_probe (id TEXT PRIMARY KEY)')
  let releaseFirst: () => void = () => undefined
  const release = new Promise<void>((resolve) => {
    releaseFirst = resolve
  })
  let markEntered: () => void = () => undefined
  const entered = new Promise<void>((resolve) => {
    markEntered = resolve
  })
  const first = driver.transaction(async () => {
    await driver.run('INSERT INTO payvora_tx_probe (id) VALUES (?)', ['a'])
    markEntered()
    await release
    throw new Error('first transaction failed')
  })
  await entered
  const second = driver.transaction(async () => {
    await driver.run('INSERT INTO payvora_tx_probe (id) VALUES (?)', ['b'])
  })
  releaseFirst()
  await assert.rejects(first)
  await second
  const kept = await driver.get<{ id: string }>('SELECT id FROM payvora_tx_probe WHERE id = ?', ['b'])
  assert.equal(kept?.id, 'b')
  const rolledBack = await driver.get<{ id: string }>('SELECT id FROM payvora_tx_probe WHERE id = ?', ['a'])
  assert.equal(rolledBack, undefined)
}

test('concurrent sqlite transactions commit independently', async () => {
  const driver = await openDriver('sqlite::memory:')
  try {
    await assertConcurrentTransactionsCommit(driver)
  } finally {
    await driver.close()
  }
})

test('sqlite uses better-sqlite3 by default and can force the node fallback', async () => {
  const memory = await openDriver('sqlite::memory:')
  try {
    assert.equal(memory.sqliteImplementation, 'better-sqlite3')
    await memory.exec('CREATE TABLE payvora_tx_probe (id INTEGER PRIMARY KEY, flag INTEGER)')
    await memory.run('INSERT INTO payvora_tx_probe (flag) VALUES (?)', [true])
    const row = await memory.get<{ flag: number }>('SELECT flag FROM payvora_tx_probe')
    assert.equal(row?.flag, 1)
    const mode = await memory.get<{ journal_mode: string }>('PRAGMA journal_mode')
    assert.equal(mode?.journal_mode, 'memory')
  } finally {
    await memory.close()
  }

  const dir = mkdtempSync(path.join(tmpdir(), 'payvora-sqlite-'))
  const file = await openDriver(`sqlite:${dir}/payvora.sqlite`)
  try {
    const mode = await file.get<{ journal_mode: string }>('PRAGMA journal_mode')
    assert.equal(mode?.journal_mode, 'wal')
  } finally {
    await file.close()
    rmSync(dir, { recursive: true, force: true })
  }

  const fallback = await openDriver('sqlite::memory:', { sqlite: 'node:sqlite' })
  try {
    assert.equal(fallback.sqliteImplementation, 'node:sqlite')
  } finally {
    await fallback.close()
  }

  const warned = createPayvora({
    storage: { databaseUrl: 'sqlite::memory:', sqlite: 'node:sqlite' },
    features: 'all',
    featureEnv: null,
    autoMigrate: true,
    stripe: { mode: 'fake', secretKey: 'sk_test_fake', webhookSecret: 'whsec_test', channels: ['checkout'] },
  })
  await warned.migrate()
  const report = await warned.doctor()
  const check = report.checks.find((item: { id: string }) => item.id === 'sqlite_driver')
  assert.equal(check?.level, 'warn')
  assert.equal(check?.detail, 'node:sqlite')
  await warned.close()

  const current = createPayvora({
    storage: { databaseUrl: 'sqlite::memory:' },
    features: 'all',
    featureEnv: null,
    autoMigrate: true,
    stripe: { mode: 'fake', secretKey: 'sk_test_fake', webhookSecret: 'whsec_test', channels: ['checkout'] },
  })
  await current.migrate()
  const healthy = await current.doctor()
  const driverCheck = healthy.checks.find((item: { id: string }) => item.id === 'sqlite_driver')
  assert.equal(driverCheck?.level, 'pass')
  assert.equal(driverCheck?.detail, 'better-sqlite3')
  await current.close()
})

test('separate sqlite drivers do not share a transaction context', async () => {
  const first = await openDriver('sqlite::memory:')
  const second = await openDriver('sqlite::memory:')
  try {
    await first.exec('CREATE TABLE payvora_tx_probe (id TEXT PRIMARY KEY)')
    await second.exec('CREATE TABLE payvora_tx_probe (id TEXT PRIMARY KEY)')
    await first.transaction(async () => {
      await first.run('INSERT INTO payvora_tx_probe (id) VALUES (?)', ['a'])
      await assert.rejects(() =>
        second.transaction(async () => {
          await second.run('INSERT INTO payvora_tx_probe (id) VALUES (?)', ['b'])
          throw new Error('second failed')
        }),
      )
    })
    assert.equal((await first.get<{ id: string }>('SELECT id FROM payvora_tx_probe WHERE id = ?', ['a']))?.id, 'a')
    assert.equal(await second.get<{ id: string }>('SELECT id FROM payvora_tx_probe WHERE id = ?', ['b']), undefined)
  } finally {
    await first.close()
    await second.close()
  }
})

test('a nested sqlite transaction commits with its parent', async () => {
  const driver = await openDriver('sqlite::memory:')
  try {
    await driver.exec('CREATE TABLE payvora_tx_probe (id TEXT PRIMARY KEY)')
    await driver.transaction(async () => {
      await driver.run('INSERT INTO payvora_tx_probe (id) VALUES (?)', ['outer'])
      await driver.transaction(async () => {
        await driver.run('INSERT INTO payvora_tx_probe (id) VALUES (?)', ['inner'])
      })
    })
    const rows = await driver.all<{ id: string }>('SELECT id FROM payvora_tx_probe ORDER BY id')
    assert.deepEqual(rows.map((row) => row.id), ['inner', 'outer'])
  } finally {
    await driver.close()
  }
})
