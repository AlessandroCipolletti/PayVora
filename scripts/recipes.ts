import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { SCENARIOS, runScenario } from '../packages/payvora/dist/cli/scenarios.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

for (const scenario of SCENARIOS) {
  const result = await runScenario(scenario)
  if (!result.ok) throw new Error(`Scenario failed: ${scenario}`)
}

const examples = [
  ['examples/node-minimal/server.ts', '--check'],
  ['examples/paid-api/run.ts'],
  ['examples/buyer-http/run.ts'],
  ['examples/mcp-checkout/run.ts'],
  ['examples/owner-billing/run.ts'],
  ['examples/nestjs/main.ts', '--check'],
  ['examples/next-app-router/server.ts', '--check'],
]
for (const args of examples) {
  const compiled = [args[0].replace(/^examples\//, 'examples-dist/').replace(/\.ts$/, '.js'), ...args.slice(1)]
  const result = spawnSync(process.execPath, compiled, { cwd: root, stdio: 'inherit' })
  if (result.status !== 0) process.exit(result.status ?? 1)
}

const integration = JSON.parse(readFileSync(path.join(root, 'payvora.integration.json'), 'utf8')) as { recipes: Array<{ id: string; path: string }> }
for (const recipe of integration.recipes) {
  const doc = path.join(root, 'docs/recipes', `${recipe.id}.md`)
  if (!existsSync(doc)) throw new Error(`Missing recipe doc ${doc}`)
}

checkLinks(path.join(root, 'llms.txt'), root)
for (const line of readFileSync(path.join(root, 'llms-full.txt'), 'utf8').split('\n')) {
  const trimmed = line.trim()
  if (!trimmed.startsWith('- ')) continue
  const relative = trimmed.slice(2).trim()
  if (!existsSync(path.join(root, relative))) throw new Error(`Missing llms-full target ${relative}`)
}
for (const file of readdirSync(path.join(root, 'docs/agents')).filter((name) => name.endsWith('.md'))) {
  checkLinks(path.join(root, 'docs/agents', file), root)
}

const pkg = JSON.parse(readFileSync(path.join(root, 'packages/payvora/package.json'), 'utf8')) as { dependencies?: Record<string, string>; optionalDependencies?: Record<string, string> }
const names = Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies })
if (names.includes('filevora')) throw new Error('Payvora must not depend on filevora')

console.log(JSON.stringify({ ok: true, scenarios: SCENARIOS.length, recipes: integration.recipes.length }))

function checkLinks(file: string, repoRoot: string) {
  const text = readFileSync(file, 'utf8')
  const base = path.dirname(file)
  for (const match of text.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)) {
    const target = match[1]
    if (!target || target.startsWith('http') || target.startsWith('#')) continue
    const clean = target.split('#')[0]
    if (!clean) continue
    const resolved = path.resolve(base, clean)
    if (!resolved.startsWith(repoRoot) || !existsSync(resolved)) throw new Error(`Broken link ${target} in ${path.relative(repoRoot, file)}`)
  }
}
