import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  CORE_FEATURE,
  FEATURE_IDS,
  FEATURE_PRESETS,
  FEATURES,
  FeatureSelectionError,
  resolveFeatureSelection,
} from '../dist/features/registry.js'
import type { FeatureId } from '../dist/features/registry.js'
import { repoRoot } from './repo-root.js'

const root = repoRoot(fileURLToPath(new URL('.', import.meta.url)))
const FUTURE_TABLES = ['payvora_features', 'payvora_migrations']

function selection(input: string | readonly string[]): FeatureId[] {
  return resolveFeatureSelection(input)
}

function ownedIds(read: (owner: string) => readonly string[]): Map<string, string> {
  const found = new Map<string, string>()
  const add = (owner: string, ids: readonly string[]) => {
    for (const id of ids) {
      const previous = found.get(id)
      if (previous) {
        assert.fail(`${id} is owned by ${previous} and ${owner}`)
      }
      found.set(id, owner)
    }
  }
  add('core', read('core'))
  for (const id of FEATURE_IDS) {
    add(id, read(id))
  }
  return found
}

function surface(owner: string, key: 'tables' | 'routes' | 'webhookEvents' | 'tasks' | 'config' | 'env' | 'capabilities'): readonly string[] {
  if (owner === 'core') {
    return CORE_FEATURE[key]
  }
  return FEATURES[owner as FeatureId][key]
}

test('the feature graph has no cycle', () => {
  const visiting = new Set<FeatureId>()
  const visited = new Set<FeatureId>()
  const visit = (id: FeatureId) => {
    if (visited.has(id)) {
      return
    }
    if (visiting.has(id)) {
      assert.fail(`${id} is part of a requirement cycle`)
    }
    visiting.add(id)
    const feature = FEATURES[id]
    assert.equal((feature.requires.all as readonly FeatureId[]).includes(id), false)
    assert.equal((feature.requires.any as readonly FeatureId[]).includes(id), false)
    for (const required of [...feature.requires.all, ...feature.requires.any]) {
      visit(required)
    }
    visiting.delete(id)
    visited.add(id)
  }
  for (const id of FEATURE_IDS) {
    visit(id)
  }
  assert.equal(visited.size, FEATURE_IDS.length)
  assert.deepEqual(FEATURES.subscriptions.requires.all, ['catalog'])
  assert.deepEqual(FEATURES.subscriptions.requires.any, [])
  assert.equal(FEATURES.subscriptions.requires.all.includes('credits'), false)
  assert.deepEqual(FEATURES['agent-payments'].requires, {
    all: ['catalog'],
    any: ['guest-orders', 'account-purchases'],
  })
  assert.equal(FEATURE_IDS.includes('core' as FeatureId), false)
})

test('every current table has exactly one owner', () => {
  const schema = readFileSync(join(root, 'packages/payvora/src/storage/schema.ts'), 'utf8')
  const current = [...schema.matchAll(/CREATE TABLE IF NOT EXISTS (payvora_[a-z0-9_]+)/g)].map((match) => match[1] ?? '')
  assert.equal(new Set(current).size, current.length)
  const owners = ownedIds((owner) => surface(owner, 'tables'))
  for (const table of current) {
    assert.equal(owners.get(table) !== undefined, true, `${table} has no owner`)
  }
  for (const [table, owner] of owners) {
    if (FUTURE_TABLES.includes(table)) {
      assert.equal(owner, 'core')
      assert.equal(current.includes(table), false)
      continue
    }
    assert.equal(current.includes(table), true, `${table} is not a current table`)
  }
  assert.equal(owners.size, current.length + FUTURE_TABLES.length)
})

test('presets expand to known feature ids', () => {
  assert.deepEqual(Object.keys(FEATURE_PRESETS), ['all', 'credits-only', 'saas', 'saas-credits', 'paid-api'])
  assert.deepEqual(selection('all'), [...FEATURE_IDS])
  assert.deepEqual(selection('credits-only'), ['credits'])
  assert.deepEqual(selection('saas'), ['catalog', 'subscriptions', 'account-purchases', 'discounts'])
  assert.deepEqual(selection(['saas-credits']), ['catalog', 'credits', 'subscriptions', 'account-purchases', 'discounts'])
  assert.deepEqual(selection('paid-api'), ['catalog', 'guest-orders', 'agent-payments'])
  assert.deepEqual(selection(' saas , credits-only '), selection('saas-credits'))
  assert.deepEqual(selection(['credits', 'credits']), ['credits'])
  assert.deepEqual(selection([]), [])
  for (const id of selection('all')) {
    assert.equal(FEATURE_IDS.includes(id), true)
  }
})

test('agent-payments requires guest-orders or account-purchases', () => {
  assert.throws(
    () => selection(['catalog', 'agent-payments']),
    (error: unknown) => {
      assert.ok(error instanceof FeatureSelectionError)
      assert.equal(error.code, 'FEATURE_DEPENDENCY_MISSING')
      assert.equal(
        error.message,
        `"agent-payments" requires "guest-orders" or "account-purchases". Set PAYVORA_FEATURES=…,guest-orders,agent-payments or add 'guest-orders' to features.`,
      )
      return true
    },
  )
  assert.deepEqual(selection(['catalog', 'guest-orders', 'agent-payments']), ['catalog', 'guest-orders', 'agent-payments'])
  assert.deepEqual(selection(['catalog', 'account-purchases', 'agent-payments']), [
    'catalog',
    'account-purchases',
    'agent-payments',
  ])
  assert.throws(
    () => selection(['trials']),
    (error: unknown) => {
      assert.ok(error instanceof FeatureSelectionError)
      assert.equal(
        error.message,
        `"trials" requires "subscriptions". Set PAYVORA_FEATURES=…,subscriptions,trials or add 'subscriptions' to features.`,
      )
      return true
    },
  )
})

test('an unknown feature id suggests the closest known id', () => {
  assert.throws(
    () => selection('credts'),
    (error: unknown) => {
      assert.ok(error instanceof FeatureSelectionError)
      assert.equal(error.code, 'UNKNOWN_FEATURE')
      assert.match(error.message, /Did you mean "credits"/)
      return true
    },
  )
  assert.throws(
    () => selection('saas-credit'),
    (error: unknown) => {
      assert.ok(error instanceof FeatureSelectionError)
      assert.match(error.message, /Did you mean "saas-credits"/)
      return true
    },
  )
})

test('registry owners match the feature map and capability flags', () => {
  const map = JSON.parse(readFileSync(join(root, 'docs/internal/feature-map.json'), 'utf8')) as {
    tables: { id: string; owner: string }[]
    routes: { id: string; owner: string }[]
    webhooks: { id: string; owner: string }[]
    tasks: { id: string; owner: string }[]
    configKeys: { id: string; owner: string }[]
    env: { id: string; owner: string }[]
  }
  const capabilities = JSON.parse(readFileSync(join(root, 'packages/payvora/capabilities.json'), 'utf8')) as {
    features: Record<string, string>
  }
  const compare = (items: { id: string; owner: string }[], key: 'tables' | 'routes' | 'webhookEvents' | 'tasks' | 'config' | 'env') => {
    const expected = new Map<string, string>()
    for (const item of items) {
      if (item.owner === 'rejected') {
        continue
      }
      expected.set(item.id, item.owner)
    }
    const actual = ownedIds((owner) => surface(owner, key).filter((id) => !FUTURE_TABLES.includes(id)))
    assert.deepEqual([...actual.keys()].sort(), [...expected.keys()].sort())
    for (const [id, owner] of expected) {
      assert.equal(actual.get(id), owner, `${id} owner`)
    }
  }
  compare(map.tables, 'tables')
  compare(map.routes, 'routes')
  compare(map.webhooks, 'webhookEvents')
  compare(map.tasks, 'tasks')
  compare(map.configKeys, 'config')
  compare(map.env, 'env')
  const flags = ownedIds((owner) => surface(owner, 'capabilities'))
  assert.deepEqual([...flags.keys()].sort(), Object.keys(capabilities.features).sort())
})
