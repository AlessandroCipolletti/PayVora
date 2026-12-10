import { spawnSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'

const ROUTINE = new Set(['version-update:semver-patch', 'version-update:semver-minor'])

export type AutoMergeInput = {
  author: string
  headSha: string
  ciSha: string
  messages: string[]
}

export function shouldAutoMerge(input: AutoMergeInput): boolean {
  if (input.author !== 'dependabot[bot]') {
    return false
  }
  if (!/^[0-9a-f]{40}$/.test(input.headSha) || input.headSha !== input.ciSha) {
    return false
  }
  const types = updateTypes(input.messages.join('\n'))
  if (types.length === 0) {
    return false
  }
  for (const type of types) {
    if (!ROUTINE.has(type)) {
      return false
    }
  }
  return true
}

function updateTypes(text: string): string[] {
  const types: string[] = []
  for (const line of text.split('\n')) {
    const match = line.match(/^[ \t]*update-type:[ \t]*"?([^"\s#]+)"?[ \t]*$/)
    if (match?.[1]) {
      types.push(match[1])
    }
  }
  return types
}

type PullRequestSummary = {
  number: number
  headRefOid: string
  author: { login?: string }
}

type PullRequestDetail = {
  body?: string
  commits?: Array<{ messageHeadline?: string; messageBody?: string }>
}

function gh(args: string[]): { status: number; stdout: string; stderr: string } {
  const result = spawnSync('gh', args, { encoding: 'utf8' })
  return { status: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

function writeOutput(values: Record<string, string>): void {
  const file = process.env.GITHUB_OUTPUT
  if (!file) {
    throw new Error('GITHUB_OUTPUT is missing')
  }
  appendFileSync(file, Object.entries(values).map(([key, value]) => `${key}=${value}`).join('\n') + '\n')
}

function isInput(value: unknown): value is AutoMergeInput {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false
  }
  const record = value as AutoMergeInput
  return typeof record.author === 'string'
    && typeof record.headSha === 'string'
    && typeof record.ciSha === 'string'
    && Array.isArray(record.messages)
    && record.messages.every((item) => typeof item === 'string')
}

function decide(): void {
  const ciSha = process.env.CI_SHA ?? ''
  const headBranch = process.env.HEAD_BRANCH ?? ''
  const repo = process.env.GITHUB_REPOSITORY ?? ''
  if (!repo || !headBranch) {
    writeOutput({ merge: 'false', number: '', sha: '' })
    return
  }
  const listed = gh(['pr', 'list', '--repo', repo, '--head', headBranch, '--state', 'open', '--json', 'number,author,headRefOid'])
  if (listed.status !== 0) {
    throw new Error(listed.stderr || 'gh pr list failed')
  }
  const pulls = JSON.parse(listed.stdout) as PullRequestSummary[]
  const matches = pulls.filter((pull) => {
    return pull.author?.login === 'dependabot[bot]' && pull.headRefOid === ciSha
  })
  const pull = matches[0]
  if (matches.length !== 1 || !pull || !/^[0-9]+$/.test(String(pull.number))) {
    writeOutput({ merge: 'false', number: '', sha: '' })
    return
  }
  const viewed = gh(['pr', 'view', String(pull.number), '--repo', repo, '--json', 'body,commits'])
  if (viewed.status !== 0) {
    throw new Error(viewed.stderr || 'gh pr view failed')
  }
  const detail = JSON.parse(viewed.stdout) as PullRequestDetail
  const messages = [detail.body ?? '']
  for (const commit of detail.commits ?? []) {
    messages.push(commit.messageHeadline ?? '')
    messages.push(commit.messageBody ?? '')
  }
  if (!shouldAutoMerge({ author: pull.author?.login ?? '', headSha: pull.headRefOid, ciSha, messages })) {
    writeOutput({ merge: 'false', number: '', sha: '' })
    return
  }
  writeOutput({ merge: 'true', number: String(pull.number), sha: pull.headRefOid })
}

function main(): void {
  const fixtureFlag = process.argv.indexOf('--fixture')
  if (fixtureFlag !== -1) {
    const file = process.argv[fixtureFlag + 1]
    if (!file) {
      throw new Error('missing fixture path')
    }
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
    if (!isInput(parsed)) {
      throw new Error('invalid fixture')
    }
    process.stdout.write(shouldAutoMerge(parsed) ? 'true\n' : 'false\n')
    return
  }
  if (process.argv.includes('--decide')) {
    decide()
    return
  }
  throw new Error('missing --fixture or --decide')
}

main()
