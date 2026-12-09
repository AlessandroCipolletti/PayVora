import { PayvoraError } from '../../errors.js'
import type { LedgerRow, PlanRow } from '../../storage/store.js'

export function positive(amount: number, code: 'INVALID_AMOUNT' = 'INVALID_AMOUNT'): void {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new PayvoraError(code, { amount })
}

export function nonNegative(amount: number): void {
  if (!Number.isSafeInteger(amount) || amount < 0) throw new PayvoraError('INVALID_AMOUNT', { amount })
}
export function discountMinor(subtotal: number, discount: { percentOff?: number | null; amountOffCents?: number | null } | null): number {
  if (!discount) return 0
  if (discount.percentOff) return Math.floor((subtotal * discount.percentOff) / 100)
  if (discount.amountOffCents) return Math.min(subtotal, discount.amountOffCents)
  return 0
}

export function publicPlan(plan: PlanRow) {
  return {
    id: plan.id,
    slug: plan.slug,
    name: plan.name,
    creditsPerPeriod: plan.creditsPerPeriod,
    currency: plan.currency,
    displayOrder: plan.displayOrder,
    monthly: { listAmountCents: plan.fullMonthlyListAmountCents, promotionalAmountCents: plan.discountedMonthlyAmountCents },
    yearly: { listAmountCents: plan.fullMonthlyListAmountCents, promotionalAmountCents: plan.annualDisplayMonthlyAmountCents, billedAmountCents: plan.annualDisplayMonthlyAmountCents * 12 },
    topUpPackCredits: plan.topUpPackCredits,
    topUpPackAmountCents: plan.topUpPackAmountCents,
  }
}

export function ledgerResult(row: LedgerRow, replayed: boolean) {
  return { balanceAfter: row.balanceAfter, amount: row.amount, idempotencyKey: row.idempotencyKey, replayed, kind: row.kind }
}

export function validateInput(schema: Record<string, any>, input: Record<string, unknown>): void {
  if (schema.type === 'object') {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new PayvoraError('INVALID_INPUT')
    for (const key of schema.required ?? []) {
      if (!(key in input)) throw new PayvoraError('INVALID_INPUT', { field: key })
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(input)) {
        if (!schema.properties?.[key]) throw new PayvoraError('INVALID_INPUT', { field: key })
      }
    }
    for (const [key, property] of Object.entries<any>(schema.properties ?? {})) {
      if (!(key in input) || !property) continue
      const value = input[key]
      if (property.type === 'string' && typeof value !== 'string') throw new PayvoraError('INVALID_INPUT', { field: key })
      if (property.type === 'string' && property.maxLength && String(value).length > property.maxLength) throw new PayvoraError('INVALID_INPUT', { field: key })
      if (property.type === 'integer' && !Number.isInteger(value)) throw new PayvoraError('INVALID_INPUT', { field: key })
      if (property.type === 'number' && typeof value !== 'number') throw new PayvoraError('INVALID_INPUT', { field: key })
    }
  }
}

export function disputeBlocksRefund(status: string | null | undefined): boolean {
  if (!status) return false
  return !['won', 'lost', 'warning_closed', 'charge_refunded'].includes(status)
}
