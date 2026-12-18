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
const stripeBadge = 'https://github.com/AlessandroCipolletti/Payvora/actions/workflows/stripe-test-mode.yml/badge.svg'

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

test('monthly CI stays on Node 22 and Node 26', () => {
  const workflow = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8')
  assert.match(workflow, /schedule:\n\s+- cron: "0 9 1 \* \*"/)
  const ciJob = jobBlock(workflow, 'ci')
  const monthly = jobBlock(workflow, 'monthly')
  assert.match(ciJob, /pnpm run ci/)
  assert.equal(ciJob.includes('pnpm test'), false)
  assert.match(ciJob, /github\.event_name != 'schedule'/)
  assert.match(monthly, /github\.event_name == 'schedule'/)
  assert.match(monthly, /node: \[22, 26\]/)
  assert.equal(monthly.includes('24'), false)
  assert.match(monthly, /pnpm run verify/)
  assert.match(monthly, /pnpm run recipes/)
  assert.match(workflow, /workflow_dispatch:/)
  const databases = jobBlock(workflow, 'databases')
  assert.match(databases, /github\.event_name == 'schedule' \|\| github\.event_name == 'workflow_dispatch'/)
  assert.match(databases, /postgres:16-alpine/)
  assert.match(databases, /mysql:8\.4/)
  assert.match(databases, /PAYVORA_POSTGRES_URL:/)
  assert.match(databases, /PAYVORA_MYSQL_URL:/)
  assert.match(databases, /PAYVORA_REQUIRE_EXTERNAL_DB: "1"/)
  assert.match(databases, /pnpm test/)
  assert.equal(databases.includes('continue-on-error'), false)
  assert.match(monthly, /scripts\/assert-ci-node\.ts/)
  assert.match(monthly, /\.\/\.github\/actions\/setup/)
  assert.equal(monthly.includes('continue-on-error'), false)
  assert.equal(workflow.includes('stripe-test-placeholder'), false)
  for (const file of ['README.md', 'packages/payvora/README.md']) {
    const text = readFileSync(join(root, file), 'utf8')
    const badgeAt = text.indexOf(badge)
    const stripeAt = text.indexOf(stripeBadge)
    const regionAt = text.indexOf('<!-- production-usage:start -->')
    assert.ok(badgeAt !== -1, file)
    assert.ok(stripeAt !== -1, file)
    assert.ok(regionAt !== -1, file)
    assert.ok(badgeAt < regionAt, file)
    assert.ok(stripeAt < regionAt, file)
    assert.ok(badgeAt < stripeAt, file)
  }
})

test('the Stripe test-mode workflow stays off pull requests and keeps three jobs', () => {
  const workflow = readFileSync(join(root, '.github/workflows/stripe-test-mode.yml'), 'utf8')
  assert.match(workflow, /push:\n\s+branches: \[main\]/)
  assert.match(workflow, /schedule:\n\s+- cron: "0 9 1 \* \*"/)
  assert.match(workflow, /workflow_dispatch:/)
  assert.equal(workflow.includes('pull_request'), false)
  assert.match(workflow, /group: stripe-test-mode/)
  assert.match(workflow, /cancel-in-progress: false/)
  assert.equal((workflow.match(/environment: stripe-test/g) ?? []).length, 3)
  const api = jobBlock(workflow, 'api')
  const cli = jobBlock(workflow, 'webhooks-cli')
  const ui = jobBlock(workflow, 'checkout-ui')
  const issue = jobBlock(workflow, 'issue')
  assert.match(api, /timeout-minutes: 180/)
  assert.match(api, /--tier api/)
  assert.match(api, /--backend both/)
  assert.match(api, /--events poll/)
  assert.equal(api.includes('continue-on-error'), false)
  assert.match(cli, /timeout-minutes: 50/)
  assert.match(cli, /--events cli/)
  assert.match(cli, /webhook-ingestion/)
  assert.match(cli, /subscription-renewal/)
  assert.match(cli, /disputes/)
  assert.match(cli, /card-trial/)
  assert.match(cli, /stripe-cli-gpg/)
  assert.match(ui, /timeout-minutes: 90/)
  assert.match(ui, /continue-on-error: true/)
  assert.match(ui, /--tier checkout-ui/)
  assert.match(ui, /playwright install chromium/)
  for (const job of [api, cli, ui]) {
    assert.match(job, /github\.ref == 'refs\/heads\/main'/)
    assert.match(job, /environment: stripe-test/)
    assert.match(job, /actions\/upload-artifact@v4/)
    assert.match(job, /PAYVORA_STRIPE_TEST_KEY: \$\{\{ secrets\.PAYVORA_STRIPE_TEST_KEY \}\}/)
    assert.match(job, /GITHUB_STEP_SUMMARY/)
    assert.equal(job.includes('issues: write'), false)
  }
  assert.match(ui, /stripe-test-mode-screenshots/)
  assert.match(ui, /test-stripe-dist\/screenshots/)
  assert.match(issue, /issues: write/)
  assert.match(issue, /github\.event_name == 'schedule'/)
  assert.match(issue, /scripts\/stripe-test-mode-issue\.ts/)
  assert.match(issue, /needs\.checkout-ui\.outputs\.outcome == 'failure'/)
  const absent = decideSuite({ event: 'push', failed: true })
  const present = decideSuite({ event: 'schedule', failed: true })
  const passing = decideSuite({ event: 'schedule', failed: false })
  assert.equal(absent, '{"issue":false}')
  assert.equal(present, '{"issue":true}')
  assert.equal(passing, '{"issue":false}')
  const merged = mergeSuite([
    { title: 'API', summary: 'api failed sk_test_secret' },
    { title: 'Webhooks CLI', summary: 'cli failed' },
  ])
  assert.equal(merged.includes('sk_test_secret'), false)
  assert.match(merged, /## API/)
  assert.match(merged, /## Webhooks CLI/)
  assert.match(merged, /The summary was omitted because it contained a key shape/)
  const replaced = mergeSuite([
    { title: 'API', summary: 'first' },
    { title: 'API', summary: 'second' },
  ])
  assert.equal(replaced.includes('first'), false)
  assert.match(replaced, /second/)
})

function decideSuite(input: { event: string; failed: boolean }): string {
  const dir = mkdtempSync(join(tmpdir(), 'payvora-stripe-suite-'))
  const file = join(dir, 'input.json')
  writeFileSync(file, JSON.stringify(input))
  const result = spawnSync(process.execPath, ['--experimental-strip-types', join(root, 'scripts/stripe-test-mode-issue.ts'), '--fixture', file], {
    encoding: 'utf8',
  })
  assert.equal(result.status, 0, result.stderr || result.stdout)
  return result.stdout.trim()
}

function mergeSuite(sections: Array<{ title: string; summary: string }>): string {
  const dir = mkdtempSync(join(tmpdir(), 'payvora-stripe-merge-'))
  const file = join(dir, 'input.json')
  writeFileSync(file, JSON.stringify({ sections }))
  const result = spawnSync(process.execPath, ['--experimental-strip-types', join(root, 'scripts/stripe-test-mode-issue.ts'), '--merge-fixture', file], {
    encoding: 'utf8',
  })
  assert.equal(result.status, 0, result.stderr || result.stdout)
  return result.stdout
}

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
