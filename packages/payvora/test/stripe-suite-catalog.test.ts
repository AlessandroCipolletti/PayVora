import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { FEATURE_IDS } from '../dist/features/registry.js'
import { repoRoot } from './repo-root.js'

const root = repoRoot(fileURLToPath(new URL('.', import.meta.url)))

test('the stripe suite catalog names real features, capabilities, and Stripe methods', () => {
  const suite = join(root, 'packages/payvora/test-stripe')
  const catalog = readFileSync(join(suite, 'catalog.ts'), 'utf8')
  const scenarios = readdirSync(join(suite, 'scenarios'))
    .filter((file) => file.endsWith('.ts'))
    .map((file) => readScenario(readFileSync(join(suite, 'scenarios', file), 'utf8')))
  const ids = scenarios.map((scenario) => scenario.id)
  assert.equal(new Set(ids).size, ids.length)
  assert.equal(ids.includes('customer-sync'), true)
  for (const id of ids) {
    assert.equal(catalog.includes(id), true, id)
  }
  const caps = JSON.parse(readFileSync(join(root, 'packages/payvora/capabilities.json'), 'utf8')) as {
    features: Record<string, string>
    selection: { flags: Record<string, string> }
  }
  const capabilities = new Set([...Object.keys(caps.features), ...Object.keys(caps.selection.flags)])
  const features = new Set<string>(['core', ...FEATURE_IDS])
  const methods = stripePortMethods(readFileSync(join(root, 'packages/payvora/src/stripe/types.ts'), 'utf8'))
  const probes = new Set(['tax', 'bank-transfers', 'spt-access', 'mpp-access'])
  for (const scenario of scenarios) {
    for (const feature of scenario.features) {
      assert.equal(features.has(feature), true, feature)
    }
    for (const capability of scenario.capabilities) {
      assert.equal(capabilities.has(capability), true, capability)
    }
    for (const method of scenario.realStripeMethods) {
      assert.equal(methods.has(method), true, method)
    }
    for (const probe of scenario.requires) {
      assert.equal(probes.has(probe), true, probe)
    }
    if (scenario.backends.length < 2) {
      assert.equal(scenario.backendsReason.length > 0, true, scenario.id)
    }
  }
  const checkoutUi = scenarios.filter((scenario) => scenario.tier === 'checkout-ui').map((scenario) => scenario.id).sort()
  assert.deepEqual(checkoutUi, ['ui-3ds', 'ui-credit-pack', 'ui-guest-order', 'ui-one-time', 'ui-subscription-promo', 'ui-subscription-tax', 'ui-subscription-trial'])
  for (const scenario of scenarios.filter((item) => item.tier === 'checkout-ui')) {
    assert.deepEqual(scenario.backends, ['stripe'])
  }
  const guide = readFileSync(join(root, 'docs/agents/stripe-test-mode.md'), 'utf8')
  assert.match(guide, /100 Town Square Place/)
  assert.match(guide, /Jersey City/)
  assert.match(guide, /07310/)
  assert.match(guide, /2026-11-18\.endive/)
  assert.match(guide, /customerTestClock/)
  assert.match(guide, /does not create the Stripe account or store the key/)
  assert.match(guide, /checkout-selectors\.ts/)
  assert.match(guide, /checkout\.stripe\.com/)
})

function readScenario(source: string): { id: string; features: string[]; capabilities: string[]; realStripeMethods: string[]; backends: string[]; backendsReason: string; requires: string[]; tier: string } {
  return {
    id: stringField(source, 'id'),
    features: arrayField(source, 'features'),
    capabilities: arrayField(source, 'capabilities'),
    realStripeMethods: arrayField(source, 'realStripeMethods'),
    backends: arrayField(source, 'backends'),
    backendsReason: stringField(source, 'backendsReason'),
    requires: arrayField(source, 'requires'),
    tier: stringField(source, 'tier'),
  }
}

function stringField(source: string, name: string): string {
  return source.match(new RegExp(`${name}:\\s*'([^']*)'`))?.[1] ?? ''
}

function arrayField(source: string, name: string): string[] {
  const body = source.match(new RegExp(`${name}:\\s*\\[([^\\]]*)\\]`))?.[1] ?? ''
  return [...body.matchAll(/'([^']*)'/g)].map((match) => match[1] ?? '')
}

function stripePortMethods(source: string): Set<string> {
  const start = source.indexOf('export interface StripePort {')
  const end = source.indexOf('\n}', start)
  const body = source.slice(start, end)
  return new Set([...body.matchAll(/\n {2}([A-Za-z]+)\(/g)].map((match) => match[1] ?? ''))
}
