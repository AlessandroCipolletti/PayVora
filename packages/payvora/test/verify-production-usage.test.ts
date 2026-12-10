import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { repoRoot } from './repo-root.js'

const root = repoRoot(fileURLToPath(new URL('.', import.meta.url)))

type Entry = {
  project: string
  since: string
  features: string[]
  verification: { method: string; url: string; lastVerified: string | null }
}

function entry(lastVerified: string | null = null): Entry {
  return {
    project: 'Boostrad',
    since: '2026-12-20',
    features: ['catalog', 'credits'],
    verification: {
      method: 'endpoint',
      url: 'https://boostrad.ai/v1/powered-by',
      lastVerified,
    },
  }
}

function run(fixture: unknown): {
  changed: boolean
  issues: Array<{ project: string; consecutiveFailures: number }>
  streak: { projects: Record<string, { consecutiveFailures: number }> }
  manifest: { productionUsage: Entry[] }
} {
  const dir = mkdtempSync(join(tmpdir(), 'payvora-verify-'))
  const file = join(dir, 'fixture.json')
  writeFileSync(file, JSON.stringify(fixture))
  const result = spawnSync(process.execPath, ['--experimental-strip-types', join(root, 'scripts/verify-production-usage.ts'), '--fixture', file], {
    encoding: 'utf8',
  })
  assert.equal(result.status, 0, result.stderr || result.stdout)
  return JSON.parse(result.stdout) as ReturnType<typeof run>
}

test('a failed verification leaves the entry unchanged', () => {
  const original = entry('2027-02-01')
  const decision = run({
    event: 'schedule',
    runDate: '2027-03-01',
    previous: { projects: {} },
    results: [{ project: 'Boostrad', ok: false }],
    manifest: { productionUsage: [original] },
  })
  assert.equal(decision.changed, false)
  assert.deepEqual(decision.manifest.productionUsage[0], original)
  assert.equal(decision.streak.projects.boostrad?.consecutiveFailures, 1)
  assert.deepEqual(decision.issues, [])
})

test('a run before since does not increment the failure streak', () => {
  const original = entry()
  const decision = run({
    event: 'schedule',
    runDate: '2026-12-01',
    previous: { projects: { boostrad: { consecutiveFailures: 1 } } },
    results: [{ project: 'Boostrad', ok: false }],
    manifest: { productionUsage: [original] },
  })
  assert.deepEqual(decision.manifest.productionUsage[0], original)
  assert.equal(decision.streak.projects.boostrad?.consecutiveFailures, 1)
  assert.deepEqual(decision.issues, [])
})

test('two consecutive scheduled failures after since open one issue and do not edit the entry', () => {
  const original = entry()
  const decision = run({
    event: 'schedule',
    runDate: '2027-02-01',
    previous: { projects: { boostrad: { consecutiveFailures: 1 } } },
    results: [{ project: 'Boostrad', ok: false }],
    manifest: { productionUsage: [original] },
  })
  assert.deepEqual(decision.manifest.productionUsage[0], original)
  assert.equal(decision.streak.projects.boostrad?.consecutiveFailures, 2)
  assert.equal(decision.issues.length, 1)
  assert.equal(decision.issues[0]?.project, 'Boostrad')
})

test('a successful check writes only lastVerified, and a manual run does not open an issue', () => {
  const original = entry()
  const decision = run({
    event: 'workflow_dispatch',
    runDate: '2027-01-15',
    previous: { projects: { boostrad: { consecutiveFailures: 1 } } },
    results: [{ project: 'Boostrad', ok: true }],
    manifest: { productionUsage: [original] },
  })
  assert.equal(decision.changed, true)
  assert.equal(decision.manifest.productionUsage[0]?.verification.lastVerified, '2027-01-15')
  assert.deepEqual(decision.manifest.productionUsage[0]?.features, original.features)
  assert.equal(decision.manifest.productionUsage[0]?.verification.url, original.verification.url)
  assert.equal(decision.streak.projects.boostrad?.consecutiveFailures, 1)
  assert.deepEqual(decision.issues, [])
})

test('a success before since does not write the verification date', () => {
  const original = entry()
  const decision = run({
    event: 'schedule',
    runDate: '2026-12-01',
    previous: null,
    results: [{ project: 'Boostrad', ok: true }],
    manifest: { productionUsage: [original] },
  })
  assert.equal(decision.changed, false)
  assert.equal(decision.manifest.productionUsage[0]?.verification.lastVerified, null)
  assert.deepEqual(decision.issues, [])
})

test('a scheduled success clears the failure streak and writes only the verification date', () => {
  const original = entry()
  const decision = run({
    event: 'schedule',
    runDate: '2027-01-15',
    previous: { projects: { boostrad: { consecutiveFailures: 1 } } },
    results: [{ project: 'Boostrad', ok: true }],
    manifest: { productionUsage: [original] },
  })
  assert.equal(decision.changed, true)
  assert.equal(decision.manifest.productionUsage[0]?.verification.lastVerified, '2027-01-15')
  assert.deepEqual(decision.manifest.productionUsage[0]?.features, original.features)
  assert.equal(decision.streak.projects.boostrad?.consecutiveFailures, 0)
  assert.deepEqual(decision.issues, [])
})

test('a manual failure does not count and does not open an issue', () => {
  const original = entry()
  const decision = run({
    event: 'workflow_dispatch',
    runDate: '2027-03-01',
    previous: { projects: { boostrad: { consecutiveFailures: 1 } } },
    results: [{ project: 'Boostrad', ok: false }],
    manifest: { productionUsage: [original] },
  })
  assert.deepEqual(decision.manifest.productionUsage[0], original)
  assert.equal(decision.streak.projects.boostrad?.consecutiveFailures, 1)
  assert.deepEqual(decision.issues, [])
})

test('the library name decides the check and the version is ignored', () => {
  const dir = mkdtempSync(join(tmpdir(), 'payvora-library-'))
  const cases = [
    { body: { library: 'payvora', version: '9.9.9' }, accepted: true },
    { body: { library: 'payvora' }, accepted: true },
    { body: { library: 'other', version: 'payvora' }, accepted: false },
    { body: { version: 'payvora' }, accepted: false },
    { body: [], accepted: false },
  ]
  for (const item of cases) {
    const file = join(dir, 'body.json')
    writeFileSync(file, JSON.stringify(item.body))
    const result = spawnSync(process.execPath, ['--experimental-strip-types', join(root, 'scripts/verify-production-usage.ts'), '--classify', file], {
      encoding: 'utf8',
    })
    assert.equal(result.status, 0, result.stderr || result.stdout)
    assert.equal(result.stdout.trim(), item.accepted ? 'true' : 'false')
  }
})

test('an empty productionUsage list opens nothing', () => {
  const decision = run({
    event: 'schedule',
    runDate: '2027-01-15',
    previous: null,
    results: [],
    manifest: { productionUsage: [] },
  })
  assert.equal(decision.changed, false)
  assert.deepEqual(decision.issues, [])
  assert.deepEqual(decision.manifest.productionUsage, [])
})

test('verification workflows use the default token and do not declare repository secrets', () => {
  const caller = readFileSync(join(root, '.github/workflows/verify-production-usage.yml'), 'utf8')
  const reusable = readFileSync(join(root, '.github/workflows/verify-production-usage-reusable.yml'), 'utf8')
  assert.match(caller, /workflow_dispatch:/)
  assert.match(caller, /cron:/)
  assert.match(caller, /verify-production-usage-reusable.yml/)
  assert.match(reusable, /workflow_call:/)
  assert.equal(reusable.includes('workflow_dispatch:'), false)
  assert.equal(reusable.includes('schedule:'), false)
  assert.equal(caller.includes('secrets:'), false)
  assert.equal(reusable.includes('secrets:'), false)
})
