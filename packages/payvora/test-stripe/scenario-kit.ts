import { featuresDisableCommand, featuresEnableCommand } from '../dist/cli/commands.js'
import { suiteAddress } from './address.js'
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

export async function getJson(ctx: ScenarioContext, path: string, accountId: string, role: 'owner' | 'admin' = 'owner'): Promise<{ status: number; json: Record<string, unknown> | null }> {
  const response = await fetch(`${ctx.http.baseUrl}${path}`, { headers: ownerHeaders(accountId, role) })
  const text = await response.text()
  return { status: response.status, json: text ? JSON.parse(text) as Record<string, unknown> : null }
}

export function daysLater(from: Date, days: number): Date {
  return new Date(from.getTime() + days * 24 * 60 * 60 * 1000)
}

export function monthLater(from: Date): Date {
  const next = new Date(from.getTime())
  next.setUTCMonth(next.getUTCMonth() + 1)
  return next
}

export async function enablePlannedFeature(databaseUrl: string, currentFeatures: string, id: string, apply: boolean, options: { grantNow?: boolean; failAfter?: number } = {}) {
  let last: unknown
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      return await featuresEnableCommand({
        PAYVORA_DATABASE_URL: databaseUrl,
        PAYVORA_FEATURES: currentFeatures,
        PAYVORA_STRIPE_MODE: 'fake',
      }, [id], { apply, grantNow: options.grantNow, failAfter: options.failAfter })
    } catch (error) {
      last = error
      const message = error instanceof Error ? error.message : ''
      if (!message.includes('SQLITE_BUSY') && !message.includes('database is locked')) {
        throw error
      }
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
  }
  throw last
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

export async function waitForCheckoutPaid(ctx: ScenarioContext, sessionId: string): Promise<void> {
  const stripe = ctx.payvora.stripe
  if (!stripe) {
    throw new Error('Stripe is not configured')
  }
  const deadline = Date.now() + 90_000
  while (Date.now() < deadline) {
    const session = await stripe.retrieveCheckoutSession(sessionId)
    if (session.status === 'complete') {
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  throw new Error('Checkout session did not complete')
}

export async function deliverUntil(ctx: ScenarioContext, ready: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    await ctx.events.deliverPendingEvents()
    if (await ready()) {
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  throw new Error('Payvora did not record the completed Checkout')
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

export async function subscribeTaxed(ctx: ScenarioContext, accountId: string, planId: string) {
  const session = await ctx.payvora.checkout.createSubscription({ accountId, planId, billingInterval: 'month', ...urls })
  const created = await ctx.payvora.accounts.get(accountId)
  if (!created?.stripeCustomerId) {
    throw new Error('Customer was not created')
  }
  await ctx.act.placeTaxAddress(created.stripeCustomerId)
  const address = await ctx.act.customerAddress(created.stripeCustomerId)
  ctx.assert.equal(address.line1, suiteAddress.line1)
  ctx.assert.equal(address.city, suiteAddress.city)
  ctx.assert.equal(address.state, suiteAddress.state)
  ctx.assert.equal(address.postalCode, suiteAddress.postalCode)
  ctx.assert.equal(address.country, suiteAddress.country)
  await ctx.act.completeCheckout(session.id)
  const account = await ctx.payvora.accounts.get(accountId)
  if (!account?.stripeSubscriptionId) {
    throw new Error('Subscription was not started')
  }
  return { account, sessionId: session.id }
}

export async function disablePlannedFeature(databaseUrl: string, currentFeatures: string, id: string, apply: boolean) {
  return featuresDisableCommand({
    PAYVORA_DATABASE_URL: databaseUrl,
    PAYVORA_FEATURES: currentFeatures,
    PAYVORA_STRIPE_MODE: 'fake',
  }, id, { apply })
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

export async function invoiceWithTotal(ctx: ScenarioContext, accountId: string, total: number) {
  const invoices = await ctx.payvora.invoices.list({ accountId, limit: 20 })
  const found = invoices.find((invoice) => invoice.total === total)
    ?? (total === 0 ? invoices.find((invoice) => typeof invoice.total === 'number' && invoice.total < 0) : undefined)
  if (!found) {
    throw new Error(`No invoice totaling ${total}; saw ${invoices.map((invoice) => String(invoice.total)).join(', ') || 'none'}`)
  }
  if (found.total === total) {
    ctx.assert.equal(found.subtotal, total)
    ctx.assert.equal(found.discount, 0)
    ctx.assert.equal(found.tax, 0)
  }
  return found
}

export function assertCharge(ctx: ScenarioContext, payment: { subtotalMinor: number | null; discountMinor: number | null; taxMinor: number | null; totalMinor: number | null; taxStatus: string | null }, amount: number, discount = 0) {
  ctx.assert.equal(payment.subtotalMinor, amount)
  ctx.assert.equal(payment.discountMinor, discount)
  ctx.assert.equal(payment.taxMinor, 0)
  ctx.assert.equal(payment.totalMinor, amount - discount)
  ctx.assert.equal(payment.taxStatus, 'not_applicable')
}

export function stripeTokenExpiry(daysAhead = 30): string {
  return new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000).toISOString()
}

export async function sendInvoiceContract(ctx: ScenarioContext, accountId: string, extra: { intervalCount?: number; fixedEndDate?: string; autoConvertToCardOnPay?: boolean; creditsPerPeriod?: number; unitAmountMinor?: number; interval?: 'day' | 'week' | 'month' | 'year' } = {}) {
  await ctx.payvora.accounts.ensure(accountId)
  await ctx.payvora.accounts.updateCustomer({ accountId, email: 'payvora-suite@example.com', name: 'Suite' })
  const created = await ctx.payvora.admin.createCustomContract({
    accountId,
    name: 'Contract',
    creditsPerPeriod: extra.creditsPerPeriod ?? 40,
    unitAmountMinor: extra.unitAmountMinor ?? 2500,
    currency: 'usd',
    interval: extra.interval ?? 'month',
    intervalCount: extra.intervalCount,
    fixedEndDate: extra.fixedEndDate,
    collectionMethod: 'send_invoice',
    autoConvertToCardOnPay: extra.autoConvertToCardOnPay,
  })
  const contract = created.contract as { id: string; stripeInvoiceId: string | null; stripeSubscriptionId: string | null; intervalCount: number } | null
  if (!contract?.stripeInvoiceId || !contract.stripeSubscriptionId) {
    throw new Error('Contract invoice was not created')
  }
  return { contractId: contract.id, invoiceId: contract.stripeInvoiceId, subscriptionId: contract.stripeSubscriptionId, intervalCount: contract.intervalCount }
}

export async function registerGuestService(ctx: ScenarioContext, id: string, amountMinor: number, mode: 'sync' | 'async' = 'sync', taxBehavior?: 'inclusive' | 'exclusive') {
  await ctx.payvora.registerService({
    id,
    version: '1.0',
    description: 'Document',
    inputSchema: { type: 'object', additionalProperties: true },
    pricing: { type: 'fixed', amountMinor, currency: 'usd', ...(taxBehavior ? { taxBehavior } : {}) },
    fulfillment: { mode, handler: async () => ({ ok: true }) },
  })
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
