import { PayvoraError } from '../../errors.js'
import { metadataWithUntaxed } from '../../stripe/tax.js'
import type { StripePort } from '../../stripe/types.js'
import type { ModuleHost } from './host.js'

export async function recordChargedUntaxed(host: ModuleHost, input: { accountId: string | null; path: string; code: string; amount: number }): Promise<void> {
  const store = await host.use()
  await store.audit({ accountId: input.accountId, action: 'tax.charged_untaxed', payload: { path: input.path, code: input.code, amount: input.amount } })
  await host.recordEvent({
    type: 'tax.charged_untaxed',
    accountId: input.accountId,
    correlationId: input.path,
    data: { path: input.path, code: input.code, amount: input.amount },
  })
}

async function offSessionAutomaticTax(host: ModuleHost, input: { customerId: string; accountId: string | null; path: string; amount: number }): Promise<{ automaticTax: boolean; untaxedCode?: string }> {
  const tax = host.config.stripe.tax
  if (tax.mode !== 'stripe_tax') {
    return { automaticTax: false }
  }
  const location = await host.requireStripe().retrieveCustomerTax(input.customerId)
  if (location.status === 'failed') {
    throw new PayvoraError('STRIPE_ERROR', { type: 'tax', code: 'failed', customerId: input.customerId, path: input.path }, 'Stripe could not determine the tax location.')
  }
  if (location.status !== 'unrecognized_location') {
    return { automaticTax: true }
  }
  if (tax.onCalculationError === 'charge_untaxed') {
    return { automaticTax: false, untaxedCode: 'unrecognized_location' }
  }
  await host.recordEvent({
    type: 'tax.location_missing',
    accountId: input.accountId,
    correlationId: input.customerId,
    data: { customerId: input.customerId, path: input.path },
  })
  throw new PayvoraError('TAX_LOCATION_MISSING', { accountId: input.accountId, customerId: input.customerId, path: input.path }, 'The customer tax location is missing.')
}

function taxFlags(host: ModuleHost, automaticTax: boolean) {
  return { automaticTax, automaticTaxFallback: automaticTax && host.config.stripe.tax.onCalculationError === 'charge_untaxed' }
}

async function noteUntaxed(host: ModuleHost, input: { accountId: string | null; path: string; code?: string; amount: number }): Promise<void> {
  if (!input.code) {
    return
  }
  await recordChargedUntaxed(host, { accountId: input.accountId, path: input.path, code: input.code, amount: input.amount })
}

export async function taxedCheckout(host: ModuleHost, input: Parameters<StripePort['createCheckoutSession']>[0] & { amountMinor?: number }) {
  const { amountMinor, ...sessionInput } = input
  const tax = host.config.stripe.tax
  const session = await host.requireStripe().createCheckoutSession({
    ...sessionInput,
    automaticTax: tax.mode === 'stripe_tax',
    automaticTaxFallback: tax.onCalculationError === 'charge_untaxed',
    billingAddressCollection: tax.billingAddressCollection,
    collectTaxIds: tax.collectTaxIds,
  })
  if (session.untaxedCode) {
    await recordChargedUntaxed(host, { accountId: sessionInput.metadata.accountId || null, path: 'checkout', code: session.untaxedCode, amount: amountMinor ?? 0 })
  }
  return session
}

export async function taxedPayOffSession(host: ModuleHost, input: Parameters<StripePort['payOffSession']>[0] & { accountId: string | null; path: string; amountMinor?: number }) {
  const { accountId, path, amountMinor, ...payment } = input
  const decision = await offSessionAutomaticTax(host, { customerId: input.customerId, accountId, path, amount: amountMinor ?? 0 })
  const paid = await host.requireStripe().payOffSession({ ...payment, metadata: metadataWithUntaxed(payment.metadata, decision.untaxedCode), ...taxFlags(host, decision.automaticTax) })
  const untaxedCode = paid.status === 'paid' ? paid.untaxedCode ?? decision.untaxedCode : undefined
  await noteUntaxed(host, { accountId, path, code: untaxedCode, amount: paid.amountCents })
  return { ...paid, untaxedCode }
}

export async function taxedSendInvoice(host: ModuleHost, input: Parameters<StripePort['createSendInvoiceSubscription']>[0] & { accountId: string | null; path: string; amountMinor?: number }) {
  const { accountId, path, amountMinor, ...subscription } = input
  const decision = await offSessionAutomaticTax(host, { customerId: input.customerId, accountId, path, amount: amountMinor ?? 0 })
  const created = await host.requireStripe().createSendInvoiceSubscription({ ...subscription, metadata: metadataWithUntaxed(subscription.metadata, decision.untaxedCode), ...taxFlags(host, decision.automaticTax) })
  const untaxedCode = created.untaxedCode ?? decision.untaxedCode
  await noteUntaxed(host, { accountId, path, code: untaxedCode, amount: amountMinor ?? 0 })
  return { ...created, untaxedCode }
}

export async function taxedSubscriptionFromCharge(host: ModuleHost, input: Parameters<StripePort['createSubscriptionFromCharge']>[0] & { amountMinor?: number }) {
  const { amountMinor, ...subscription } = input
  const decision = await offSessionAutomaticTax(host, { customerId: input.customerId, accountId: input.metadata.accountId || null, path: 'subscription_from_charge', amount: amountMinor ?? 0 })
  const created = await host.requireStripe().createSubscriptionFromCharge({ ...subscription, metadata: metadataWithUntaxed(subscription.metadata, decision.untaxedCode), ...taxFlags(host, decision.automaticTax) })
  const untaxedCode = created.untaxedCode ?? decision.untaxedCode
  await noteUntaxed(host, { accountId: input.metadata.accountId || null, path: 'subscription_from_charge', code: untaxedCode, amount: amountMinor ?? 0 })
  return { ...created, untaxedCode }
}

export async function taxedSubscriptionOffSession(host: ModuleHost, input: Parameters<StripePort['createSubscriptionOffSession']>[0] & { amountMinor?: number }) {
  const { amountMinor, ...subscription } = input
  const decision = await offSessionAutomaticTax(host, { customerId: input.customerId, accountId: input.metadata.accountId || null, path: 'subscription_off_session', amount: amountMinor ?? 0 })
  const created = await host.requireStripe().createSubscriptionOffSession({ ...subscription, metadata: metadataWithUntaxed(subscription.metadata, decision.untaxedCode), ...taxFlags(host, decision.automaticTax) })
  const untaxedCode = created.untaxedCode ?? decision.untaxedCode
  await noteUntaxed(host, { accountId: input.metadata.accountId || null, path: 'subscription_off_session', code: untaxedCode, amount: amountMinor ?? 0 })
  return { ...created, untaxedCode }
}
