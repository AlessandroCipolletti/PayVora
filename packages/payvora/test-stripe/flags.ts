import type { SuiteFlags } from './types.js'

export function parseFlags(argv: string[]): SuiteFlags {
  const flags: SuiteFlags = { scenarios: [], features: [], tier: 'api', backend: 'stripe', events: 'poll', keep: false }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? ''
    if (arg === '--keep') {
      flags.keep = true
      continue
    }
    const value = argv[index + 1]
    if (arg === '--scenario' || arg === '--feature' || arg === '--tier' || arg === '--backend' || arg === '--events' || arg === '--report' || arg === '--concurrency') {
      if (!value || value.startsWith('--')) {
        throw new Error(`${arg} needs a value`)
      }
      index += 1
      if (arg === '--scenario') {
        flags.scenarios.push(value)
      }
      if (arg === '--feature') {
        flags.features.push(value)
      }
      if (arg === '--tier') {
        if (value !== 'api' && value !== 'checkout-ui' && value !== 'all') {
          throw new Error('--tier must be api, checkout-ui, or all')
        }
        flags.tier = value
      }
      if (arg === '--backend') {
        if (value !== 'fake' && value !== 'stripe' && value !== 'both') {
          throw new Error('--backend must be fake, stripe, or both')
        }
        flags.backend = value
      }
      if (arg === '--events') {
        if (value !== 'poll' && value !== 'cli') {
          throw new Error('--events must be poll or cli')
        }
        flags.events = value
      }
      if (arg === '--report') {
        flags.report = value
      }
      if (arg === '--concurrency') {
        const count = Number(value)
        if (!Number.isInteger(count) || count < 1) {
          throw new Error('--concurrency must be a positive integer')
        }
        flags.concurrency = count
      }
      continue
    }
    throw new Error(`Unknown argument ${arg}`)
  }
  return flags
}

export function loadEnvFile(text: string, env: NodeJS.ProcessEnv): void {
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) {
      continue
    }
    const body = trimmed.startsWith('export ') ? trimmed.slice('export '.length) : trimmed
    const eq = body.indexOf('=')
    if (eq === -1) {
      continue
    }
    const name = body.slice(0, eq).trim()
    let value = body.slice(eq + 1).trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    if (name && env[name] === undefined) {
      env[name] = value
    }
  }
}

export function isTestKey(key: string): boolean {
  return key.startsWith('sk_test_') || key.startsWith('rk_test_')
}
