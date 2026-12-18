import { CORE_FEATURE, FEATURE_IDS, FEATURE_PRESETS, FEATURES, type FeatureId, type FeaturePresetName } from './registry.js'
import { methodMarkers, presetInstall, presetWebhookEvents } from './surface.js'

export type GuideClass =
  | { kind: 'feature'; feature: FeatureId; title: string }
  | { kind: 'any'; features: readonly FeatureId[]; title: string }
  | { kind: 'always'; title: string }
  | { kind: 'excluded' }

export const GUIDE_CLASS = {
  'credits.md': { kind: 'feature', feature: 'credits', title: 'Credits' },
  'vouchers.md': { kind: 'feature', feature: 'vouchers', title: 'Vouchers' },
  'trials.md': { kind: 'feature', feature: 'trials', title: 'Trials' },
  'metered-overage.md': { kind: 'feature', feature: 'metered-overage', title: 'Metered overage' },
  'private-plans-and-contracts.md': { kind: 'feature', feature: 'custom-contracts', title: 'Private plans and contracts' },
  'versioned-catalogs.md': { kind: 'feature', feature: 'catalog-versions', title: 'Versioned catalogs' },
  'direct-spt.md': { kind: 'feature', feature: 'agent-payments', title: 'Direct SPT' },
  'mpp.md': { kind: 'feature', feature: 'agent-payments', title: 'Machine payments' },
  'guest-orders.md': { kind: 'feature', feature: 'guest-orders', title: 'Guest orders' },
  'subscription-lifecycle.md': { kind: 'feature', feature: 'subscriptions', title: 'Subscription lifecycle' },
  'discounts-portal.md': { kind: 'feature', feature: 'discounts', title: 'Discounts and portal' },
  'checkout.md': { kind: 'any', features: ['subscriptions', 'account-purchases', 'guest-orders'], title: 'Checkout' },
  'webhooks.md': { kind: 'always', title: 'Webhooks' },
  'storage-and-migrations.md': { kind: 'always', title: 'Storage and migrations' },
  'refunds-and-tax-ids.md': { kind: 'always', title: 'Refunds and tax IDs' },
  'tax.md': { kind: 'always', title: 'Tax' },
  'worker-and-reconciliation.md': { kind: 'always', title: 'Worker and reconciliation' },
  'express-nest.md': { kind: 'excluded' },
  'next-app-router.md': { kind: 'excluded' },
  'minimal-setup.md': { kind: 'excluded' },
  'existing-application.md': { kind: 'excluded' },
} as const satisfies Record<string, GuideClass>

const ALWAYS_LINKS = [
  { href: '../host-integration.md', title: 'Host integration' },
  { href: '../../configuration.md', title: 'Configuration' },
  { href: '../../guides/webhooks.md', title: 'Webhooks' },
  { href: '../../guides/storage-and-migrations.md', title: 'Storage and migrations' },
  { href: '../../guides/refunds-and-tax-ids.md', title: 'Refunds and tax IDs' },
  { href: '../../guides/tax.md', title: 'Tax' },
  { href: '../../guides/worker-and-reconciliation.md', title: 'Worker and reconciliation' },
] as const

const LATER: Record<Exclude<FeaturePresetName, 'all'>, string> = {
  saas: 'saas,trials',
  'credits-only': 'credits-only,vouchers',
  'saas-credits': 'saas-credits,trials',
  'paid-api': 'paid-api,discounts',
}

function selected(name: FeaturePresetName): ReadonlySet<string> {
  return new Set<string>(FEATURE_PRESETS[name])
}

function routesFor(name: FeaturePresetName): string[] {
  const ids = new Set<string>(FEATURE_PRESETS[name])
  const routes = [...CORE_FEATURE.routes]
  const seen = new Set(routes)
  for (const id of FEATURE_IDS) {
    if (!ids.has(id)) continue
    for (const route of FEATURES[id].routes) {
      if (seen.has(route)) continue
      seen.add(route)
      routes.push(route)
    }
  }
  return routes
}

function guideIncluded(name: FeaturePresetName, file: string): boolean {
  const entry = GUIDE_CLASS[file as keyof typeof GUIDE_CLASS]
  if (!entry || entry.kind === 'excluded') return false
  if (entry.kind === 'always') return true
  const ids = selected(name)
  if (entry.kind === 'feature') return ids.has(entry.feature)
  return entry.features.some((feature) => ids.has(feature))
}

function featureGuides(name: FeaturePresetName): string[] {
  const lines: string[] = []
  for (const [file, entry] of Object.entries(GUIDE_CLASS)) {
    if (!guideIncluded(name, file) || entry.kind === 'always' || entry.kind === 'excluded') continue
    if (name === 'credits-only' && file === 'credits.md') continue
    lines.push(`- [${entry.title}](../../guides/${file})`)
  }
  return lines
}

function recipeLines(name: FeaturePresetName): string[] {
  if (name === 'saas') {
    return [
      '- [Owner billing](../../recipes/owner-billing.md). That recipe is the `saas-credits` demo. Credit calls need the wider literal `saas-credits`.',
    ]
  }
  if (name === 'credits-only') {
    return ['- [Credits](../../guides/credits.md)']
  }
  if (name === 'saas-credits') {
    return ['- [Owner billing](../../recipes/owner-billing.md)']
  }
  if (name === 'paid-api') {
    return ['- [Paid API](../../recipes/paid-api.md)']
  }
  return [
    '- [SDK API](../../reference/sdk-api.md)',
    '- [Features](../../features.md)',
  ]
}

function laterLines(name: FeaturePresetName): string[] {
  if (name === 'all') {
    return ['Every selectable feature is already in this literal.']
  }
  const literal = LATER[name]
  const added = literal.slice(name.length + 1)
  return [
    `Change the literal to \`${literal}\`. Run \`payvora features enable ${added} --plan\`, then \`--apply\`, and read that feature in [Features](../../features.md).`,
  ]
}

export function renderPresetPage(name: FeaturePresetName, srcRoot: string): string {
  const counts = presetInstall(name)
  const methods = methodMarkers(srcRoot).filter((marker) => marker.feature === 'core' || selected(name).has(marker.feature))
  const methodRows = methods.map((marker) => `| \`${marker.name}\` | ${marker.feature} |`)
  const routes = routesFor(name).map((route) => `- \`${route}\``)
  const events = presetWebhookEvents(name).map((event) => `- \`${event}\``)
  const guides = featureGuides(name)
  const always = ALWAYS_LINKS.map((link) => `- [${link.title}](${link.href})`)
  return [
    `# Preset ${name}`,
    '',
    'Pass this literal to `createPayvora`. A string from the environment stays the full client. `PAYVORA_FEATURES` must match the literal.',
    '',
    '```ts',
    "import { configFromEnv, createPayvora } from 'payvora/server'",
    '',
    'const payvora = createPayvora({',
    '  ...configFromEnv(),',
    `  features: '${name}',`,
    '})',
    '```',
    '',
    `\`${name}\` installs ${counts.features} selectable features, ${counts.tables} tables, and ${counts.routes} routes.`,
    '',
    '## Add a feature later',
    '',
    ...laterLines(name),
    '',
    '## Methods',
    '',
    'Call a method only when it is in this table.',
    '',
    '| Method | Feature |',
    '| --- | --- |',
    ...methodRows,
    '',
    '## Routes',
    '',
    ...routes,
    '',
    '## Stripe events',
    '',
    ...events,
    '',
    '## Read next',
    '',
    ...recipeLines(name),
    ...(guides.length > 0 ? guides : []),
    ...always,
    '',
    'Do not open a guide this page does not list.',
    '',
  ].join('\n')
}
