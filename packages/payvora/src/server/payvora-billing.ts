import type { ModuleHost } from './modules/host.js'
import { recordChargedUntaxed } from './modules/tax-charge.js'
import { checkoutTax, invoiceTax, refundTaxAmount, storedTax, taxEventData, type TaxRecord, type TaxStatus } from './modules/tax-record.js'
import { disputeBlocksRefund } from './modules/helpers.js'
import { applyClawback, releaseSubscriptionCredits, resetUnbilledMeter } from './modules/credits.js'
import { clawbackMode, rememberedSourceIds } from './modules/money.js'
import { syncSubscriptionItems } from './modules/subscriptions.js'
import { PayvoraError } from '../errors.js'
import { hasFeature, requireFeature } from '../features/runtime.js'
import { type AccountRow } from '../storage/store.js'
import type { StripeSubscription } from '../stripe/types.js'
import { subscriptionPeriodEndUnix } from './modules/period.js'

function chargedUntaxedMetadata(code: unknown): { untaxedCode?: string } {
  if (typeof code !== 'string' || code.length === 0) {
    return {}
  }
  return { untaxedCode: code }
}

async function planBehavior(host: ModuleHost, planId: string, interval: string, currency: string): Promise<string | null> {
  const prices = await (await host.use()).listPrices(planId)
  return prices.find((price) => price.interval === interval && price.currency === currency)?.taxBehavior ?? prices.find((price) => price.interval === interval)?.taxBehavior ?? null
}

function locationUntaxed(invoice: { automatic_tax?: { enabled?: boolean; disabled_reason?: string | null } | null }, code: unknown): string | undefined {
  if (invoice.automatic_tax?.enabled === false && invoice.automatic_tax.disabled_reason === 'requires_location_inputs') {
    return invoice.automatic_tax.disabled_reason
  }
  if (typeof code === 'string' && code.length > 0) {
    return code
  }
  return undefined
}

async function issueRefund(host: ModuleHost, input: { paymentIntentId?: string | null; chargeId?: string | null; invoiceId?: string | null; amount: number; reason?: string; idempotencyKey: string; chargedTaxMinor: number | null; chargedTotalMinor: number | null; chargedStatus: TaxStatus }): Promise<{ id: string; status: string; amount: number; tax: TaxRecord }> {
  const stripe = host.requireStripe()
  const refund = await stripe.refundPayment({ paymentIntentId: input.paymentIntentId ?? undefined, chargeId: input.chargeId ?? undefined, amount: input.amount, reason: input.reason, idempotencyKey: input.idempotencyKey })
  let stripeTax = refund.taxMinor
  if (input.invoiceId) {
    const note = await stripe.createCreditNote({ invoiceId: input.invoiceId, refundId: refund.id, amount: refund.amount })
    if (note.taxMinor != null) {
      stripeTax = note.taxMinor
    }
  }
  const recorded = refundTaxAmount(input.chargedTaxMinor, input.chargedTotalMinor, refund.amount, stripeTax)
  return {
    id: refund.id,
    status: refund.status,
    amount: refund.amount,
    tax: {
      subtotalMinor: null,
      discountMinor: null,
      taxMinor: recorded.taxMinor,
      totalMinor: refund.amount,
      taxBehavior: null,
      taxStatus: input.chargedStatus,
      taxEstimated: recorded.taxEstimated,
    },
  }
}

function checkoutDiscountCents(session: { total_details?: { amount_discount?: number | null } | null }): number {
  const discount = session.total_details?.amount_discount
  if (discount == null) {
    return 0
  }
  return Math.max(0, Number(discount))
}

const CONTRACT_ACCOUNT_RESET: Partial<AccountRow> = {
  cancelAtPeriodEnd: false,
  pendingDowngradePlanId: null,
  pendingDowngradeInterval: null,
  stripeScheduleId: null,
  pausedAt: null,
  pauseStartsAt: null,
  pauseEndsAt: null,
}

export async function refundOrder(host: ModuleHost, input: { orderId: string; reason?: string; amountMinor?: number; actor?: string; creditClawback?: string }) {
  requireFeature(host, 'guest-orders')
  const store = await host.use()
  const order = await store.getOrder(input.orderId)
  if (!order) throw new PayvoraError('ORDER_NOT_FOUND')
  if (order.paymentStatus !== 'paid' && order.paymentStatus !== 'partially_refunded') throw new PayvoraError('INVALID_INPUT', {}, 'Order is not paid')
  const attempts = await store.listAttempts(order.id)
  const paid = attempts.find((attempt) => attempt.paymentIntentId)
  if (!paid?.paymentIntentId) throw new PayvoraError('INVALID_INPUT', {}, 'No payment intent to refund')
  if (disputeBlocksRefund(order.disputeStatus)) throw new PayvoraError('DISPUTE_OPEN', { status: order.disputeStatus })
  const remaining = order.totalMinor - order.refundedMinor
  const requested = input.amountMinor ?? remaining
  if (requested <= 0 || requested > remaining) throw new PayvoraError('REFUND_EXCEEDS_PAYMENT', { remaining, requested })
  const refund = await issueRefund(host, { paymentIntentId: paid.paymentIntentId, invoiceId: null, amount: requested, reason: input.reason, idempotencyKey: `refund:${order.id}:${order.refundedMinor}:${requested}`, chargedTaxMinor: order.taxMinor ?? null, chargedTotalMinor: order.totalMinor, chargedStatus: order.taxStatus ?? 'unknown' })
  const refundedMinor = order.refundedMinor + refund.amount
  const paymentStatus = refundedMinor >= order.totalMinor ? 'refunded' : 'partially_refunded'
  const quote = order.quoteId ? await store.getQuote(order.quoteId) : null
  const mode = clawbackMode(input.creditClawback, 'none')
  await host.withEvents(() => store.transaction(async () => {
    await store.updateOrder(order.id, { paymentStatus, refundedMinor, orderStatus: paymentStatus === 'refunded' ? 'closed' : order.orderStatus })
    for (const log of await store.listPaymentsForOrder(order.id)) await store.setPaymentRefunded(log.id, log.refundedAmountCents + refund.amount)
    await store.insertPayment({ accountId: quote?.accountId ?? null, orderId: order.id, type: 'refund', amountCents: -refund.amount, currency: order.currency, providerObjectId: refund.id, oneTimePriceId: quote?.oneTimePriceId ?? null, channel: paid.channel, metadata: { reason: input.reason ?? null, actor: input.actor ?? 'buyer' }, ...storedTax(refund.tax) })
    if (input.actor === 'admin') await store.audit({ accountId: quote?.accountId ?? null, actorType: 'admin', action: 'admin_refund', payload: { orderId: order.id, amount: refund.amount } })
    if (paymentStatus === 'refunded') {
      await applyClawback(store, host as unknown as ModuleHost, { accountId: quote?.accountId ?? null, sourceIds: await rememberedSourceIds(store, order.id, paid.paymentIntentId), mode, idempotencyKey: `clawback:order:${order.id}` })
    }
    await host.recordEvent({
      type: 'payment.refunded',
      accountId: quote?.accountId ?? null,
      correlationId: refund.id,
      data: { orderId: order.id, purchaseId: null, amountMinor: refund.amount, currency: order.currency, refundId: refund.id, ...taxEventData(refund.tax), taxEstimated: refund.tax.taxEstimated },
    })
  }))
  return { refundId: refund.id, status: refund.status, amount: refund.amount, refundedMinor, paymentStatus }
}

export async function refundPurchase(host: ModuleHost, input: { purchaseId: string; amountMinor?: number; reason?: string; creditClawback?: string }) {
  requireFeature(host, 'account-purchases')
  const store = await host.use()
  const purchase = await store.getPurchase(input.purchaseId)
  if (!purchase) throw new PayvoraError('PURCHASE_NOT_FOUND')
  if (purchase.state !== 'paid' && purchase.state !== 'partially_refunded') throw new PayvoraError('INVALID_INPUT', {}, 'Purchase is not paid')
  if (!purchase.paymentIntentId) throw new PayvoraError('INVALID_INPUT', {}, 'No payment intent to refund')
  if (disputeBlocksRefund(purchase.disputeStatus)) throw new PayvoraError('DISPUTE_OPEN', { status: purchase.disputeStatus })
  const chargedTotal = purchase.totalMinor ?? purchase.amountMinor
  const remaining = chargedTotal - purchase.refundedMinor
  const requested = input.amountMinor ?? remaining
  if (requested <= 0 || requested > remaining) throw new PayvoraError('REFUND_EXCEEDS_PAYMENT', { remaining, requested })
  const log = await store.findPaymentByProvider(purchase.paymentIntentId)
  const invoiceId = typeof log?.providerObjectId === 'string' && log.providerObjectId.startsWith('in_') ? log.providerObjectId : null
  const refund = await issueRefund(host, { paymentIntentId: purchase.paymentIntentId, invoiceId, amount: requested, reason: input.reason, idempotencyKey: `refund:${purchase.id}:${purchase.refundedMinor}:${requested}`, chargedTaxMinor: purchase.taxMinor ?? log?.taxMinor ?? null, chargedTotalMinor: chargedTotal, chargedStatus: purchase.taxStatus ?? log?.taxStatus ?? 'unknown' })
  const refundedMinor = purchase.refundedMinor + refund.amount
  const state = refundedMinor >= chargedTotal ? 'refunded' : 'partially_refunded'
  const mode = clawbackMode(input.creditClawback, 'none')
  await host.withEvents(() => store.transaction(async () => {
    await store.updatePurchase(purchase.id, { state, refundedMinor })
    if (log) await store.setPaymentRefunded(log.id, log.refundedAmountCents + refund.amount)
    await store.insertPayment({ accountId: purchase.accountId, type: 'refund', amountCents: -refund.amount, currency: purchase.currency, providerObjectId: refund.id, planId: purchase.kind === 'subscription' ? purchase.targetId : null, packageId: purchase.kind === 'credit_package' ? purchase.targetId : null, oneTimePriceId: purchase.kind === 'one_time_catalog' ? purchase.targetId : null, channel: purchase.channel, metadata: { purchaseId: purchase.id, reason: input.reason ?? null, actor: 'admin' }, ...storedTax(refund.tax) })
    await store.audit({ accountId: purchase.accountId, actorType: 'admin', action: 'admin_refund', payload: { purchaseId: purchase.id, amount: refund.amount } })
    if (state === 'refunded') {
      await applyClawback(store, host as unknown as ModuleHost, { accountId: purchase.accountId, sourceIds: await rememberedSourceIds(store, null, purchase.paymentIntentId), mode, idempotencyKey: `clawback:purchase:${purchase.id}` })
    }
    await host.recordEvent({
      type: 'payment.refunded',
      accountId: purchase.accountId,
      correlationId: refund.id,
      data: { orderId: purchase.orderId ?? null, purchaseId: purchase.id, amountMinor: refund.amount, currency: purchase.currency, refundId: refund.id, ...taxEventData(refund.tax), taxEstimated: refund.tax.taxEstimated },
    })
  }))
  return { refundId: refund.id, status: refund.status, amount: refund.amount, refundedMinor, state }
}

export async function refundPaymentLog(host: ModuleHost, input: { paymentLogId?: string; stripeInvoiceId?: string; paymentIntentId?: string; amountMinor?: number; reason?: string; creditClawback?: string }) {
  const store = await host.use()
  let log = input.paymentLogId ? await store.getPayment(input.paymentLogId) : null
  if (!log && input.stripeInvoiceId) log = await store.findPaymentByProvider(input.stripeInvoiceId)
  if (!log && input.paymentIntentId) log = await store.findPaymentByProvider(input.paymentIntentId)
  if (!log && input.stripeInvoiceId) {
    const invoice = await host.requireStripe().retrieveInvoice(input.stripeInvoiceId)
    if (invoice.paymentIntentId) log = await store.findPaymentByProvider(invoice.paymentIntentId)
  }
  if (!log) throw new PayvoraError('INVALID_INPUT', { field: 'paymentLogId' }, 'Payment not found')
  if (log.orderId && !input.paymentLogId) return host.refundOrder({ orderId: log.orderId, amountMinor: input.amountMinor, reason: input.reason, actor: 'admin', creditClawback: input.creditClawback })
  if (disputeBlocksRefund(log.disputeStatus)) throw new PayvoraError('DISPUTE_OPEN', { status: log.disputeStatus })
  const remaining = log.amountCents - log.refundedAmountCents
  const requested = input.amountMinor ?? remaining
  if (requested <= 0 || requested > remaining) throw new PayvoraError('REFUND_EXCEEDS_PAYMENT', { remaining, requested })
  let paymentIntentId = input.paymentIntentId ?? (String(log.providerObjectId ?? '').startsWith('pi_') ? log.providerObjectId : null)
  let chargeId: string | null = null
  if (!paymentIntentId && input.stripeInvoiceId) {
    const invoice = await host.requireStripe().retrieveInvoice(input.stripeInvoiceId)
    paymentIntentId = invoice.paymentIntentId
    chargeId = invoice.chargeId
  }
  const storedInvoiceId = log.providerObjectId
  if (!paymentIntentId && storedInvoiceId?.startsWith('in_')) {
    const invoice = await host.requireStripe().retrieveInvoice(storedInvoiceId)
    paymentIntentId = invoice.paymentIntentId
    chargeId = invoice.chargeId
  }
  if (!paymentIntentId && !chargeId) throw new PayvoraError('INVALID_INPUT', {}, 'No payment intent to refund')
  const invoiceId = input.stripeInvoiceId ?? (String(log.providerObjectId ?? '').startsWith('in_') ? String(log.providerObjectId) : null)
  const refund = await issueRefund(host, { paymentIntentId, chargeId, invoiceId, amount: requested, reason: input.reason, idempotencyKey: `refund:${log.id}:${log.refundedAmountCents}:${requested}`, chargedTaxMinor: log.taxMinor ?? null, chargedTotalMinor: log.totalMinor ?? log.amountCents, chargedStatus: log.taxStatus ?? 'unknown' })
  const refundedAmountCents = log.refundedAmountCents + refund.amount
  const full = refundedAmountCents >= log.amountCents
  const mode = clawbackMode(input.creditClawback, 'none')
  await host.withEvents(() => store.transaction(async () => {
    await store.setPaymentRefunded(log.id, refundedAmountCents)
    await store.insertPayment({ accountId: log.accountId, orderId: log.orderId, type: 'refund', amountCents: -refund.amount, currency: log.currency, providerObjectId: refund.id, planId: log.planId, packageId: log.packageId, oneTimePriceId: log.oneTimePriceId, channel: log.channel, metadata: { paymentLogId: log.id, reason: input.reason ?? null, actor: 'admin' }, ...storedTax(refund.tax) })
    await store.audit({ accountId: log.accountId, actorType: 'admin', action: 'admin_refund', payload: { paymentLogId: log.id, amount: refund.amount } })
    if (full) await applyClawback(store, host as unknown as ModuleHost, { accountId: log.accountId, sourceIds: await rememberedSourceIds(store, log.orderId, log.providerObjectId), mode, idempotencyKey: `clawback:log:${log.id}` })
    await host.recordEvent({
      type: 'payment.refunded',
      accountId: log.accountId,
      correlationId: refund.id,
      data: { orderId: log.orderId, purchaseId: null, amountMinor: refund.amount, currency: log.currency, refundId: refund.id, ...taxEventData(refund.tax), taxEstimated: refund.tax.taxEstimated },
    })
  }))
  return { refundId: refund.id, status: refund.status, amount: refund.amount, refundedAmountCents, paymentLogId: log.id }
}

export function reportingOf(host: ModuleHost, currency: string, amountCents: number, at: string): { currency: string; amountCents: number } | null {
  const target = host.config.reportingCurrency
  if (!target) return null
  const from = currency.toLowerCase()
  if (from === target) return { currency: target, amountCents }
  const rate = host.config.fxRateProvider?.(from, target, at.slice(0, 10))
  if (typeof rate !== 'number' || !Number.isFinite(rate)) return null
  return { currency: target, amountCents: Math.round(amountCents * rate) }
}

export async function requirePackEligible(host: ModuleHost, accountId: string): Promise<AccountRow> {
  const account = await (await host.use()).getAccount(accountId)
  if (!hasFeature(host, 'subscriptions')) {
    if (!account || account.blockedAt) throw new PayvoraError('CREDIT_PACK_PURCHASE_NOT_ALLOWED')
    return account
  }
  if (!account || account.status !== 'active' || account.cancelAtPeriodEnd || !account.stripeSubscriptionId) {
    throw new PayvoraError('CREDIT_PACK_PURCHASE_NOT_ALLOWED')
  }
  return account
}

export async function ensureCustomer(host: ModuleHost, account: AccountRow): Promise<string> {
  if (account.stripeCustomerId) return account.stripeCustomerId
  const customer = await host.requireStripe().createCustomer({ accountId: account.accountId, email: account.email ?? undefined, name: account.name ?? undefined })
  await (await host.use()).updateAccount(account.accountId, { stripeCustomerId: customer.id })
  return customer.id
}

export async function syncCustomer(host: ModuleHost, input: { accountId: string; email?: string; name?: string; metadata?: Record<string, string> }, transfer: boolean) {
  const store = await host.use()
  const account = await store.getAccount(input.accountId)
  if (!account) throw new PayvoraError('ACCOUNT_NOT_FOUND')
  if (account.stripeCustomerId && (input.email !== undefined || input.name !== undefined)) {
    const stripe = host.requireStripe()
    if (transfer) {
      const active = await stripe.listActiveSubscriptions(account.stripeCustomerId)
      if (active.length > 1) throw new PayvoraError('INVALID_SUBSCRIPTION_CHANGE', {}, 'Customer has more than one active Stripe subscription')
    }
    await stripe.updateCustomer({ customerId: account.stripeCustomerId, email: input.email, name: input.name })
  }
  const patch: Partial<AccountRow> = {}
  if (input.email !== undefined) patch.email = input.email
  if (input.name !== undefined) patch.name = input.name
  if (input.metadata !== undefined) patch.metadata = input.metadata
  if (Object.keys(patch).length) await store.updateAccount(account.accountId, patch)
  return host.billingView(account.accountId)
}

export async function onCheckoutCompleted(host: ModuleHost, session: Record<string, any>): Promise<void> {
  const kind = session.metadata?.kind
  if (kind === 'subscription' && hasFeature(host, 'subscriptions')) await host.activateSubscription(session)
  if (kind === 'custom_contract' && hasFeature(host, 'custom-contracts')) await host.activateCustomCheckout(session)
  if (kind === 'credit_package' && hasFeature(host, 'credits')) await host.grantPackage(session)
  if (kind === 'one_time' && hasFeature(host, 'catalog')) await host.grantOneTime(session)
  if (kind === 'order' && hasFeature(host, 'guest-orders')) await host.markOrderPaid(session)
  if (session.metadata?.purchaseId && hasFeature(host, 'account-purchases')) {
    const paidTax = checkoutTax(session, host.config.stripe.tax, null, Boolean(session.metadata.untaxedCode))
    await (await host.use()).updatePurchase(session.metadata.purchaseId, { state: 'paid', paymentIntentId: session.payment_intent ?? null, checkoutSessionId: session.id, subtotalMinor: paidTax.subtotalMinor, discountMinor: paidTax.discountMinor, taxMinor: paidTax.taxMinor, totalMinor: paidTax.totalMinor, taxBehavior: paidTax.taxBehavior, taxStatus: paidTax.taxStatus })
  }
}

export async function activateSubscription(host: ModuleHost, session: Record<string, any>): Promise<void> {
  const store = await host.use()
  const accountId = session.metadata.accountId as string
  const plan = await store.getPlan(session.metadata.planId)
  if (!plan) throw new PayvoraError('PLAN_NOT_FOUND')
  const interval = session.metadata.billingInterval === 'year' ? 'year' : 'month'
  let periodEnd: string | null = null
  let subscriptionStatus = 'active'
  let liveSubscription: StripeSubscription | null = null
  if (session.subscription) {
    liveSubscription = await host.requireStripe().retrieveSubscription(session.subscription)
    const period = subscriptionPeriodEndUnix(liveSubscription)
    periodEnd = period ? new Date(period * 1000).toISOString() : null
    if (liveSubscription.status === 'trialing') subscriptionStatus = 'trialing'
  }
  const previous = await store.getAccount(accountId)
  const previousSubscriptionId = previous?.stripeSubscriptionId ?? null
  const subscriptionTax = checkoutTax(session, host.config.stripe.tax, await planBehavior(host, plan.id, interval, String(session.currency ?? plan.currency).toLowerCase()), Boolean(session.metadata.untaxedCode))
  await host.withEvents(() => store.transaction(async () => {
    await store.ensureAccount(accountId, session.metadata.userId || undefined)
    await store.updateAccount(accountId, {
      stripeCustomerId: session.customer,
      stripeSubscriptionId: session.subscription,
      planId: plan.id,
      status: subscriptionStatus,
      billingInterval: interval,
      currentPeriodEnd: periodEnd,
      cancelAtPeriodEnd: false,
      pendingDowngradePlanId: null,
      pendingDowngradeInterval: null,
      stripeScheduleId: null,
      ...(session.metadata.catalogId ? { catalogId: session.metadata.catalogId, catalogEntryId: session.metadata.catalogEntryId || null } : {}),
    })
    await store.audit({ accountId, action: 'checkout_completed', payload: { sessionId: session.id, planId: plan.id, billingInterval: interval } })
    await host.recordEvent({
      type: 'subscription.created',
      accountId,
      correlationId: String(session.id),
      data: { planId: plan.id, billingInterval: interval, stripeSubscriptionId: session.subscription ?? null, ...taxEventData(subscriptionTax) },
    })
    await releaseSubscriptionCredits(host as unknown as ModuleHost, {
      accountId,
      plan,
      interval,
      catalogEntryId: session.metadata.catalogEntryId || null,
      subscriptionId: session.subscription ?? null,
      idempotencyKey: `checkout:${session.id}`,
      reason: 'subscription_checkout',
      periodStart: host.config.now().toISOString(),
      periodEnd,
      ...(liveSubscription ? await syncSubscriptionItems(host as unknown as ModuleHost, accountId, liveSubscription) : { seatQuantity: Math.max(1, Number(session.metadata.quantity) || 1), addonCredits: 0 }),
    })
    if (subscriptionStatus === 'trialing') {
      await host.recordEvent({ type: 'trial.started', accountId, correlationId: String(session.id), data: { planId: plan.id, endsAt: periodEnd } })
    }
    await store.insertPayment({ accountId, type: 'initial', amountCents: subscriptionTax.totalMinor ?? Number(session.amount_total ?? 0), currency: session.currency ?? plan.currency, providerObjectId: session.subscription ?? session.payment_intent, planId: plan.id, channel: session.metadata.channel || 'checkout', metadata: { billingInterval: interval, subtotalCents: session.amount_subtotal ?? null, discountAmountCents: checkoutDiscountCents(session), discountCodeId: session.metadata.discountCodeId || null, promotionCode: session.metadata.promotionCode || null, planId: plan.id, grantKey: `checkout:${session.id}`, ...chargedUntaxedMetadata(session.metadata.untaxedCode) }, ...storedTax(subscriptionTax) })
  }))
  await host.cancelReplacedSubscription(previousSubscriptionId, session.subscription)
  await host.recordRedemption(session, 'subscription_initial')
  const subscriptionId = typeof session.subscription === 'string' ? session.subscription : session.subscription?.id
  if (plan.billingThresholdMinor && plan.billingThresholdMinor > 0 && subscriptionId) {
    await host.requireStripe().updateSubscription({ subscriptionId, billingThresholdMinor: plan.billingThresholdMinor })
  }
}

export async function cancelReplacedSubscription(host: ModuleHost, previousSubscriptionId: string | null, currentSubscriptionId: string | null | undefined): Promise<void> {
  if (!previousSubscriptionId || !currentSubscriptionId || previousSubscriptionId === currentSubscriptionId || !host.stripe) return
  try {
    await host.stripe.cancelSubscription({ subscriptionId: previousSubscriptionId })
  } catch {
    // The replaced subscription may already be canceled.
  }
}

export async function grantPackage(host: ModuleHost, session: Record<string, any>): Promise<void> {
  requireFeature(host, 'credits')
  const store = await host.use()
  const account = await store.getAccount(session.metadata.accountId)
  const pack = await store.getPackage(session.metadata.packageId)
  if (!account || !pack || account.status !== 'active' || account.cancelAtPeriodEnd) {
    await store.audit({ accountId: session.metadata.accountId, action: 'credit_package_rejected', payload: { sessionId: session.id } })
    if (session.payment_intent) {
      await host.requireStripe().refundPayment({ paymentIntentId: session.payment_intent, idempotencyKey: `reject:${session.id}` })
    }
    return
  }
  await host.credits.grant({ accountId: account.accountId, amount: pack.creditsAmount, reason: 'credit_package', idempotencyKey: `pack:${session.id}`, kind: 'grant' })
  const packageTax = checkoutTax(session, host.config.stripe.tax, pack.taxBehavior, Boolean(session.metadata.untaxedCode))
  await store.insertPayment({ accountId: account.accountId, type: 'credit_package', amountCents: packageTax.totalMinor ?? Number(session.amount_total ?? pack.amountCents), currency: session.currency ?? pack.currency, providerObjectId: session.payment_intent, packageId: pack.id, channel: session.metadata.channel || 'checkout', metadata: { packageId: pack.id, discountCodeId: session.metadata.discountCodeId || null, promotionCode: session.metadata.promotionCode || null, subtotalCents: session.amount_subtotal ?? null, discountAmountCents: checkoutDiscountCents(session), grantKey: `pack:${session.id}`, ...chargedUntaxedMetadata(session.metadata.untaxedCode) }, ...storedTax(packageTax) })
  await store.audit({ accountId: account.accountId, action: 'credit_package_purchased', payload: { sessionId: session.id, packageId: pack.id } })
  await host.recordRedemption(session, 'credit_package')
}

export async function grantOneTime(host: ModuleHost, session: Record<string, any>): Promise<void> {
  const store = await host.use()
  const price = await store.getOneTime(session.metadata.oneTimePriceId)
  if (!price) return
  const wanted = String(session.currency ?? price.currency).toLowerCase()
  const priced = (await store.listOneTimeAmounts(price.id)).find((row) => row.currency === wanted)
  const credits = priced?.creditsGranted ?? price.creditsGranted
  if (credits > 0 && session.metadata.accountId) {
    requireFeature(host, 'credits')
    await host.credits.grant({ accountId: session.metadata.accountId, amount: credits, reason: 'one_time_price', idempotencyKey: `once:${session.id}`, kind: 'grant' })
  }
  const oneTimeTax = checkoutTax(session, host.config.stripe.tax, price.taxBehavior, Boolean(session.metadata.untaxedCode))
  await store.insertPayment({ accountId: session.metadata.accountId, type: 'one_time', amountCents: oneTimeTax.totalMinor ?? Number(session.amount_total ?? price.amountCents), currency: session.currency ?? price.currency, providerObjectId: session.payment_intent, oneTimePriceId: price.id, channel: 'checkout', metadata: { priceId: price.id, grantKey: `once:${session.id}`, ...chargedUntaxedMetadata(session.metadata.untaxedCode) }, ...storedTax(oneTimeTax) })
  await host.recordRedemption(session, 'one_time')
}

export async function recordRedemption(host: ModuleHost, session: Record<string, any>, context: string): Promise<void> {
  if (!hasFeature(host, 'discounts') || !session.metadata?.discountCodeId) return
  const store = await host.use()
  if (await store.redemptionBySession(session.id)) return
  try {
    await store.insertRedemption({
      discountCodeId: session.metadata.discountCodeId,
      accountId: session.metadata.accountId,
      userId: session.metadata.userId || null,
      context,
      sessionId: session.id,
      subtotalCents: Number(session.amount_subtotal ?? 0),
      discountAmountCents: checkoutDiscountCents(session),
      amountPaidCents: Number(session.amount_total ?? 0),
      currency: session.currency ?? host.config.currency,
    })
  } catch {
    return
  }
}

export async function activateCustomCheckout(host: ModuleHost, session: Record<string, any>): Promise<void> {
  const store = await host.use()
  const accountId = String(session.metadata.accountId)
  const credits = Number(session.metadata.creditsPerPeriod)
  const interval = String(session.metadata.billingInterval || 'month')
  let periodEnd: string | null = null
  if (session.subscription) {
    const subscription = await host.requireStripe().retrieveSubscription(session.subscription)
    const period = subscriptionPeriodEndUnix(subscription)
    periodEnd = period ? new Date(period * 1000).toISOString() : null
  }
  const previousSubscriptionId = (await store.getAccount(accountId))?.stripeSubscriptionId ?? null
  const contractTax = checkoutTax(session, host.config.stripe.tax, null, Boolean(session.metadata.untaxedCode))
  await host.withEvents(() => store.transaction(async () => {
    await store.updateAccount(accountId, {
      stripeCustomerId: session.customer,
      stripeSubscriptionId: session.subscription,
      planId: session.metadata.planId,
      status: 'active',
      billingInterval: interval,
      currentPeriodEnd: periodEnd,
      overageEnabled: session.metadata.overage === '1',
      ...CONTRACT_ACCOUNT_RESET,
    })
    if (session.metadata.payvora_contract_id) await store.updateCustomContract(session.metadata.payvora_contract_id, { status: 'active', stripeSubscriptionId: session.subscription })
    if (hasFeature(host, 'credits') && !(await store.getLedger(`checkout:${session.id}`))) {
      if (hasFeature(host, 'credit-drips')) await store.cancelAccountCreditDrips(accountId)
      if (credits > 0 && hasFeature(host, 'credits')) await host.credits.grant({ accountId, amount: credits, reason: 'custom_contract', idempotencyKey: `checkout:${session.id}`, kind: 'grant', metadata: { interval, bucket: 'plan' } })
    }
    await store.insertPayment({ accountId, type: 'initial', amountCents: contractTax.totalMinor ?? Number(session.amount_total ?? 0), currency: session.currency ?? 'usd', providerObjectId: session.subscription ?? session.payment_intent, planId: session.metadata.planId, channel: 'checkout', metadata: { contractId: session.metadata.payvora_contract_id ?? null, grantKey: `checkout:${session.id}`, ...chargedUntaxedMetadata(session.metadata.untaxedCode) }, ...storedTax(contractTax) })
    await host.recordEvent({
      type: 'subscription.created',
      accountId,
      correlationId: String(session.id),
      data: { planId: session.metadata.planId, billingInterval: interval, stripeSubscriptionId: session.subscription ?? null, ...taxEventData(contractTax) },
    })
  }))
  await host.cancelReplacedSubscription(previousSubscriptionId, session.subscription)
}

export async function activateSendInvoiceContract(host: ModuleHost, invoice: Record<string, any>, subscription: { id: string; customer: string; metadata: Record<string, string>; status: string }): Promise<void> {
  const store = await host.use()
  const accountId = subscription.metadata.accountId
  const contractId = subscription.metadata.payvora_contract_id
  if (!accountId || !contractId) return
  const credits = Number(subscription.metadata.creditsPerPeriod)
  const interval = subscription.metadata.billingInterval || 'month'
  const period = subscriptionPeriodEndUnix(subscription as any)
  const previousSubscriptionId = (await store.getAccount(accountId))?.stripeSubscriptionId ?? null
  await host.withEvents(() => store.transaction(async () => {
    await store.updateAccount(accountId, {
      stripeCustomerId: subscription.customer,
      stripeSubscriptionId: subscription.id,
      planId: subscription.metadata.planId,
      status: 'active',
      billingInterval: interval,
      currentPeriodEnd: period ? new Date(period * 1000).toISOString() : null,
      overageEnabled: subscription.metadata.overage === '1',
      ...CONTRACT_ACCOUNT_RESET,
    })
    await store.updateCustomContract(contractId, { status: 'active', stripeSubscriptionId: subscription.id, stripeInvoiceId: String(invoice.id) })
    if (hasFeature(host, 'credits') && !(await store.getLedger(`invoice:${invoice.id}`))) {
      if (hasFeature(host, 'credit-drips')) await store.cancelAccountCreditDrips(accountId)
      if (credits > 0) await host.credits.grant({ accountId, amount: credits, reason: 'custom_contract', idempotencyKey: `invoice:${invoice.id}`, kind: 'grant', metadata: { interval, bucket: 'plan' } })
    }
    const contractTax = invoiceTax(invoice, host.config.stripe.tax, null, locationUntaxed(invoice, subscription.metadata.untaxedCode))
    await store.insertPayment({ accountId, type: 'initial', amountCents: contractTax.totalMinor ?? Number(invoice.amount_paid ?? 0), currency: invoice.currency ?? 'usd', providerObjectId: String(invoice.id), planId: subscription.metadata.planId, channel: 'invoice', metadata: { contractId, grantKey: `invoice:${invoice.id}`, ...chargedUntaxedMetadata(locationUntaxed(invoice, subscription.metadata.untaxedCode)) }, ...storedTax(contractTax) })
    await host.recordEvent({
      type: 'subscription.created',
      accountId,
      correlationId: String(invoice.id),
      data: { planId: subscription.metadata.planId, billingInterval: interval, stripeSubscriptionId: subscription.id, ...taxEventData(contractTax) },
    })
  }))
  await host.cancelReplacedSubscription(previousSubscriptionId, subscription.id)
  const card = await cardPaymentForContract(host, invoice)
  if (subscription.metadata.autoConvert === '1' && card) {
    await host.requireStripe().chargeSubscriptionAutomatically({ subscriptionId: subscription.id, paymentMethodId: card.id })
  }
}

async function cardPaymentForContract(host: ModuleHost, invoice: Record<string, any>): Promise<{ id: string } | null> {
  const webhookType = typeof invoice.payment_method_type === 'string' ? invoice.payment_method_type : ''
  const webhookMethod = typeof invoice.payment_method === 'string' ? invoice.payment_method : ''
  if (webhookType === 'card' && webhookMethod) {
    return { id: webhookMethod }
  }
  if (webhookType && webhookType !== 'card') {
    return null
  }
  const loaded = await host.requireStripe().retrieveInvoice(String(invoice.id))
  if (loaded.paymentMethodType === 'card' && loaded.paymentMethodId) {
    return { id: loaded.paymentMethodId }
  }
  return null
}

export function invoiceSubscriptionId(invoice: Record<string, any> | null | undefined): string | null {
  if (!invoice || typeof invoice !== 'object') return null
  if (typeof invoice.subscription === 'string' && invoice.subscription) return invoice.subscription
  if (invoice.subscription && typeof invoice.subscription === 'object' && typeof invoice.subscription.id === 'string' && invoice.subscription.id) {
    return invoice.subscription.id
  }
  const nested = invoice.parent?.subscription_details?.subscription
  if (typeof nested === 'string' && nested) return nested
  if (nested && typeof nested === 'object' && typeof nested.id === 'string' && nested.id) return nested.id
  return null
}

export function invoiceAccountId(invoice: Record<string, any> | null | undefined): string | null {
  if (!invoice || typeof invoice !== 'object') return null
  const direct = invoice.metadata?.accountId
  if (typeof direct === 'string' && direct) return direct
  const nested = invoice.parent?.subscription_details?.metadata?.accountId
  if (typeof nested === 'string' && nested) return nested
  return null
}

export async function onInvoicePaid(host: ModuleHost, invoice: Record<string, any>): Promise<void> {
  const subscriptionId = invoiceSubscriptionId(invoice)
  const automaticTax = invoice.automatic_tax
  if (automaticTax && automaticTax.enabled === false && automaticTax.disabled_reason === 'requires_location_inputs') {
    let accountId: string | null = invoiceAccountId(invoice)
    if (!accountId && subscriptionId) {
      const created = await host.requireStripe().retrieveSubscription(subscriptionId)
      accountId = created.metadata.accountId ?? null
    }
    await recordChargedUntaxed(host, { accountId, path: 'invoice.paid', code: 'requires_location_inputs', amount: Number(invoice.amount_paid ?? invoice.total ?? 0) })
  }
  const reason = invoice.billing_reason
  const grantFlag = invoice.metadata?.payvora_credit_grant
  if (reason === 'subscription_create') {
    if (subscriptionId) {
      const created = await host.requireStripe().retrieveSubscription(subscriptionId)
      if (created.metadata.payvora_contract_id && created.metadata.collectionMethod === 'send_invoice' && hasFeature(host, 'custom-contracts')) await host.activateSendInvoiceContract(invoice, created)
      else if (created.metadata.payvora_trial_id && hasFeature(host, 'trials')) await host.trials.completeFromSubscription(created)
    }
    return
  }
  if (reason === 'subscription_update' && grantFlag !== 'full') return
  if (reason !== 'subscription_cycle' && grantFlag !== 'full') return
  if (!subscriptionId) return
  const subscription = await host.requireStripe().retrieveSubscription(subscriptionId)
  const accountId = subscription.metadata.accountId
  const plan = await (await host.use()).getPlan(subscription.metadata.planId)
  if (!accountId || !plan) return
  const interval = subscription.metadata.payvora_contract_id ? subscription.metadata.billingInterval : subscription.metadata.billingInterval === 'year' ? 'year' : 'month'
  const contractCredits = Number(subscription.metadata.creditsPerPeriod)
  const contract = Boolean(subscription.metadata.payvora_contract_id) && Number.isFinite(contractCredits)
  const period = subscriptionPeriodEndUnix(subscription)
  const store = await host.use()
  const resumePending = subscription.metadata.payvora_resume === 'pending'
  const earlyRenewal = subscription.metadata.payvora_early_renewal === '1' || reason === 'subscription_cycle'
  const lifecycle = resumePending ? 'subscription.resumed' : earlyRenewal ? 'subscription.renewed' : 'subscription.upgraded'
  const renewalTax = invoiceTax(invoice, host.config.stripe.tax, await planBehavior(host, plan.id, interval, String(invoice.currency ?? plan.currency).toLowerCase()), locationUntaxed(invoice, subscription.metadata.untaxedCode))
  await host.withEvents(() => store.transaction(async () => {
    await store.updateAccount(accountId, {
      planId: plan.id,
      billingInterval: interval,
      status: subscription.status === 'active' || resumePending ? 'active' : subscription.status,
      currentPeriodEnd: period ? new Date(period * 1000).toISOString() : null,
      stripeSubscriptionId: subscription.id,
      ...(subscription.metadata.catalogId ? { catalogId: subscription.metadata.catalogId, catalogEntryId: subscription.metadata.catalogEntryId || null } : {}),
      ...(resumePending ? { pausedAt: null, pauseStartsAt: null, pauseEndsAt: null } : {}),
      ...(reason === 'subscription_cycle' ? { meteredOverageCredits: 0 } : {}),
    })
    if (contract) {
      if (hasFeature(host, 'credits') && !(await store.getLedger(`invoice:${invoice.id}`))) {
        if (hasFeature(host, 'credit-drips')) await store.cancelAccountCreditDrips(accountId)
        if (contractCredits > 0) {
          await host.credits.grant({ accountId, amount: contractCredits, reason: lifecycle === 'subscription.upgraded' ? 'subscription_upgrade' : 'subscription_renewal', idempotencyKey: `invoice:${invoice.id}`, kind: 'grant', metadata: { billingReason: reason } })
        }
      }
    } else {
      await releaseSubscriptionCredits(host as unknown as ModuleHost, {
        accountId,
        plan,
        interval,
        catalogEntryId: subscription.metadata.catalogEntryId || null,
        subscriptionId: subscription.id,
        idempotencyKey: `invoice:${invoice.id}`,
        reason: lifecycle === 'subscription.upgraded' ? 'subscription_upgrade' : 'subscription_renewal',
        periodStart: host.config.now().toISOString(),
        periodEnd: period ? new Date(period * 1000).toISOString() : null,
        metadata: { billingReason: reason },
        ...(await syncSubscriptionItems(host as unknown as ModuleHost, accountId, subscription)),
      })
    }
    await store.insertPayment({ accountId, type: lifecycle === 'subscription.upgraded' ? 'upgrade' : 'renewal', amountCents: renewalTax.totalMinor ?? Number(invoice.amount_paid ?? 0), currency: invoice.currency ?? plan.currency, providerObjectId: invoice.id, planId: plan.id, channel: 'invoice', metadata: { billingInterval: interval, grantKey: `invoice:${invoice.id}`, ...chargedUntaxedMetadata(locationUntaxed(invoice, subscription.metadata.untaxedCode)) }, ...storedTax(renewalTax) })
    await store.audit({ accountId, action: 'invoice_paid', payload: { invoiceId: invoice.id, billingReason: reason } })
    await store.resolveUpgradeAttempts(accountId)
    await host.recordEvent({
      type: 'invoice.paid',
      accountId,
      correlationId: String(invoice.id),
      data: { invoiceId: String(invoice.id), billingReason: String(reason), amountMinor: renewalTax.totalMinor ?? Number(invoice.amount_paid ?? 0), currency: String(invoice.currency ?? plan.currency), ...taxEventData(renewalTax) },
    })
    if (lifecycle === 'subscription.resumed') {
      await host.recordEvent({
        type: 'subscription.resumed',
        accountId,
        correlationId: String(invoice.id),
        data: { stripeSubscriptionId: subscription.id },
      })
    } else {
      await host.recordEvent({
        type: lifecycle,
        accountId,
        correlationId: String(invoice.id),
        data: { planId: plan.id, billingInterval: interval, ...taxEventData(renewalTax) },
      })
    }
  }))
  if ((resumePending || subscription.metadata.payvora_early_renewal === '1') && host.stripe) {
    try {
      await host.stripe.updateSubscription({
        subscriptionId: subscription.id,
        metadata: { ...subscription.metadata, payvora_resume: '', payvora_early_renewal: '' },
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      if (!/incomplete_expired|canceled subscription/i.test(message)) throw error
    }
  }
}

export async function onSubscriptionUpdated(host: ModuleHost, subscription: Record<string, any>): Promise<void> {
  const store = await host.use()
  if (subscription.status === 'past_due' && subscription.id && host.stripe) {
    try {
      const live = await host.stripe.retrieveSubscription(subscription.id)
      subscription = { ...subscription, status: live.status, cancel_at_period_end: live.cancel_at_period_end, items: live.items, current_period_end: live.current_period_end }
    } catch {
      // Keep the webhook payload when Stripe cannot be read.
    }
  }
  const accountId = subscription.metadata?.accountId as string | undefined
  if (!accountId) return
  const account = await store.getAccount(accountId)
  if (!account) return
  if (account.stripeSubscriptionId && subscription.id && account.stripeSubscriptionId !== subscription.id) return
  const cancel = Boolean(subscription.cancel_at_period_end)
  const period = subscriptionPeriodEndUnix(subscription)
  const patch: Partial<AccountRow> = {
    cancelAtPeriodEnd: cancel,
    status: subscription.status ?? account.status,
    currentPeriodEnd: period ? new Date(period * 1000).toISOString() : account.currentPeriodEnd,
  }
  let priceId: string | undefined
  for (const item of subscription.items?.data ?? []) {
    const candidate = item.price?.id as string | undefined
    if (!candidate) continue
    if (hasFeature(host, 'addons') && await store.findAddonByStripePriceId(candidate)) continue
    priceId = candidate
    break
  }
  if (priceId) {
    const price = await store.findPlanPriceByStripePriceId(priceId)
    if (price) {
      patch.planId = price.planId
      patch.billingInterval = price.interval
    }
  }
  if (cancel) patch.autoPurchaseExtraCredits = false
  if (!cancel && account.cancelAtPeriodEnd) patch.autoPurchaseExtraCredits = true
  const scheduled = cancel && !account.cancelAtPeriodEnd
  const reverted = !cancel && account.cancelAtPeriodEnd
  const nextStatus = patch.status ?? account.status
  const becamePastDue = nextStatus === 'past_due' && account.status !== 'past_due'
  const recovered = nextStatus === 'active' && account.status === 'past_due'
  const planChanged = Boolean((patch.planId && patch.planId !== account.planId) || (patch.billingInterval && patch.billingInterval !== account.billingInterval))
  await host.withEvents(() => store.transaction(async () => {
    await store.updateAccount(accountId, patch)
    if (subscription.items?.data?.length) await syncSubscriptionItems(host as unknown as ModuleHost, accountId, subscription as StripeSubscription)
    if ((nextStatus === 'canceled' || planChanged) && hasFeature(host, 'credit-drips')) {
      await store.cancelAccountCreditDrips(accountId)
    }
    if (nextStatus === 'canceled' && hasFeature(host, 'addons')) await store.removeAccountAddons(accountId)
    if (scheduled) {
      await host.recordEvent({
        type: 'subscription.cancel_scheduled',
        accountId,
        correlationId: String(subscription.id),
        data: { stripeSubscriptionId: subscription.id, cancelAtPeriodEnd: true },
      })
    }
    if (reverted) {
      await host.recordEvent({
        type: 'subscription.cancel_reverted',
        accountId,
        correlationId: String(subscription.id),
        data: { stripeSubscriptionId: subscription.id, cancelAtPeriodEnd: false },
      })
    }
    if (becamePastDue) {
      await host.recordEvent({
        type: 'subscription.past_due',
        accountId,
        correlationId: String(subscription.id),
        data: { stripeSubscriptionId: subscription.id },
      })
    }
    if (recovered) {
      await host.recordEvent({
        type: 'subscription.recovered',
        accountId,
        correlationId: String(subscription.id),
        data: { stripeSubscriptionId: subscription.id },
      })
    }
  }))
}

export async function onSubscriptionDeleted(host: ModuleHost, subscription: Record<string, any>, eventId: string): Promise<void> {
  const store = await host.use()
  const accountId = subscription.metadata?.accountId as string | undefined
  if (!accountId) return
  const account = await store.getAccount(accountId)
  if (!account) return
  if (account.stripeSubscriptionId && account.stripeSubscriptionId !== subscription.id) return
  if (account.status === 'canceled' && !account.stripeSubscriptionId) return
  await resetUnbilledMeter(host as unknown as ModuleHost, account, `meter-reset:${subscription.id}:${account.meteredOverageCredits}`)
  await host.withEvents(() => store.transaction(async () => {
    if (account.creditsBalance > 0 && hasFeature(host, 'credits')) {
      await host.mutateCredits({ accountId, amount: account.creditsBalance, reason: 'subscription_ended', idempotencyKey: `sub-end:${subscription.id}:${eventId}`, direction: 'debit', kind: 'expire' })
    }
    if (hasFeature(host, 'credit-drips')) await store.cancelAccountCreditDrips(accountId)
    if (hasFeature(host, 'addons')) await store.removeAccountAddons(accountId)
    await store.updateAccount(accountId, { status: 'canceled', stripeSubscriptionId: null, planId: null, billingInterval: null, cancelAtPeriodEnd: false, pendingDowngradePlanId: null, pendingDowngradeInterval: null, stripeScheduleId: null })
    await store.audit({ accountId, action: 'subscription_ended_credits_zeroed', payload: { subscriptionId: subscription.id } })
    await host.recordEvent({
      type: 'subscription.canceled',
      accountId,
      correlationId: String(subscription.id),
      data: { stripeSubscriptionId: subscription.id },
    })
  }))
}
