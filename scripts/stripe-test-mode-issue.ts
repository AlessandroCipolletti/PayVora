import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

export const suiteIssueTitle = 'Stripe test-mode suite failed'

export type SuiteIssueInput = {
  event: string
  failed: boolean
}

export type SuiteIssueSection = {
  title: string
  summary: string
}

const intro = [
  'The scheduled Stripe test-mode suite failed.',
  '',
  'The report artifact lists the scenario results. It has no request bodies and no key.',
].join('\n')

export function decideSuiteIssue(input: SuiteIssueInput): { issue: boolean } {
  return { issue: input.event === 'schedule' && input.failed }
}

export function safeSummary(summary: string): string {
  if (/(?:sk|rk)_(?:live|test)_/.test(summary)) {
    return 'The summary was omitted because it contained a key shape.'
  }
  return summary.trim()
}

export function mergeSuiteIssue(existing: string, section: string, summary: string): string {
  const safe = safeSummary(summary)
  const heading = `## ${section}`
  const block = safe.length > 0 ? `${heading}\n\n${safe}` : heading
  const source = existing.trim()
  const base = source.length > 0 ? source : intro
  const pattern = new RegExp(`\\n*## ${escapeRegExp(section)}[\\s\\S]*?(?=\\n## |$)`)
  if (pattern.test(base)) {
    return base.replace(pattern, `\n\n${block}`).replace(/\n{3,}/g, '\n\n').trim()
  }
  return `${base}\n\n${block}`
}

export function suiteIssueDocument(sections: SuiteIssueSection[]): string {
  let body = ''
  for (const section of sections) {
    body = mergeSuiteIssue(body, section.title, section.summary)
  }
  return body
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function gh(args: string[]): { status: number; stdout: string; stderr: string } {
  const result = spawnSync('gh', args, { encoding: 'utf8' })
  return { status: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

function openOrUpdate(body: string): void {
  const listed = gh(['issue', 'list', '--state', 'open', '--limit', '20', '--search', `${suiteIssueTitle} in:title`, '--json', 'number,title'])
  if (listed.status !== 0) {
    throw new Error(listed.stderr || 'gh issue list failed')
  }
  const open = JSON.parse(listed.stdout || '[]') as Array<{ number: number; title: string }>
  const existing = open.find((item) => item.title === suiteIssueTitle)
  if (existing) {
    const edited = gh(['issue', 'edit', String(existing.number), '--body', body])
    if (edited.status !== 0) {
      throw new Error(edited.stderr || 'gh issue edit failed')
    }
    return
  }
  const created = gh(['issue', 'create', '--title', suiteIssueTitle, '--body', body])
  if (created.status !== 0) {
    throw new Error(created.stderr || 'gh issue create failed')
  }
}

function readSummary(path: string | undefined): string {
  if (!path) {
    return ''
  }
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return ''
  }
}

function failedSections(): SuiteIssueSection[] {
  const sections: SuiteIssueSection[] = []
  if (process.env.API_FAILED === 'true') {
    sections.push({ title: 'API', summary: readSummary(process.env.STRIPE_REPORT_API) || 'The API job failed and did not write a summary.' })
  }
  if (process.env.CLI_FAILED === 'true') {
    sections.push({ title: 'Webhooks CLI', summary: readSummary(process.env.STRIPE_REPORT_CLI) || 'The webhook CLI job failed and did not write a summary.' })
  }
  if (process.env.UI_FAILED === 'true') {
    sections.push({ title: 'Checkout UI', summary: readSummary(process.env.STRIPE_REPORT_UI) || 'The Checkout UI job failed and did not write a summary.' })
  }
  return sections
}

function main(): void {
  const fixtureFlag = process.argv.indexOf('--fixture')
  if (fixtureFlag !== -1) {
    const file = process.argv[fixtureFlag + 1]
    if (!file) {
      throw new Error('missing fixture path')
    }
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as SuiteIssueInput
    process.stdout.write(`${JSON.stringify(decideSuiteIssue(parsed))}\n`)
    return
  }
  const mergeFlag = process.argv.indexOf('--merge-fixture')
  if (mergeFlag !== -1) {
    const file = process.argv[mergeFlag + 1]
    if (!file) {
      throw new Error('missing fixture path')
    }
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as { sections: SuiteIssueSection[] }
    process.stdout.write(suiteIssueDocument(parsed.sections))
    return
  }
  const decision = decideSuiteIssue({
    event: process.env.GITHUB_EVENT_NAME ?? '',
    failed: process.argv.includes('--failed'),
  })
  if (!decision.issue) {
    return
  }
  const sections = failedSections()
  openOrUpdate(sections.length > 0 ? suiteIssueDocument(sections) : intro)
}

const invoked = process.argv[1] !== undefined && process.argv[1].endsWith('stripe-test-mode-issue.ts')
if (invoked) {
  try {
    main()
  } catch (caught: unknown) {
    console.error(caught instanceof Error ? caught.message : String(caught))
    process.exit(1)
  }
}
