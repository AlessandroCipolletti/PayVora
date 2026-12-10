import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { repoRoot } from './repo-root.js'

const root = repoRoot(fileURLToPath(new URL('.', import.meta.url)))

function decide(input: { pinned: string; published?: string; error?: string }): { issue: boolean; error: string | null; published: string | null } {
  const dir = mkdtempSync(join(tmpdir(), 'payvora-stripe-watch-'))
  const file = join(dir, 'input.json')
  writeFileSync(file, JSON.stringify(input))
  const result = spawnSync(process.execPath, ['--experimental-strip-types', join(root, 'scripts/stripe-api-version.ts'), '--fixture', file], {
    encoding: 'utf8',
  })
  assert.equal(result.status, 0, result.stderr || result.stdout)
  return JSON.parse(result.stdout) as { issue: boolean; error: string | null; published: string | null }
}

test('a newer stable Stripe API version opens one issue and a preview does not', () => {
  const pinned = '2026-11-18.endive'
  assert.equal(decide({ pinned, published: '2026-12-01.clover' }).issue, true)
  assert.equal(decide({ pinned, published: pinned }).issue, false)
  assert.equal(decide({ pinned, published: '2026-10-01.acacia' }).issue, false)
  assert.equal(decide({ pinned, published: '2026-11-18.clover' }).issue, false)
  const preview = decide({ pinned, published: '2027-01-01.preview' })
  assert.equal(preview.issue, false)
  assert.equal(preview.error, null)
  const broken = decide({ pinned, published: 'not-a-version' })
  assert.equal(broken.issue, false)
  assert.ok(broken.error)
  const failed = decide({ pinned, error: 'npm registry returned 503' })
  assert.equal(failed.issue, false)
  assert.equal(failed.error, 'npm registry returned 503')
  const source = readFileSync(join(root, 'packages/payvora/src/stripe/version.ts'), 'utf8')
  const pin = source.match(/export const STRIPE_API_VERSION = '([^']+)'/)?.[1]
  const read = spawnSync(process.execPath, ['--experimental-strip-types', join(root, 'scripts/stripe-api-version.ts'), '--read-pin'], {
    encoding: 'utf8',
  })
  assert.equal(read.status, 0, read.stderr || read.stdout)
  assert.equal(read.stdout.trim(), pin)
  const workflow = readFileSync(join(root, '.github/workflows/stripe-api-version.yml'), 'utf8')
  assert.match(workflow, /The npm latest tag is the stable stripe release, not a preview/)
  assert.match(workflow, /ApiVersion is the Stripe-Version header that package sends/)
  assert.match(workflow, /workflow_dispatch:/)
  assert.match(workflow, /cron:/)
  assert.match(workflow, /issues: write/)
  assert.match(workflow, /github\.token/)
  assert.equal(workflow.includes('secrets.'), false)
  assert.equal(workflow.includes('STRIPE_API_VERSION'), false)
  assert.match(readFileSync(join(root, 'CHANGELOG.md'), 'utf8'), /A newer version opens one issue, and the pin stays unchanged/)
})
