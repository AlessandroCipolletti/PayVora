import { scenarios } from './catalog.js'

const report = scenarios.map((scenario) => ({
  id: scenario.id,
  description: scenario.description,
  features: scenario.features,
  capabilities: scenario.capabilities,
  realStripeMethods: scenario.realStripeMethods,
  revalidates: scenario.revalidates,
  requires: scenario.requires,
  tier: scenario.tier,
  backends: scenario.backends,
  backendsReason: scenario.backendsReason ?? '',
}))
console.log(JSON.stringify(report))
