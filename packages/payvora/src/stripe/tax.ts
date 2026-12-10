import { isPayvoraError, PayvoraError } from '../errors.js'

export const UNTAXED_RETRY_CODES = ['customer_tax_location_invalid', 'invalid_tax_location', 'stripe_tax_inactive'] as const

export type CustomerTaxStatus = 'supported' | 'unrecognized_location' | 'not_collecting' | 'failed'

export function stripeErrorCode(error: unknown): string | null {
  if (!isPayvoraError(error) || error.code !== 'STRIPE_ERROR') {
    return null
  }
  const code = error.details.code
  return typeof code === 'string' ? code : null
}

export function untaxedRetryCode(error: unknown, fallback: boolean): string | null {
  if (!fallback) {
    return null
  }
  const code = stripeErrorCode(error)
  if (!code || !UNTAXED_RETRY_CODES.includes(code as (typeof UNTAXED_RETRY_CODES)[number])) {
    return null
  }
  return code
}

export function rethrowTaxFailure(error: unknown, automaticTax: boolean): never {
  const code = stripeErrorCode(error)
  if (automaticTax && code && UNTAXED_RETRY_CODES.includes(code as (typeof UNTAXED_RETRY_CODES)[number])) {
    const type = isPayvoraError(error) ? error.details.type : undefined
    const message = error instanceof Error ? error.message : 'Stripe could not calculate tax.'
    throw new PayvoraError('TAX_CALCULATION_FAILED', { type, code }, message)
  }
  throw error
}

export async function withUntaxedRetry<T>(
  input: { automaticTax: boolean; fallback: boolean; idempotencyKey: string },
  run: (automaticTax: boolean, idempotencyKey: string, untaxedCode?: string) => Promise<T>,
): Promise<{ value: T; untaxedCode?: string }> {
  try {
    return { value: await run(input.automaticTax, input.idempotencyKey) }
  } catch (error) {
    const code = untaxedRetryCode(error, input.automaticTax && input.fallback)
    if (code) {
      return { value: await run(false, `${input.idempotencyKey}:notax`, code), untaxedCode: code }
    }
    rethrowTaxFailure(error, input.automaticTax)
  }
}

export function metadataWithUntaxed(metadata: Record<string, string>, untaxedCode?: string): Record<string, string> {
  if (!untaxedCode) {
    return metadata
  }
  return { ...metadata, untaxedCode }
}

export function taxMinor(taxable: number, rateBps: number, behavior: 'inclusive' | 'exclusive'): { tax: number; total: number } {
  const base = Math.max(0, Math.round(taxable))
  if (rateBps <= 0) {
    return { tax: 0, total: base }
  }
  if (behavior === 'inclusive') {
    return { tax: Math.round((base * rateBps) / (10000 + rateBps)), total: base }
  }
  const tax = Math.round((base * rateBps) / 10000)
  return { tax, total: base + tax }
}

export function sumAmountList(rows: unknown): number {
  if (!Array.isArray(rows)) {
    return 0
  }
  let total = 0
  for (const row of rows) {
    total += Number((row as { amount?: number } | null)?.amount ?? 0)
  }
  return total
}

export function isCustomerTaxStatus(value: unknown): value is CustomerTaxStatus {
  return value === 'supported' || value === 'unrecognized_location' || value === 'not_collecting' || value === 'failed'
}
