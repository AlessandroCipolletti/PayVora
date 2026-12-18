import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { ERRORS } from '../dist/errors.js'
import { HTTP_ROUTES } from '../dist/server/index.js'
import {
  CORE_FEATURE,
  FEATURE_IDS,
  FEATURE_PRESETS,
  FEATURES,
  type FeatureId,
  type FeaturePresetName,
} from '../dist/features/registry.js'
import {
  commandFeature,
  errorFeature,
  methodMarkers,
  presetInstall,
  renderMethodTable,
  renderFeatureGuide,
  routeOwner,
  selectionDocument,
  webhookOwner,
} from '../dist/features/surface.js'
import { GUIDE_CLASS, renderPresetPage } from '../dist/features/preset-page.js'
import { repoRoot } from './repo-root.js'

const root = repoRoot(fileURLToPath(new URL('.', import.meta.url)))
const src = join(root, 'packages/payvora/src')
const PRESETS = Object.keys(FEATURE_PRESETS)
const OWNERS = ['core', ...FEATURE_IDS]

function read(path: string): string {
  return readFileSync(join(root, path), 'utf8')
}

function owned(key: 'tables' | 'routes' | 'webhookEvents' | 'tasks' | 'config' | 'env'): Map<string, string> {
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
  add('core', CORE_FEATURE[key])
  for (const id of FEATURE_IDS) {
    add(id, FEATURES[id][key])
  }
  return found
}

function commandRow(cell: string, command: string): boolean {
  const label = cell.replace(/`/g, '')
  if (label === command) {
    return true
  }
  const alternatives = label.split('|').map((part) => part.trim())
  if (alternatives.includes(command) || alternatives.includes(command.replace(/^catalog /, ''))) {
    return true
  }
  if (command === 'init --json' && label === 'init') {
    return true
  }
  if (command.startsWith('worker run') && label.startsWith('worker run')) {
    return true
  }
  return false
}

function cells(line: string): string[] {
  const parts: string[] = []
  let current = ''
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]
    if (char === '\\' && line[index + 1] === '|') {
      current += '|'
      index += 1
      continue
    }
    if (char === '|') {
      parts.push(current.trim())
      current = ''
      continue
    }
    current += char ?? ''
  }
  parts.push(current.trim())
  return parts.slice(1, -1)
}

function tableRows(text: string, heading: string): string[][] {
  const start = text.indexOf(heading)
  assert.equal(start >= 0, true, heading)
  const next = text.indexOf('\n## ', start + heading.length)
  const slice = text.slice(start, next === -1 ? text.length : next)
  const rows: string[][] = []
  for (const line of slice.split('\n')) {
    if (!line.startsWith('|') || line.includes('---')) {
      continue
    }
    const parsed = cells(line)
    if (parsed[0] === 'Method' || parsed[0] === 'Path' || parsed[0] === 'Event' || parsed[0] === 'Code' || parsed[0] === 'Command' || parsed[0] === 'Need' || parsed[0] === 'Preset') {
      continue
    }
    rows.push(parsed)
  }
  return rows
}

test('registry surfaces have one owner', () => {
  for (const key of ['tables', 'routes', 'webhookEvents', 'tasks', 'config', 'env'] as const) {
    const map = owned(key)
    assert.equal(map.size > 0, true, key)
    for (const owner of map.values()) {
      assert.equal(OWNERS.includes(owner), true, owner)
    }
  }
  for (const name of PRESETS) {
    for (const id of FEATURE_PRESETS[name as FeaturePresetName]) {
      assert.equal(FEATURE_IDS.includes(id), true, `${name} names ${id}`)
    }
  }
})

test('the feature guide matches the registry', () => {
  const guide = read('docs/features.md')
  assert.equal(guide, renderFeatureGuide())
  assert.match(guide, /import stays `payvora\/server`/)
  assert.match(guide, /Monthly plans use `saas`/)
  assert.match(guide, /Prepaid credits use `credits-only` or `saas-credits`/)
  assert.match(guide, /Agent-paid APIs use `paid-api`/)
  for (const id of FEATURE_IDS) {
    const feature = FEATURES[id]
    const section = guide.split(`## ${id}\n`)[1]?.split('\n## ')[0] ?? ''
    assert.match(section, new RegExp(`Tables \\(${feature.tables.length}\\)`))
    assert.match(section, new RegExp(`Routes \\(${feature.routes.length}\\)`))
    assert.match(section, new RegExp(`Activation: ${feature.activation.policy}\\.`))
    assert.match(section, new RegExp(`Disable: ${feature.liveState.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
    assert.match(section, /^Skip it when /m)
  }
  for (const name of PRESETS) {
    const counts = presetInstall(name as FeaturePresetName)
    assert.match(guide, new RegExp(`\\| \`${name}\` \\| ${counts.features} \\| ${counts.tables} \\| ${counts.routes} \\|`))
  }
})

test('capabilities selection matches the registry and keeps flag status', () => {
  const caps = JSON.parse(read('packages/payvora/capabilities.json')) as {
    schemaVersion: number
    features: Record<string, string>
    selection: ReturnType<typeof selectionDocument>
  }
  assert.equal(caps.schemaVersion, 1)
  const selection = selectionDocument()
  assert.deepEqual(caps.selection, selection)
  assert.deepEqual(Object.keys(caps.features).sort(), Object.keys(selection.flags).sort())
  for (const [flag, status] of Object.entries(caps.features)) {
    assert.equal(['tested', 'supported', 'unsupported'].includes(status), true, flag)
    assert.equal(typeof selection.flags[flag], 'string', flag)
  }
  assert.equal(caps.features.stripeTestModeSuite, 'tested')
  assert.equal(selection.flags.stripeTestModeSuite, 'core')
  assert.equal(selection.flags.planCatalog, 'catalog')
  assert.equal(selection.features.subscriptions.requires.all.includes('credits' as FeatureId), false)
})

test('reference markers match the registry', () => {
  const rest = read('docs/reference/rest-api.md')
  const marked = new Map<string, string>()
  for (const row of tableRows(rest, '| Method | Path | Auth | Feature |')) {
    const method = row[0] ?? ''
    const path = (row[1] ?? '').replace(/`/g, '')
    const feature = row[3] ?? ''
    const route = `${method} ${path}`
    assert.equal(routeOwner(route), feature, route)
    marked.set(route, feature)
  }
  for (const route of HTTP_ROUTES) {
    const key = `${route.method} ${route.path}`
    assert.equal(marked.has(key), true, key)
  }
  const events = read('docs/reference/events.md')
  const domain = JSON.parse(read('docs/internal/feature-map.json')) as { events: { id: string; owner: string }[] }
  const domainOwner = new Map(domain.events.map((event) => [event.id, event.owner]))
  const eventNames = (cell: string) => cell.split(',').map((part) => part.trim().replace(/`/g, '')).filter((part) => part.length > 0)
  for (const row of tableRows(events, '## Stripe events that are handled')) {
    const feature = row[2] ?? ''
    for (const name of eventNames(row[0] ?? '')) {
      const owner = webhookOwner(name) ?? domainOwner.get(name) ?? null
      assert.equal(owner, feature, name)
    }
  }
  for (const row of tableRows(events, '## Domain events')) {
    const feature = row[2] ?? ''
    for (const name of eventNames(row[0] ?? '')) {
      assert.equal(domainOwner.get(name), feature, name)
    }
  }
  for (const event of [...CORE_FEATURE.webhookEvents, ...FEATURE_IDS.flatMap((id) => [...FEATURES[id].webhookEvents])]) {
    assert.equal(events.includes(event), true, event)
  }
  const errors = read('docs/reference/errors.md')
  const errorRows = new Map<string, string>()
  for (const row of tableRows(errors, '| Code | HTTP | Retry | Meaning | Feature |')) {
    const code = (row[0] ?? '').replace(/`/g, '')
    errorRows.set(code, row[4] ?? '')
  }
  for (const code of Object.keys(ERRORS)) {
    assert.equal(errorRows.get(code), errorFeature(code), code)
  }
  const cli = read('docs/reference/cli.md')
  const commands = JSON.parse(read('packages/payvora/capabilities.json')).cli as string[]
  const commandRows = tableRows(cli, '| Command | What it does | Feature |')
  for (const command of commands) {
    const row = commandRows.find((rowCells) => commandRow(rowCells[0] ?? '', command))
    assert.ok(row, command)
    assert.equal(row?.[2], commandFeature(command), command)
  }
  const sdk = read('docs/reference/sdk-api.md')
  const table = renderMethodTable(src)
  assert.equal(sdk.includes(table), true)
  for (const marker of methodMarkers(src)) {
    const bare = marker.name.includes('.') ? marker.name.slice(marker.name.indexOf('.') + 1) : marker.name
    assert.equal(sdk.includes(bare), true, bare)
  }
})

test('recipes and examples declare a feature set', () => {
  const files = [
    ...readdirSync(join(root, 'docs/recipes')).filter((name) => name.endsWith('.md')).map((name) => join(root, 'docs/recipes', name)),
    ...walk(join(root, 'examples')).filter((file) => file.endsWith('.md') || file.endsWith('.ts')),
  ]
  const names = [...PRESETS].sort((left, right) => right.length - left.length)
  const pattern = new RegExp(`Feature set: (${names.join('|')})(?![a-z-])`)
  for (const file of files) {
    const text = readFileSync(file, 'utf8')
    const declared = text.match(pattern)
    assert.ok(declared, file)
    if (!file.endsWith('.ts')) {
      continue
    }
    const assigned = text.match(/features:\s*'([^']+)'/)
    if (!text.includes('createTestPayvora(') && !assigned) {
      continue
    }
    const constructed = assigned?.[1] ?? 'all'
    assert.equal(constructed, declared?.[1], file)
  }
})

test('agent entry points name a feature set and the stop conditions', () => {
  const readme = read('README.md')
  for (const name of PRESETS) {
    const counts = presetInstall(name as FeaturePresetName)
    assert.match(readme, new RegExp(`${name} installs ${counts.tables} tables and ${counts.routes} routes`))
  }
  assert.match(readme, /docs\/features\.md/)
  assert.match(read('docs/configuration.md'), /features enable/)
  for (const event of CORE_FEATURE.webhookEvents) {
    assert.equal(read('docs/configuration.md').includes(event), true, event)
  }
  for (const file of ['docs/agents/production-checklist.md', 'docs/agents/cutover-checklist.md']) {
    const text = read(file)
    assert.match(text, /features enable/)
    assert.match(text, /--plan/)
  }
  const all = presetInstall('all')
  const cost = new RegExp(`\`all\` installs ${all.features} selectable features, ${all.tables} tables, and ${all.routes} routes`)
  for (const file of ['llms.txt', 'llms-full.txt', 'skills/payvora/SKILL.md', 'docs/features.md']) {
    assert.match(read(file), cost, file)
  }
  for (const file of ['llms.txt', 'llms-full.txt', 'skills/payvora/SKILL.md', 'skills/payvora/references/stop-conditions.md']) {
    const text = read(file)
    assert.match(text, /features list --json/)
    assert.match(text, /do not enable `all` unless/i)
    assert.match(text, /--plan/)
  }
  assert.match(read('AGENTS.md'), /registry/)
  assert.match(read('adr/0022-runtime-feature-selection.md'), /does not require `credits`/)
  assert.match(read('CHANGELOG.md'), /docs\/features\.md/)
})

test('preset pages match the generator and stay inside the chosen set', () => {
  for (const name of PRESETS) {
    assert.equal(read(`docs/agents/presets/${name}.md`), renderPresetPage(name as FeaturePresetName, src), name)
  }
  for (const file of ['llms.txt', 'llms-full.txt', 'skills/payvora/SKILL.md']) {
    const text = read(file)
    for (const name of PRESETS) {
      assert.match(text, new RegExp(`docs/agents/presets/${name}\\.md`), `${file} ${name}`)
    }
  }
  const guides = readdirSync(join(root, 'docs/guides')).filter((name) => name.endsWith('.md'))
  for (const guide of guides) {
    assert.equal(Object.prototype.hasOwnProperty.call(GUIDE_CLASS, guide), true, guide)
  }
  const markers = new Map(methodMarkers(src).map((marker) => [marker.name, marker.feature]))
  const files = [
    ...readdirSync(join(root, 'docs/recipes')).filter((name) => name.endsWith('.md')).map((name) => join(root, 'docs/recipes', name)),
    ...walk(join(root, 'examples')).filter((file) => file.endsWith('.md') || file.endsWith('.ts')),
  ]
  const names = [...PRESETS].sort((left, right) => right.length - left.length)
  const pattern = new RegExp(`Feature set: (${names.join('|')})(?![a-z-])`)
  for (const file of files) {
    const text = readFileSync(file, 'utf8')
    const declared = text.match(pattern)
    const preset = declared?.[1]
    if (!preset || preset === 'all') continue
    const allowed = new Set<string>(['core', ...FEATURE_PRESETS[preset as FeaturePresetName]])
    for (const match of text.matchAll(/`([A-Za-z0-9_.]+)`/g)) {
      const name = match[1] ?? ''
      const feature = markers.get(name)
      if (!feature) continue
      assert.equal(allowed.has(feature), true, `${file} names ${name} (${feature})`)
    }
  }
})

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      walk(path, out)
    } else {
      out.push(path)
    }
  }
  return out
}
