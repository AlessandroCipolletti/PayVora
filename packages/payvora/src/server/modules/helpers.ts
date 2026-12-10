import { PayvoraError } from '../../errors.js'
import type { LedgerRow, PlanRow } from '../../storage/store.js'
import { checkJsonSchema } from '../../validation/schema.js'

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

export function validateInput(schema: Record<string, unknown>, input: Record<string, unknown>): void {
  checkJsonSchema(schema, input)
}

export function disputeBlocksRefund(status: string | null | undefined): boolean {
  if (!status) return false
  return !['won', 'lost', 'warning_closed', 'charge_refunded'].includes(status)
}
