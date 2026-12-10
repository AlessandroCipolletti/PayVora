import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { repoRoot } from './repo-root.js'

const root = repoRoot(fileURLToPath(new URL('.', import.meta.url)))
const badge = 'https://github.com/AlessandroCipolletti/Payvora/actions/workflows/ci.yml/badge.svg'

function jobBlock(text: string, id: string): string {
  const marker = `  ${id}:\n`
  const start = text.indexOf(marker)
  assert.notEqual(start, -1, id)
  const rest = text.slice(start + marker.length)
  const next = rest.search(/\n {2}[a-z0-9-]+:\n/)
  if (next === -1) {
    return text.slice(start)
  }
  return text.slice(start, start + marker.length + next)
}

function decideFixture(input: { author: string; headSha: string; ciSha: string; messages: string[] }): string {
  const dir = mkdtempSync(join(tmpdir(), 'payvora-dependabot-'))
  const file = join(dir, 'input.json')
  writeFileSync(file, JSON.stringify(input))
  const result = spawnSync(process.execPath, ['--experimental-strip-types', join(root, 'scripts/dependabot-auto-merge.ts'), '--fixture', file], {
    encoding: 'utf8',
  })
  assert.equal(result.status, 0, result.stderr || result.stdout)
  return result.stdout.trim()
}

function classify(version: string, expectedMajor: string): string {
  const result = spawnSync(process.execPath, ['--experimental-strip-types', join(root, 'scripts/assert-ci-node.ts'), '--version', version, expectedMajor], {
    encoding: 'utf8',
  })
  assert.equal(result.status, 0, result.stderr || result.stdout)
  return result.stdout.trim()
}

test('monthly CI stays on Node 22 and Node 26 and the Stripe placeholder does not fail the release', () => {
  const workflow = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8')
  assert.match(workflow, /schedule:\n\s+- cron: "0 9 1 \* \*"/)
  const testJob = jobBlock(workflow, 'test')
  const recipesJob = jobBlock(workflow, 'recipes')
  const monthly = jobBlock(workflow, 'monthly')
  const placeholder = jobBlock(workflow, 'stripe-test-placeholder')
  assert.match(testJob, /node: \[22, 24\]/)
  assert.match(testJob, /github\.event_name != 'schedule'/)
  assert.match(recipesJob, /node: \[22, 24\]/)
  assert.match(recipesJob, /github\.event_name != 'schedule'/)
  assert.match(monthly, /github\.event_name == 'schedule'/)
  assert.match(monthly, /node: \[22, 26\]/)
  assert.equal(monthly.includes('24'), false)
  assert.match(monthly, /pnpm run ci/)
  assert.match(monthly, /pnpm run recipes/)
  assert.match(monthly, /scripts\/assert-ci-node\.ts/)
  assert.match(monthly, /\.\/\.github\/actions\/setup/)
  assert.equal(monthly.includes('continue-on-error'), false)
  assert.match(placeholder, /Placeholder for a future Stripe test-mode suite/)
  assert.match(placeholder, /continue-on-error: true/)
  assert.match(placeholder, /pnpm run test:stripe-test/)
  assert.match(placeholder, /PAYVORA_STRIPE_TEST_KEY: \$\{\{ secrets\.PAYVORA_STRIPE_TEST_KEY \}\}/)
  for (const file of ['README.md', 'packages/payvora/README.md']) {
    const text = readFileSync(join(root, file), 'utf8')
    const badgeAt = text.indexOf(badge)
    const regionAt = text.indexOf('<!-- production-usage:start -->')
    assert.ok(badgeAt !== -1, file)
    assert.ok(regionAt !== -1, file)
    assert.ok(badgeAt < regionAt, file)
  }
})

test('Dependabot groups routine updates and merges them only after CI succeeds', () => {
  const config = readFileSync(join(root, '.github/dependabot.yml'), 'utf8')
  assert.equal(config.includes('major'), false)
  assert.equal((config.match(/package-ecosystem: npm/g) ?? []).length, 1)
  assert.equal((config.match(/package-ecosystem: github-actions/g) ?? []).length, 1)
  assert.equal((config.match(/directory: "\/"/g) ?? []).length, 2)
  assert.equal((config.match(/- minor\n\s+- patch/g) ?? []).length, 2)
  assert.match(config, /versioning-strategy: increase-if-necessary/)
  const workflow = readFileSync(join(root, '.github/workflows/dependabot-auto-merge.yml'), 'utf8')
  const ci = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8')
  assert.match(ci, /^name: ci\n/)
  const jobsAt = workflow.indexOf('\njobs:\n')
  assert.ok(jobsAt !== -1)
  const header = workflow.slice(0, jobsAt)
  assert.match(header, /workflow_run:/)
  assert.match(header, /workflows: \[ci\]/)
  assert.match(header, /permissions:\n {2}contents: read/)
  assert.equal(header.includes('contents: write'), false)
  assert.equal(header.includes('pull-requests: write'), false)
  assert.equal(workflow.includes('pull_request:'), false)
  assert.equal(workflow.includes('pull_request_target'), false)
  assert.equal(workflow.includes('secrets.'), false)
  const classify = jobBlock(workflow, 'classify')
  const merge = jobBlock(workflow, 'merge')
  assert.match(classify, /conclusion == 'success'/)
  assert.match(classify, /actor\.login == 'dependabot\[bot\]'/)
  assert.match(classify, /head_repository\.full_name == github\.repository/)
  assert.match(classify, /contents: read/)
  assert.equal(classify.includes('contents: write'), false)
  assert.match(classify, /actions\/checkout@v4/)
  assert.equal(classify.includes('ref:'), false)
  assert.match(classify, /scripts\/dependabot-auto-merge\.ts --decide/)
  assert.equal(merge.includes('actions/checkout'), false)
  assert.match(merge, /needs: classify/)
  assert.match(merge, /needs\.classify\.outputs\.merge == 'true'/)
  assert.match(merge, /contents: write/)
  assert.match(merge, /pull-requests: write/)
  assert.match(merge, /gh pr merge --auto --squash --match-head-commit/)
  assert.match(readFileSync(join(root, 'CHANGELOG.md'), 'utf8'), /Dependency updates come from Dependabot/)
  const sha = 'a'.repeat(40)
  const patch = 'updated-dependencies:\n- dependency-name: eslint\n  update-type: version-update:semver-patch\n'
  const minor = '  update-type: "version-update:semver-minor"'
  const major = '  update-type: version-update:semver-major'
  assert.equal(decideFixture({ author: 'dependabot[bot]', headSha: sha, ciSha: sha, messages: [patch, minor] }), 'true')
  assert.equal(decideFixture({ author: 'dependabot[bot]', headSha: sha, ciSha: sha, messages: [patch, major] }), 'false')
  assert.equal(decideFixture({ author: 'dependabot[bot]', headSha: sha, ciSha: sha, messages: ['Bump eslint from 1.2.3 to 1.2.4'] }), 'false')
  assert.equal(decideFixture({ author: 'someone', headSha: sha, ciSha: sha, messages: [patch] }), 'false')
  assert.equal(decideFixture({ author: 'dependabot[bot]', headSha: sha, ciSha: 'b'.repeat(40), messages: [patch] }), 'false')
})

test('the monthly Node check rejects a substitute and a Node 22 below the engines minimum', () => {
  assert.equal(classify('22.13.0', '22'), 'true')
  assert.equal(classify('22.21.0', '22'), 'true')
  assert.equal(classify('22.12.9', '22'), 'false')
  assert.equal(classify('26.0.0', '26'), 'true')
  assert.equal(classify('24.11.0', '26'), 'false')
  assert.equal(classify('26.1.0', '22'), 'false')
  assert.equal(classify('22.13.0', '24'), 'false')
  const major = process.versions.node.split('.')[0] ?? ''
  const live = spawnSync(process.execPath, ['--experimental-strip-types', join(root, 'scripts/assert-ci-node.ts')], {
    encoding: 'utf8',
    env: { ...process.env, EXPECTED_NODE_MAJOR: major },
  })
  assert.equal(live.status, 0, live.stderr || live.stdout)
  const substituted = spawnSync(process.execPath, ['--experimental-strip-types', join(root, 'scripts/assert-ci-node.ts')], {
    encoding: 'utf8',
    env: { ...process.env, EXPECTED_NODE_MAJOR: '99' },
  })
  assert.equal(substituted.status, 1)
})
