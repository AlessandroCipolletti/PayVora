import type { ScenarioContext } from './types.js'

export const urls = { successUrl: 'https://app.test/success', cancelUrl: 'https://app.test/cancel' }

export function codeOf(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error) {
    return String((error as { code: unknown }).code)
  }
  return ''
}

export async function rejectionCode(run: () => Promise<unknown>): Promise<string> {
  try {
    await run()
  } catch (error) {
    return codeOf(error)
  }
  throw new Error('Expected Payvora to reject the call')
}

export function ownerHeaders(accountId: string, role: 'owner' | 'admin' = 'owner'): Record<string, string> {
  return { 'content-type': 'application/json', 'x-payvora-account': accountId, 'x-payvora-role': role }
}

export async function paidPlan(ctx: ScenarioContext, name: string, monthly: number, yearlyMonthly: number, credits = 0) {
  const plan = await ctx.payvora.catalog.upsertPlan({
    slug: ctx.ids.slug(name),
    name,
    creditsPerPeriod: credits,
    displayOrder: monthly,
    fullMonthlyListAmountCents: monthly + 1000,
    discountedMonthlyAmountCents: monthly,
    annualDisplayMonthlyAmountCents: yearlyMonthly,
  })
  await ctx.payvora.catalog.syncPlan(plan.id)
  return plan
}
