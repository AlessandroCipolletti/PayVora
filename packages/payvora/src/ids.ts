import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { PayvoraError } from './errors.js'

export function createId(prefix: string): string {
  return `${prefix}_${randomBytes(16).toString('base64url')}`
}

export function createSecret(prefix: string): string {
  return `${prefix}_${randomBytes(32).toString('base64url')}`
}

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

export function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left)
  const b = Buffer.from(right)
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

export function nowIso(date = new Date()): string {
  return date.toISOString()
}

export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}

export function assertSafeAmount(amount: number, label = 'amount'): void {
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new PayvoraError('INVALID_AMOUNT', { field: label, amount })
  }
}
