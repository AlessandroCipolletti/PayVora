import assert from 'node:assert/strict'
import test from 'node:test'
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
