import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const packageJson = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../package.json'), 'utf8')) as { version: string }

export function libraryVersion(): string {
  return packageJson.version
}

export function libraryMajorVersion(): string {
  const major = packageJson.version.split('.')[0]
  return major && major.length > 0 ? major : packageJson.version
}
