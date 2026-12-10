import type { ScenarioContext } from './types.js'

export const urls = { successUrl: 'https://app.test/success', cancelUrl: 'https://app.test/cancel' }

export function forAccount(accountId: string) {
  return (event: { accountId?: string | null }) => event.accountId === accountId
}

export function assertInvoiceEvent(ctx: ScenarioContext, event: { data?: Record<string, unknown> }, amount: number) {
  const data = event.data ?? {}
  ctx.assert.equal(data.subtotalMinor, amount)
  ctx.assert.equal(data.discountMinor, 0)
  ctx.assert.equal(data.taxMinor, 0)
  ctx.assert.equal(data.totalMinor, amount)
  ctx.assert.equal(data.taxStatus, 'not_applicable')
}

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

export async function postJson(ctx: ScenarioContext, path: string, accountId: string, body: Record<string, unknown> = {}): Promise<{ status: number; json: Record<string, unknown> | null }> {
  const response = await fetch(`${ctx.http.baseUrl}${path}`, {
    method: 'POST',
    headers: ownerHeaders(accountId),
    body: JSON.stringify(body),
  })
  const text = await response.text()
  return { status: response.status, json: text ? JSON.parse(text) as Record<string, unknown> : null }
}

export async function subscribe(ctx: ScenarioContext, accountId: string, planId: string) {
  const session = await ctx.payvora.checkout.createSubscription({ accountId, planId, billingInterval: 'month', ...urls })
  await ctx.act.completeCheckout(session.id)
  const account = await ctx.payvora.accounts.get(accountId)
  if (!account?.stripeSubscriptionId) {
    throw new Error('Subscription was not started')
  }
  return account
}

export async function paymentIds(ctx: ScenarioContext, accountId: string, type: string): Promise<Set<string>> {
  const page = await ctx.payvora.store.listPayments({ accountId, type, limit: 20 })
  return new Set(page.items.map((item) => String(item.id)))
}

export async function paymentOf(ctx: ScenarioContext, accountId: string, type: string, previous?: Set<string>) {
  const page = await ctx.payvora.store.listPayments({ accountId, type, limit: 20 })
  const payment = previous ? page.items.find((item) => !previous.has(String(item.id))) : page.items[0]
  if (!payment) {
    throw new Error(`No ${type} payment was recorded`)
  }
  return payment
}

export function assertCharge(ctx: ScenarioContext, payment: { subtotalMinor: number | null; discountMinor: number | null; taxMinor: number | null; totalMinor: number | null; taxStatus: string | null }, amount: number, discount = 0) {
  ctx.assert.equal(payment.subtotalMinor, amount)
  ctx.assert.equal(payment.discountMinor, discount)
  ctx.assert.equal(payment.taxMinor, 0)
  ctx.assert.equal(payment.totalMinor, amount - discount)
  ctx.assert.equal(payment.taxStatus, 'not_applicable')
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
