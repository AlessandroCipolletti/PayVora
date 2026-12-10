import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

type UsageEntry = {
  project: string
  since: string
  verification: {
    method: string
    url: string
    lastVerified: string | null
  }
  [key: string]: unknown
}

type Manifest = {
  productionUsage?: UsageEntry[]
  [key: string]: unknown
}

type Streak = {
  projects: Record<string, { consecutiveFailures: number }>
}

type FetchResult = {
  project: string
  ok: boolean
}

export type VerificationDecision = {
  changed: boolean
  issues: Array<{ project: string; projectId: string; url: string; consecutiveFailures: number }>
  streak: Streak
  verified: string[]
  manifest: Manifest
}

type DecideInput = {
  manifest: Manifest
  runDate: string
  event: 'schedule' | 'workflow_dispatch'
  results: FetchResult[]
  previous: Streak | null
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function projectId(project: string): string {
  return project.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

function copyStreak(previous: Streak | null): Streak {
  const projects: Streak['projects'] = {}
  for (const [id, value] of Object.entries(previous?.projects ?? {})) {
    projects[id] = { consecutiveFailures: value.consecutiveFailures }
  }
  return { projects }
}

export function decide(input: DecideInput): VerificationDecision {
  const manifest = structuredClone(input.manifest)
  const usage = manifest.productionUsage ?? []
  const streak = copyStreak(input.previous)
  const issues: VerificationDecision['issues'] = []
  const verified: string[] = []
  let changed = false
  const scheduled = input.event === 'schedule'
  for (const entry of usage) {
    if (entry.verification?.method !== 'endpoint') {
      continue
    }
    const id = projectId(entry.project)
    const result = input.results.find((item) => item.project === entry.project)
    const ok = result?.ok === true
    const beforeSince = input.runDate < entry.since
    if (ok && !beforeSince) {
      if (entry.verification.lastVerified !== input.runDate) {
        entry.verification.lastVerified = input.runDate
        changed = true
      }
      verified.push(entry.project)
      if (scheduled) {
        streak.projects[id] = { consecutiveFailures: 0 }
      }
      continue
    }
    if (!ok && scheduled && !beforeSince) {
      const consecutiveFailures = (input.previous?.projects[id]?.consecutiveFailures ?? 0) + 1
      streak.projects[id] = { consecutiveFailures }
      if (consecutiveFailures >= 2) {
        issues.push({
          project: entry.project,
          projectId: id,
          url: entry.verification.url,
          consecutiveFailures,
        })
      }
    }
  }
  return { changed, issues, streak, verified, manifest }
}

export function acceptsLibrary(body: unknown): boolean {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return false
  }
  return (body as { library?: unknown }).library === 'payvora'
}

async function fetchLibrary(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, {
      headers: { accept: 'application/json' },
      redirect: 'follow',
      signal: AbortSignal.timeout(10000),
    })
    if (!response.ok) {
      return false
    }
    return acceptsLibrary(await response.json())
  } catch {
    return false
  }
}

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(name)
  if (index === -1) {
    return undefined
  }
  return process.argv[index + 1]
}

function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(file, 'utf8')) as T
}

function writeManifest(manifest: Manifest): void {
  const text = `${JSON.stringify(manifest, null, 2)}\n`
  writeFileSync(join(root, 'docs/agents/capabilities.json'), text)
  writeFileSync(join(root, 'packages/payvora/capabilities.json'), text)
}

function refreshReadmes(): void {
  const rendered = spawnSync(process.execPath, ['--experimental-strip-types', join(root, 'scripts/readme-regions.ts')], {
    cwd: root,
    encoding: 'utf8',
  })
  if (rendered.status !== 0) {
    throw new Error(rendered.stderr || rendered.stdout || 'readme regions failed')
  }
}

function gh(args: string[]): { status: number; stdout: string; stderr: string } {
  const result = spawnSync('gh', args, { encoding: 'utf8' })
  return { status: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

function publish(decision: VerificationDecision, event: string): void {
  if (decision.changed) {
    const checkout = spawnSync('git', ['checkout', '-B', 'verify-production-usage'], { cwd: root, encoding: 'utf8' })
    if ((checkout.status ?? 1) !== 0) {
      throw new Error(checkout.stderr || 'git checkout failed')
    }
    const add = spawnSync('git', ['add', 'docs/agents/capabilities.json', 'packages/payvora/capabilities.json', 'README.md', 'packages/payvora/README.md'], { cwd: root, encoding: 'utf8' })
    if ((add.status ?? 1) !== 0) {
      throw new Error(add.stderr || 'git add failed')
    }
    const quiet = spawnSync('git', ['diff', '--cached', '--quiet'], { cwd: root })
    if ((quiet.status ?? 1) !== 0) {
      const commit = spawnSync('git', ['-c', 'user.name=github-actions[bot]', '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com', 'commit', '-m', 'Record the production verification date.'], { cwd: root, encoding: 'utf8' })
      if ((commit.status ?? 1) !== 0) {
        throw new Error(commit.stderr || 'git commit failed')
      }
      spawnSync('git', ['fetch', 'origin', 'verify-production-usage'], { cwd: root })
      const push = spawnSync('git', ['push', '--force-with-lease', 'origin', 'HEAD:verify-production-usage'], { cwd: root, encoding: 'utf8' })
      if ((push.status ?? 1) !== 0) {
        throw new Error(push.stderr || 'git push failed')
      }
      const title = 'Record the production verification date'
      const listed = gh(['pr', 'list', '--head', 'verify-production-usage', '--json', 'number', '--jq', '.[0].number'])
      if (listed.status !== 0) {
        throw new Error(listed.stderr || 'gh pr list failed')
      }
      if (!listed.stdout.trim()) {
        const projects = decision.verified.join(', ')
        const body = `Set verification.lastVerified for ${projects}. No other field changed.`
        const created = gh(['pr', 'create', '--base', 'main', '--head', 'verify-production-usage', '--title', title, '--body', body])
        if (created.status !== 0) {
          throw new Error(created.stderr || 'gh pr create failed')
        }
      }
    }
  }
  if (event !== 'schedule') {
    return
  }
  for (const issue of decision.issues) {
    const title = `Production verification failed for ${issue.project}`
    const body = [
      `The scheduled check of ${issue.url} did not return the library name payvora.`,
      '',
      `Consecutive monthly failures: ${issue.consecutiveFailures}.`,
      '',
      'The productionUsage entry was left unchanged.',
    ].join('\n')
    const listed = gh(['issue', 'list', '--state', 'open', '--limit', '20', '--search', `${title} in:title`, '--json', 'number,title'])
    if (listed.status !== 0) {
      throw new Error(listed.stderr || 'gh issue list failed')
    }
    const open = JSON.parse(listed.stdout || '[]') as Array<{ number: number; title: string }>
    const existing = open.find((item) => item.title === title)
    if (existing) {
      const edited = gh(['issue', 'edit', String(existing.number), '--body', body])
      if (edited.status !== 0) {
        throw new Error(edited.stderr || 'gh issue edit failed')
      }
      continue
    }
    const created = gh(['issue', 'create', '--title', title, '--body', body])
    if (created.status !== 0) {
      throw new Error(created.stderr || 'gh issue create failed')
    }
  }
}

async function main(): Promise<void> {
  const classifyPath = arg('--classify')
  if (classifyPath) {
    process.stdout.write(acceptsLibrary(readJson<unknown>(classifyPath)) ? 'true\n' : 'false\n')
    return
  }
  const fixturePath = arg('--fixture')
  if (fixturePath) {
    const fixture = readJson<DecideInput>(fixturePath)
    process.stdout.write(`${JSON.stringify(decide(fixture))}\n`)
    return
  }
  const publishPath = arg('--publish')
  if (publishPath) {
    const decision = readJson<VerificationDecision>(publishPath)
    const event = arg('--event') ?? ''
    publish(decision, event)
    return
  }
  const event = arg('--event')
  if (event !== 'schedule' && event !== 'workflow_dispatch') {
    throw new Error('--event must be schedule or workflow_dispatch')
  }
  const runDate = arg('--date') ?? new Date().toISOString().slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(runDate)) {
    throw new Error('--date must be YYYY-MM-DD')
  }
  const manifest = readJson<Manifest>(join(root, 'docs/agents/capabilities.json'))
  const previousPath = arg('--previous')
  const previous = previousPath && existsSync(previousPath) ? readJson<Streak>(previousPath) : null
  const results: FetchResult[] = []
  for (const entry of manifest.productionUsage ?? []) {
    if (entry.verification?.method !== 'endpoint') {
      continue
    }
    const ok = await fetchLibrary(entry.verification.url)
    results.push({ project: entry.project, ok })
  }
  const decision = decide({ manifest, runDate, event, results, previous })
  if (decision.changed) {
    writeManifest(decision.manifest)
    refreshReadmes()
  }
  const streakOut = arg('--streak-out')
  if (streakOut && event === 'schedule') {
    writeFileSync(streakOut, `${JSON.stringify(decision.streak, null, 2)}\n`)
  }
  const resultOut = arg('--result-out')
  if (resultOut) {
    writeFileSync(resultOut, `${JSON.stringify({ changed: decision.changed, issues: decision.issues, verified: decision.verified, streak: decision.streak }, null, 2)}\n`)
  }
}

const invoked = process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href
if (invoked) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}
