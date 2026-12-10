import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { FEATURE_PRESETS, type FeaturePresetName } from './registry.js'

const SKIP_DIRECTORIES = new Set(['node_modules', 'dist', '.git', 'coverage', '.next', 'test-dist', 'build'])
const SOURCE_FILE = /\.(ts|tsx|js|jsx|mjs|cjs)$/

export interface PresetSuggestion {
  preset: FeaturePresetName
  signal: string
}

export function suggestPreset(cwd: string): PresetSuggestion {
  for (const name of ['.env', '.env.payvora.example']) {
    const value = featureLine(path.join(cwd, name))
    if (!value) {
      continue
    }
    if (Object.prototype.hasOwnProperty.call(FEATURE_PRESETS, value)) {
      return { preset: value as FeaturePresetName, signal: `PAYVORA_FEATURES=${value} in ${name}` }
    }
    const matched = presetForIds(value.split(',').map((part) => part.trim()).filter((part) => part.length > 0))
    if (matched) {
      return { preset: matched, signal: `PAYVORA_FEATURES matches ${matched} in ${name}` }
    }
  }
  const text = readHostSources(cwd)
  const named = namedPreset(text)
  if (named) {
    return named
  }
  const paid = /quotes\.create|orders\.create|pay\/spt|pay\/mpp|agent-payments|guest-orders/.test(text)
  const credits = /tryDebit|credits\.debit|\/v1\/credits\/|credit ledger/.test(text)
  const subscriptions = /createSubscription|\/v1\/portal|subscriptions\.change/.test(text)
  if (paid && (credits || subscriptions)) {
    return { preset: 'all', signal: 'host files use guest orders and subscriptions' }
  }
  if (paid) {
    return { preset: 'paid-api', signal: 'host files use guest orders' }
  }
  if (credits && subscriptions) {
    return { preset: 'saas-credits', signal: 'host files use subscriptions and credits' }
  }
  if (credits) {
    return { preset: 'credits-only', signal: 'host files use credits' }
  }
  if (subscriptions) {
    return { preset: 'saas', signal: 'host files use subscriptions' }
  }
  return { preset: 'all', signal: 'no feature-specific host files' }
}

function namedPreset(text: string): PresetSuggestion | null {
  const found = new Map<FeaturePresetName, string>()
  for (const match of text.matchAll(/features:\s*['"]([^'"]+)['"]/g)) {
    const value = match[1]?.trim() ?? ''
    if (!value) {
      continue
    }
    const preset = Object.prototype.hasOwnProperty.call(FEATURE_PRESETS, value)
      ? value as FeaturePresetName
      : presetForIds(value.split(',').map((part) => part.trim()).filter((part) => part.length > 0))
    if (!preset) {
      continue
    }
    found.set(preset, value)
  }
  const names = [...found.keys()]
  const only = names[0]
  if (names.length === 1 && only) {
    return { preset: only, signal: `features: '${found.get(only)}' in host code` }
  }
  if (names.length > 1) {
    return { preset: 'all', signal: 'host files name more than one feature set' }
  }
  return null
}

function featureLine(file: string): string | null {
  if (!existsSync(file)) {
    return null
  }
  const line = readFileSync(file, 'utf8').split('\n').find((entry) => entry.trim().startsWith('PAYVORA_FEATURES='))
  if (!line) {
    return null
  }
  return line.slice(line.indexOf('=') + 1).trim()
}

function presetForIds(ids: readonly string[]): FeaturePresetName | null {
  const selected = new Set(ids)
  const names = Object.keys(FEATURE_PRESETS) as FeaturePresetName[]
  for (const name of names) {
    const preset = FEATURE_PRESETS[name]
    if (preset.length === selected.size && preset.every((id) => selected.has(id))) {
      return name
    }
  }
  return null
}

function readHostSources(cwd: string): string {
  const chunks: string[] = []
  const stack = [cwd]
  let files = 0
  while (stack.length > 0 && files < 200) {
    const dir = stack.pop()
    if (!dir) {
      continue
    }
    let names: string[] = []
    try {
      names = readdirSync(dir)
    } catch {
      continue
    }
    for (const name of names) {
      if (SKIP_DIRECTORIES.has(name)) {
        continue
      }
      const full = path.join(dir, name)
      let info
      try {
        info = statSync(full)
      } catch {
        continue
      }
      if (info.isDirectory()) {
        stack.push(full)
        continue
      }
      if (!SOURCE_FILE.test(name) || info.size > 200_000 || files >= 200) {
        continue
      }
      files += 1
      try {
        chunks.push(readFileSync(full, 'utf8'))
      } catch {
        continue
      }
    }
  }
  return chunks.join('\n')
}
