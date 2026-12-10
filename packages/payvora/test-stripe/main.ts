import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isTestKey, loadEnvFile, parseFlags } from './flags.js'
import { runSuite } from './run.js'
import { redact } from './safety.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const envPath = resolve(root, '.env')
if (existsSync(envPath)) {
  loadEnvFile(readFileSync(envPath, 'utf8'), process.env)
}

const key = process.env.PAYVORA_STRIPE_TEST_KEY?.trim() ?? ''
if (!key) {
  console.log('skipped: PAYVORA_STRIPE_TEST_KEY is not set')
  process.exit(0)
}
if (!isTestKey(key)) {
  console.error('refusing a key that is not sk_test_ or rk_test_')
  process.exit(1)
}

try {
  const flags = parseFlags(process.argv.slice(2))
  const code = await runSuite(flags, key)
  process.exit(code)
} catch (error) {
  const message = error instanceof Error ? error.message : 'Stripe test suite failed'
  console.error(redact(message, key))
  process.exit(1)
}
