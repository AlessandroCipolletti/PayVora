import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

type UsageEntry = {
  project: string
  url: string
  relationship: string
  since: string
  payvoraVersion: string
  features: string[]
  channels: string[]
  verification: { lastVerified: string | null }
}

type Manifest = {
  productionUsage: UsageEntry[]
  maintenance: {
    status: string
    scope: string[]
    maintainers: number
    response: string
    pinnedStripeApiVersion: string
    supportedNode: string
  }
}

type DocLinks = {
  adr0002: string
  manifest: string
  contributing: string
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function joinList(items: string[]): string {
  if (items.length <= 1) {
    return items[0] ?? ''
  }
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`
}

function relationshipPhrase(relationship: string): string {
  if (relationship === 'maintainer') {
    return 'maintained by the same author'
  }
  return 'a third-party project'
}

export function renderProductionUsage(manifest: Manifest, links: DocLinks): string {
  const entries = manifest.productionUsage.map((entry) => {
    const verified = entry.verification.lastVerified === null
      ? ''
      : ` Verified automatically on ${entry.verification.lastVerified}.`
    return `[${entry.project}](${entry.url}) is ${relationshipPhrase(entry.relationship)}, in live mode since ${entry.since}, on ${joinList(entry.channels)}, running Payvora ${entry.payvoraVersion}, with ${joinList(entry.features)}.${verified}`
  })
  return [
    '## In production',
    '',
    entries.join('\n\n'),
    '',
    `Payvora was extracted from Boostrad's billing code ([ADR 0002](${links.adr0002})).`,
    '',
    `Features that are not listed have FakeStripe coverage and no production evidence ([capabilities](${links.manifest})).`,
    '',
    `Running Payvora in production? [Add your project](${links.contributing}).`,
  ].join('\n')
}

export function renderMaintenance(manifest: Manifest): string {
  const count = manifest.maintenance.maintainers === 1
    ? 'There is one maintainer'
    : `There are ${manifest.maintenance.maintainers} maintainers`
  const powered = manifest.productionUsage
    .filter((entry) => entry.relationship === 'maintainer')
    .map((entry) => `[${entry.project}](${entry.url})`)
  const powers = powered.length === 0 ? 'the listed production projects' : joinList(powered)
  return [
    '## Maintenance',
    '',
    `Status is ${manifest.maintenance.status}. Scope is ${joinList(manifest.maintenance.scope)}. ${count}, and the response is ${manifest.maintenance.response}. Payvora is maintained because it powers ${powers} in production. Updates after 1.0 focus on that scope.`,
    '',
    `The pinned Stripe API version is \`${manifest.maintenance.pinnedStripeApiVersion}\`. Node support is \`${manifest.maintenance.supportedNode}\`.`,
  ].join('\n')
}

function marked(name: string, body: string): string {
  return `<!-- ${name}:start -->\n${body}\n<!-- ${name}:end -->`
}

function replaceMarked(text: string, name: string, body: string): string {
  const start = `<!-- ${name}:start -->`
  const end = `<!-- ${name}:end -->`
  const pattern = new RegExp(`${start}[\\s\\S]*?${end}`)
  if (!pattern.test(text)) {
    throw new Error(`missing ${name} region`)
  }
  return text.replace(pattern, marked(name, body))
}

function insertBeforeHeading(text: string, heading: string, block: string): string {
  const index = text.indexOf(heading)
  if (index === -1) {
    throw new Error(`missing heading ${heading}`)
  }
  const prefix = text.slice(0, index).replace(/\n+$/, '\n\n')
  return `${prefix}${block}\n\n${text.slice(index)}`
}

function insertAfterAnchor(text: string, anchor: string, block: string): string {
  const index = text.indexOf(anchor)
  if (index === -1) {
    throw new Error('missing package readme anchor')
  }
  const at = index + anchor.length
  return `${text.slice(0, at)}\n\n${block}\n\n${text.slice(at).replace(/^\n+/, '')}`
}

type Target = {
  path: string
  links: DocLinks
  insert: (text: string, block: string) => string
}

const targets: Target[] = [
  {
    path: 'README.md',
    links: {
      adr0002: 'adr/0002-boostrad-billing-as-reference.md',
      manifest: 'docs/agents/capabilities.json',
      contributing: 'CONTRIBUTING.md',
    },
    insert: (text, block) => insertBeforeHeading(text, '## Compatibility', block),
  },
  {
    path: 'packages/payvora/README.md',
    links: {
      adr0002: 'https://github.com/AlessandroCipolletti/Payvora/blob/main/adr/0002-boostrad-billing-as-reference.md',
      manifest: 'https://github.com/AlessandroCipolletti/Payvora/blob/main/docs/agents/capabilities.json',
      contributing: 'https://github.com/AlessandroCipolletti/Payvora/blob/main/CONTRIBUTING.md',
    },
    insert: (text, block) => insertAfterAnchor(text, 'No Payvora account.', block),
  },
]

function apply(text: string, target: Target, manifest: Manifest): string {
  const production = renderProductionUsage(manifest, target.links)
  const maintenance = renderMaintenance(manifest)
  if (text.includes('<!-- production-usage:start -->')) {
    return replaceMarked(replaceMarked(text, 'production-usage', production), 'maintenance', maintenance)
  }
  return target.insert(text, `${marked('production-usage', production)}\n\n${marked('maintenance', maintenance)}`)
}

const invoked = process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href
if (invoked) {
  const manifest = JSON.parse(readFileSync(join(root, 'docs/agents/capabilities.json'), 'utf8')) as Manifest
  const check = process.argv.includes('--check')
  let failed = false
  for (const target of targets) {
    const file = join(root, target.path)
    const current = readFileSync(file, 'utf8')
    const next = apply(current, target, manifest)
    if (next === current) {
      continue
    }
    if (check) {
      console.error(`${target.path} production-usage or maintenance region disagrees with the manifest`)
      failed = true
      continue
    }
    writeFileSync(file, next)
  }
  if (failed) {
    process.exit(1)
  }
}
