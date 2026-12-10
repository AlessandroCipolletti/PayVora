import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export type ParsedScenario = {
  id: string
  features: string[]
  capabilities: string[]
  realStripeMethods: string[]
  backends: string[]
  backendsReason: string
  requires: string[]
  tier: string
  skipReason: string
  revalidates: string[]
}

export const SPT_METHODS = ['verifySpt', 'confirmSptPayment', 'createSubscriptionFromCharge'] as const

export const NOT_IN_SUITE = 'not exercised by a Stripe test-mode scenario'

export const WEBHOOK_OWNERS: Record<string, readonly string[]> = {
  'checkout.session.completed': ['ui-subscription-tax', 'ui-subscription-promo', 'ui-subscription-trial', 'ui-credit-pack', 'ui-one-time', 'ui-guest-order', 'ui-3ds', 'guest-fulfillment'],
  'payment_intent.*': ['reconcile', 'spt-charges'],
  'charge.dispute.*': ['disputes'],
  'charge.refunded': ['refunds'],
  'invoice.paid': ['subscription-renewal'],
  'invoice.payment_failed': ['dunning'],
  'invoice.marked_uncollectible': ['dunning'],
  'subscription_schedule.completed': ['subscription-downgrade'],
  'subscription_schedule.released': ['subscription-downgrade'],
  'subscription_schedule.canceled': ['subscription-downgrade'],
  'setup_intent.succeeded': ['card-trial'],
  'customer.subscription.updated': ['pause-resume'],
  'customer.subscription.deleted': ['cancel-reactivate'],
  'customer.subscription.trial_will_end': ['native-trial'],
  'setup_intent.setup_failed': ['trial-failures'],
}

export const REVALIDATE_ITEMS: ReadonlyArray<{ id: string; scenarios: readonly string[]; token?: string; methods?: readonly string[] }> = [
  { id: 'spt-granted-token', scenarios: ['spt-charges'], methods: SPT_METHODS },
  { id: 'invoice-charge', scenarios: ['invoice-charge-id'], token: 'invoice-charge' },
  { id: 'mandate_data', scenarios: ['card-trial'], token: 'mandate_data' },
  { id: 'mpp-challenge-receipt', scenarios: ['mpp'] },
  { id: '/v1/tax/settings', scenarios: ['doctor'], token: '/v1/tax/settings' },
  { id: '/v1/tax/registrations', scenarios: ['doctor'], token: '/v1/tax/registrations' },
  { id: 'tax_behavior: unspecified', scenarios: ['tax-fields-on-prices'], token: 'tax_behavior: unspecified' },
  { id: 'enable-tax-on-existing-subscriptions', scenarios: ['tax-enable-existing'], token: 'enable-tax-on-existing-subscriptions' },
]

export function readScenarios(suiteDir: string): ParsedScenario[] {
  return readdirSync(join(suiteDir, 'scenarios'))
    .filter((file) => file.endsWith('.ts'))
    .map((file) => readScenario(readFileSync(join(suiteDir, 'scenarios', file), 'utf8')))
}

export function readScenario(source: string): ParsedScenario {
  return {
    id: stringField(source, 'id'),
    features: arrayField(source, 'features'),
    capabilities: arrayField(source, 'capabilities'),
    realStripeMethods: arrayField(source, 'realStripeMethods'),
    backends: arrayField(source, 'backends'),
    backendsReason: stringField(source, 'backendsReason'),
    requires: arrayField(source, 'requires'),
    tier: stringField(source, 'tier'),
    skipReason: stringField(source, 'skipReason'),
    revalidates: arrayField(source, 'revalidates'),
  }
}

export function stripePortMethods(source: string): Set<string> {
  const start = source.indexOf('export interface StripePort {')
  const end = source.indexOf('\n}', start)
  const body = source.slice(start, end)
  return new Set([...body.matchAll(/\n {2}([A-Za-z]+)\(/g)].map((match) => match[1] ?? ''))
}

export function registryWebhookEvents(source: string): string[] {
  const names: string[] = []
  for (const match of source.matchAll(/webhookEvents:\s*\[([^\]]*)\]/g)) {
    names.push(...[...(match[1] ?? '').matchAll(/'([^']+)'/g)].map((item) => item[1] ?? ''))
  }
  return [...new Set(names)]
}

export function uncoveredMethods(scenarios: ParsedScenario[], methods: Set<string>): string[] {
  const active = new Set(scenarios.filter((scenario) => scenario.skipReason.length === 0).flatMap((scenario) => scenario.realStripeMethods))
  const missing = [...methods].filter((method) => !active.has(method)).sort()
  return missing.filter((method) => !sptSkipCovers(scenarios, method))
}

export function uncoveredFeatures(scenarios: ParsedScenario[], features: Set<string>): string[] {
  const active = new Set(scenarios.filter((scenario) => scenario.skipReason.length === 0).flatMap((scenario) => scenario.features))
  return [...features].filter((feature) => !active.has(feature)).sort()
}

export function webhookGaps(scenarios: ParsedScenario[], events: string[]): string[] {
  const byId = new Map(scenarios.map((scenario) => [scenario.id, scenario]))
  const known = new Set(events)
  const gaps: string[] = []
  for (const event of Object.keys(WEBHOOK_OWNERS)) {
    if (!known.has(event)) {
      gaps.push(`${event} is not a registry webhook`)
    }
  }
  for (const event of events) {
    const owners = WEBHOOK_OWNERS[event]
    if (!owners) {
      gaps.push(`${event} has no owner`)
      continue
    }
    const found = owners.map((id) => byId.get(id))
    if (found.some((scenario) => scenario === undefined)) {
      gaps.push(`${event} names a missing scenario`)
      continue
    }
    const active = found.filter((scenario) => scenario !== undefined && scenario.skipReason.length === 0)
    const skipped = found.filter((scenario) => scenario !== undefined && scenario.skipReason.length > 0)
    if (active.length > 0 && skipped.length > 0) {
      gaps.push(`${event} has a skipped owner`)
      continue
    }
    if (active.length === found.length) {
      continue
    }
    const listed = found.every((scenario) => scenario !== undefined && scenario.skipReason.length > 0)
    if (!listed) {
      gaps.push(`${event} is uncovered`)
    }
  }
  return gaps
}

export function revalidateGaps(scenarios: ParsedScenario[]): string[] {
  const byId = new Map(scenarios.map((scenario) => [scenario.id, scenario]))
  const gaps: string[] = []
  for (const item of REVALIDATE_ITEMS) {
    const found = item.scenarios.map((id) => byId.get(id))
    if (found.some((scenario) => scenario === undefined)) {
      gaps.push(item.id)
      continue
    }
    const active = found.filter((scenario) => scenario !== undefined && scenario.skipReason.length === 0)
    if (active.length > 0) {
      for (const scenario of active) {
        if (scenario === undefined) {
          continue
        }
        if (item.token !== undefined && !scenario.revalidates.includes(item.token)) {
          gaps.push(`${item.id} is missing ${item.token} on ${scenario.id}`)
        }
        for (const method of item.methods ?? []) {
          if (!scenario.realStripeMethods.includes(method)) {
            gaps.push(`${item.id} is missing ${method} on ${scenario.id}`)
          }
        }
      }
      continue
    }
    const listed = found.every((scenario) => scenario !== undefined && scenario.skipReason.length > 0)
    if (!listed) {
      gaps.push(item.id)
    }
  }
  const known = new Set(REVALIDATE_ITEMS.flatMap((item) => {
    if (item.token === undefined) {
      return []
    }
    return [item.token]
  }))
  for (const scenario of scenarios) {
    for (const token of scenario.revalidates) {
      if (!known.has(token)) {
        gaps.push(`${scenario.id} revalidates ${token}`)
      }
    }
  }
  return gaps
}

export function stripeTestModeMap(scenarios: ParsedScenario[], keys: string[]): Record<string, string> {
  const map: Record<string, string> = {}
  for (const key of [...keys].sort()) {
    if (key === 'stripeTestModeSuite') {
      map[key] = 'tested'
      continue
    }
    const named = scenarios.filter((scenario) => scenario.capabilities.includes(key))
    const active = named.filter((scenario) => scenario.skipReason.length === 0)
    if (active.length > 0) {
      map[key] = 'tested'
      continue
    }
    const reasons = [...new Set(named.map((scenario) => scenario.skipReason).filter((reason) => reason.length > 0))]
    if (reasons.length > 0) {
      map[key] = `skipped: ${reasons.join('; ')}`
      continue
    }
    map[key] = `skipped: ${NOT_IN_SUITE}`
  }
  return map
}

export function featureMatrix(scenarios: ParsedScenario[]): string {
  return matrix('Feature', group(scenarios, (scenario) => scenario.features))
}

export function methodMatrix(scenarios: ParsedScenario[]): string {
  return matrix('Method', group(scenarios, (scenario) => scenario.realStripeMethods))
}

export function skippedMatrix(scenarios: ParsedScenario[]): string {
  const skipped = scenarios.filter((scenario) => scenario.skipReason.length > 0).sort((left, right) => left.id.localeCompare(right.id))
  const lines = ['| Scenario | Reason |', '| --- | --- |']
  if (skipped.length === 0) {
    lines.push('| | |')
    return lines.join('\n')
  }
  for (const scenario of skipped) {
    lines.push(`| ${scenario.id} | ${scenario.skipReason} |`)
  }
  return lines.join('\n')
}

function sptSkipCovers(scenarios: ParsedScenario[], method: string): boolean {
  if (!SPT_METHODS.includes(method as typeof SPT_METHODS[number])) {
    return false
  }
  const named = scenarios.filter((scenario) => scenario.realStripeMethods.includes(method))
  return named.length > 0 && named.every((scenario) => scenario.skipReason.length > 0)
}

function group(scenarios: ParsedScenario[], values: (scenario: ParsedScenario) => string[]): Map<string, string[]> {
  const grouped = new Map<string, string[]>()
  for (const scenario of scenarios) {
    if (scenario.skipReason.length > 0) {
      continue
    }
    for (const value of values(scenario)) {
      const list = grouped.get(value) ?? []
      if (!list.includes(scenario.id)) {
        list.push(scenario.id)
      }
      grouped.set(value, list)
    }
  }
  return grouped
}

function matrix(label: string, grouped: Map<string, string[]>): string {
  const lines = [`| ${label} | Scenarios |`, '| --- | --- |']
  for (const key of [...grouped.keys()].sort()) {
    const ids = [...(grouped.get(key) ?? [])].sort()
    lines.push(`| ${key} | ${ids.join(', ')} |`)
  }
  return lines.join('\n')
}

function stringField(source: string, name: string): string {
  return source.match(new RegExp(`${name}:\\s*'([^']*)'`))?.[1] ?? ''
}

function arrayField(source: string, name: string): string[] {
  const body = source.match(new RegExp(`${name}:\\s*\\[([^\\]]*)\\]`))?.[1] ?? ''
  return [...body.matchAll(/'([^']*)'/g)].map((match) => match[1] ?? '')
}
