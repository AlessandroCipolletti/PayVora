import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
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

test('Dependabot groups routine updates and auto-merges only patch and minor pull requests', () => {
  const config = readFileSync(join(root, '.github/dependabot.yml'), 'utf8')
  assert.equal(config.includes('major'), false)
  assert.equal((config.match(/package-ecosystem: npm/g) ?? []).length, 1)
  assert.equal((config.match(/package-ecosystem: github-actions/g) ?? []).length, 1)
  assert.equal((config.match(/directory: "\/"/g) ?? []).length, 2)
  assert.equal((config.match(/- minor\n\s+- patch/g) ?? []).length, 2)
  const workflow = readFileSync(join(root, '.github/workflows/dependabot-auto-merge.yml'), 'utf8')
  const jobsAt = workflow.indexOf('\njobs:\n')
  assert.ok(jobsAt !== -1)
  const header = workflow.slice(0, jobsAt)
  assert.match(header, /permissions:\n {2}contents: read/)
  assert.equal(header.includes('contents: write'), false)
  assert.equal(header.includes('pull-requests: write'), false)
  const job = jobBlock(workflow, 'auto-merge')
  assert.match(job, /github\.event\.pull_request\.user\.login == 'dependabot\[bot\]'/)
  assert.match(job, /contents: write/)
  assert.match(job, /pull-requests: write/)
  assert.match(job, /github-token: \$\{\{ github\.token \}\}/)
  assert.match(job, /version-update:semver-patch/)
  assert.match(job, /version-update:semver-minor/)
  assert.equal(job.includes('semver-major'), false)
  assert.match(job, /gh pr merge --auto --squash/)
  assert.equal(workflow.includes('pull_request_target'), false)
  assert.equal(workflow.includes('secrets.'), false)
  assert.match(readFileSync(join(root, 'CHANGELOG.md'), 'utf8'), /Dependency updates come from Dependabot/)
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
