import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import type { ReportEntry } from './types.js'

export function writeReport(path: string, runId: string, entries: ReportEntry[]): void {
  const jsonPath = path.endsWith('.md') ? path.replace(/\.md$/, '.json') : path.endsWith('.json') ? path : `${path}.json`
  const markdownPath = jsonPath.replace(/\.json$/, '.md')
  const json = JSON.stringify({ runId, entries }, null, 2)
  mkdirSync(dirname(resolve(jsonPath)), { recursive: true })
  writeFileSync(jsonPath, `${json}\n`)
  writeFileSync(markdownPath, `${markdownSummary(entries)}\n`)
}

export function markdownSummary(entries: ReportEntry[]): string {
  const lines = ['# Stripe test-mode report', '', '## Parity', '']
  const ids = [...new Set(entries.map((entry) => entry.id))]
  const mismatches: string[] = []
  for (const id of ids) {
    const fake = entries.find((entry) => entry.id === id && entry.backend === 'fake')
    const stripe = entries.find((entry) => entry.id === id && entry.backend === 'stripe')
    if (!fake || !stripe || fake.status === 'skipped' || stripe.status === 'skipped') {
      continue
    }
    if (fake.status !== stripe.status) {
      mismatches.push(`- ${id} ${stripe.status} on stripe and ${fake.status} on fake`)
    }
  }
  if (mismatches.length === 0) {
    lines.push('Every scenario that ran on both backends had the same result.')
  } else {
    lines.push(...mismatches)
  }
  lines.push('', '## Results', '')
  for (const entry of entries) {
    const reason = entry.reason ? ` — ${entry.reason}` : ''
    lines.push(`- ${entry.id} ${entry.backend} ${entry.status}${reason}`)
  }
  return lines.join('\n')
}

export function createRunId(): string {
  return `r${randomBytes(4).toString('hex')}`
}
