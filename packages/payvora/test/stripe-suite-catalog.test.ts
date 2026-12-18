import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { FEATURE_IDS } from '../dist/features/registry.js'
import { repoRoot } from './repo-root.js'
import {
  featureMatrix,
  methodMatrix,
  REVALIDATE_ITEMS,
  readScenarios,
  registryWebhookEvents,
  revalidateGaps,
  skippedMatrix,
  stripePortMethods,
  stripeTestModeMap,
  uncoveredFeatures,
  uncoveredMethods,
  webhookGaps,
} from './stripe-suite-matrix.js'

const root = repoRoot(fileURLToPath(new URL('.', import.meta.url)))

test('the stripe suite catalog names real features, capabilities, and Stripe methods', () => {
  const suite = join(root, 'packages/payvora/test-stripe')
  const catalog = readFileSync(join(suite, 'catalog.ts'), 'utf8')
  const scenarios = readScenarios(suite)
  const ids = scenarios.map((scenario) => scenario.id)
  assert.equal(new Set(ids).size, ids.length)
  assert.equal(ids.includes('customer-sync'), true)
  for (const id of ids) {
    assert.equal(catalog.includes(id), true, id)
  }
  const caps = JSON.parse(readFileSync(join(root, 'packages/payvora/capabilities.json'), 'utf8')) as {
    features: Record<string, string>
    selection: { flags: Record<string, string> }
    stripeTestMode: Record<string, string>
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
  assert.deepEqual(uncoveredMethods(scenarios, methods), [])
  assert.deepEqual(uncoveredFeatures(scenarios, features), [])
  const events = registryWebhookEvents(readFileSync(join(root, 'packages/payvora/src/features/registry.ts'), 'utf8'))
  assert.deepEqual(webhookGaps(scenarios, events), [])
  assert.deepEqual(revalidateGaps(scenarios), [])
  assert.deepEqual(caps.stripeTestMode, stripeTestModeMap(scenarios, Object.keys(caps.features)))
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
  assert.match(guide, /--concurrency/)
  assert.match(guide, /8 Stripe scenarios/)
  assert.equal(marked(guide, 'features'), featureMatrix(scenarios))
  assert.equal(marked(guide, 'methods'), methodMatrix(scenarios))
  assert.equal(marked(guide, 'skipped'), skippedMatrix(scenarios))
  const limitations = readFileSync(join(root, 'docs/limitations.md'), 'utf8')
  assert.equal(limitations.includes('There is no automated live Stripe suite'), false)
  assert.equal(limitations.includes('Revalidate with live Stripe'), false)
  assert.match(limitations, /Verified in Stripe test mode/)
  assert.match(limitations, /Still unverified/)
  for (const item of REVALIDATE_ITEMS) {
    for (const id of item.scenarios) {
      assert.equal(limitations.includes(id), true, id)
    }
  }
  const mpp = scenarios.find((scenario) => scenario.id === 'mpp')
  assert.equal(mpp?.skipReason.length ? limitations.includes(mpp.skipReason) : false, true)
})

function marked(text: string, name: string): string {
  const start = `<!-- stripe-matrix:${name}:start -->`
  const end = `<!-- stripe-matrix:${name}:end -->`
  const from = text.indexOf(start)
  const to = text.indexOf(end)
  assert.notEqual(from, -1, name)
  assert.notEqual(to, -1, name)
  return text.slice(from + start.length, to).trim()
}
