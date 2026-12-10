import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isStripeApiVersion } from '../packages/payvora/src/stripe/version.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const pinPath = join(root, 'packages/payvora/src/stripe/version.ts')
const registryLatest = 'https://registry.npmjs.org/stripe/latest'
const issueTitle = 'Pinned Stripe API version is behind the official SDK'

export type WatchInput = {
  pinned: string
  published?: string
  error?: string
}

export type WatchDecision = {
  issue: boolean
  pinned: string
  published: string | null
  error: string | null
}

export function readPinned(source: string): string | null {
  const match = source.match(/export const STRIPE_API_VERSION = '([^']+)'/)
  return match?.[1] ?? null
}

export function decideWatch(input: WatchInput): WatchDecision {
  if (input.error) {
    return { issue: false, pinned: input.pinned, published: input.published ?? null, error: input.error }
  }
  const published = input.published ?? ''
  if (!published) {
    return { issue: false, pinned: input.pinned, published: null, error: 'ApiVersion was missing' }
  }
  if (published.endsWith('.preview')) {
    return { issue: false, pinned: input.pinned, published, error: null }
  }
  if (!isStripeApiVersion(published) || !isStripeApiVersion(input.pinned)) {
    return { issue: false, pinned: input.pinned, published, error: `could not compare ${input.pinned} with ${published}` }
  }
  return {
    issue: published.slice(0, 10) > input.pinned.slice(0, 10),
    pinned: input.pinned,
    published,
    error: null,
  }
}

function gh(args: string[]): { status: number; stdout: string; stderr: string } {
  const result = spawnSync('gh', args, { encoding: 'utf8' })
  return { status: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

function extractApiVersion(bytes: Buffer): string {
  const dir = mkdtempSync(join(tmpdir(), 'payvora-stripe-'))
  const archive = join(dir, 'stripe.tgz')
  try {
    writeFileSync(archive, bytes)
    const result = spawnSync('tar', ['-xOzf', archive, 'package/esm/apiVersion.js'], { encoding: 'utf8' })
    if ((result.status ?? 1) !== 0) {
      throw new Error(result.stderr || 'tar could not read ApiVersion')
    }
    const match = result.stdout.match(/export const ApiVersion = '([^']+)'/)
    if (!match?.[1]) {
      throw new Error('ApiVersion was not in the published stripe package')
    }
    return match[1]
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

async function fetchPublished(): Promise<string> {
  const response = await fetch(registryLatest, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(10000),
  })
  if (!response.ok) {
    throw new Error(`npm registry returned ${response.status}`)
  }
  const pack = await response.json() as { dist?: { tarball?: unknown } }
  const tarball = pack.dist?.tarball
  if (typeof tarball !== 'string' || !tarball.startsWith('https://registry.npmjs.org/')) {
    throw new Error('npm registry response did not include the stripe tarball')
  }
  const file = await fetch(tarball, { signal: AbortSignal.timeout(20000) })
  if (!file.ok || !file.url.startsWith('https://registry.npmjs.org/')) {
    throw new Error(`stripe package download returned ${file.status}`)
  }
  return extractApiVersion(Buffer.from(await file.arrayBuffer()))
}

function openIssue(pinned: string, published: string): void {
  const body = [
    `The pinned Stripe API version is ${pinned}.`,
    `The latest stable stripe package publishes ApiVersion ${published}. That constant is the Stripe-Version header the official SDK sends.`,
    '',
    'https://docs.stripe.com/changelog',
    '',
    'The pin was left unchanged.',
  ].join('\n')
  const listed = gh(['issue', 'list', '--state', 'open', '--limit', '20', '--search', `${issueTitle} in:title`, '--json', 'number,title'])
  if (listed.status !== 0) {
    throw new Error(listed.stderr || 'gh issue list failed')
  }
  const open = JSON.parse(listed.stdout || '[]') as Array<{ number: number; title: string }>
  const existing = open.find((item) => item.title === issueTitle)
  if (existing) {
    const edited = gh(['issue', 'edit', String(existing.number), '--body', body])
    if (edited.status !== 0) {
      throw new Error(edited.stderr || 'gh issue edit failed')
    }
    return
  }
  const created = gh(['issue', 'create', '--title', issueTitle, '--body', body])
  if (created.status !== 0) {
    throw new Error(created.stderr || 'gh issue create failed')
  }
}

async function main(): Promise<void> {
  const fixtureFlag = process.argv.indexOf('--fixture')
  if (fixtureFlag !== -1) {
    const file = process.argv[fixtureFlag + 1]
    if (!file) {
      throw new Error('missing fixture path')
    }
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as WatchInput
    process.stdout.write(`${JSON.stringify(decideWatch(parsed))}\n`)
    return
  }
  if (process.argv.includes('--read-pin')) {
    const pinned = readPinned(readFileSync(pinPath, 'utf8'))
    if (!pinned) {
      throw new Error('STRIPE_API_VERSION was not found')
    }
    process.stdout.write(`${pinned}\n`)
    return
  }
  const pinned = readPinned(readFileSync(pinPath, 'utf8'))
  if (!pinned) {
    console.error('STRIPE_API_VERSION was not found')
    return
  }
  let published: string | undefined
  let error: string | undefined
  try {
    published = await fetchPublished()
  } catch (caught) {
    error = caught instanceof Error ? caught.message : String(caught)
  }
  const decision = decideWatch({ pinned, published, error })
  process.stdout.write(`${JSON.stringify(decision)}\n`)
  if (decision.error) {
    console.error(decision.error)
    return
  }
  if (!decision.issue || !decision.published) {
    return
  }
  openIssue(decision.pinned, decision.published)
}

main().catch((caught: unknown) => {
  console.error(caught instanceof Error ? caught.message : String(caught))
  process.exit(1)
})
