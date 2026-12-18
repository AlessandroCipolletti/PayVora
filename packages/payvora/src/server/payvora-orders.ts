import { effectiveTaxBehavior, effectiveTaxCode } from '../config.js'
import type { ModuleHost } from './modules/host.js'
import { applyChargeRefund, applyDispute } from './modules/money.js'
import { isPayvoraError, PayvoraError } from '../errors.js'
import { hasFeature } from '../features/runtime.js'
import { createId, sha256, safeEqual } from '../ids.js'
import { checkoutTax, machineChargeTax, storedTax, taxEventData } from './modules/tax-record.js'
import { PayvoraStore } from '../storage/store.js'
import type { AttemptRow, OrderRow, PublicOrder } from '../storage/rows.js'
import type { ActiveTrialSummary } from '../types/index.js'
import { accountTrialView, activeTrialSummary } from './trial-views.js'
import type { StripeEvent } from '../stripe/types.js'
import { assertJson } from '../validation/schema.js'

export async function prepareOrderCheckout(host: ModuleHost, order: { id: string; quoteId: string; totalMinor: number; currency: string }): Promise<{ customerId?: string; priceId: string }> {
  const store = await host.use()
  const quote = await store.getQuote(order.quoteId)
  let priceId: string | null = null
  if (quote?.oneTimePriceId) {
    const offer = await store.getOneTime(quote.oneTimePriceId)
    if (offer?.isActive) {
      const priced = await host.requireSyncedOneTimePrice(offer, order.currency).catch(() => null)
      priceId = priced?.stripePriceId ?? null
    }
  }
  let customerId: string | undefined
  if (quote?.accountId) {
    const account = await store.ensureAccount(quote.accountId)
    customerId = await host.ensureCustomer(account)
  }
  if (!priceId) {
    const service = quote?.serviceId ? await store.getService(quote.serviceId) : null
    priceId = await host.ensureOrderPrice(order, service?.pricing)
    if (!customerId) {
      const account = await store.ensureAccount(`order:${order.id}`)
      customerId = await host.ensureCustomer(account)
    }
  }
  return { customerId, priceId }
}

export async function ensureOrderPrice(host: ModuleHost, order: { id: string; totalMinor: number; currency: string }, pricing?: { taxBehavior?: string | null; taxCode?: string | null }): Promise<string> {
  const stripe = host.requireStripe()
  const product = await stripe.ensureProduct({ name: `Order ${order.id}`, metadata: { order_id: order.id }, taxCode: effectiveTaxCode(host.config.stripe.tax, pricing?.taxCode) })
  const price = await stripe.ensureOneTimePrice({ productId: product.id, unitAmount: order.totalMinor, currency: order.currency, lookupKey: `order:${order.id}:${order.totalMinor}`, taxBehavior: effectiveTaxBehavior(host.config.stripe.tax, pricing?.taxBehavior) })
  return price.id
}

export async function reserveAttempt(host: ModuleHost, order: { id: string; totalMinor: number; currency: string; paymentStatus: string }, channel: string, idempotencyKey: string): Promise<AttemptRow> {
  const store = await host.use()
  return store.transaction(async () => {
    const attempts = await store.listAttempts(order.id)
    const open = attempts.find((attempt) => attempt.state === 'attempting' || attempt.state === 'processing' || attempt.state === 'paid')
    if (open && open.channel !== channel && open.state !== 'paid') throw new PayvoraError('CHANNEL_CONFLICT', { channel: open.channel })
    const same = attempts.find((attempt) => attempt.idempotencyKey === idempotencyKey)
    if (same) return same
    if (open && open.channel === channel) return open
    const id = createId('att')
    await store.insertAttempt({ id, orderId: order.id, channel, state: 'attempting', amount: order.totalMinor, currency: order.currency, idempotencyKey })
    const created = (await store.listAttempts(order.id)).find((attempt) => attempt.id === id)
    if (!created) throw new PayvoraError('INVALID_INPUT', {}, 'Payment attempt was not stored')
    return created
  })
}

export async function markOrderPaid(host: ModuleHost, session: Record<string, any>): Promise<void> {
  await host.finishOrderPayment(session.metadata.orderId, session.payment_intent, 'checkout', session.metadata.attemptId, session.metadata.untaxedCode, session)
}

export async function finishOrderPayment(host: ModuleHost, orderId: string, paymentIntentId: string | null, channel: string, attemptId?: string, untaxedCode?: string, checkoutSession?: Record<string, any>): Promise<void> {
  await host.withLock(`order:${orderId}`, () => host.applyOrderPayment(orderId, paymentIntentId, channel, attemptId, untaxedCode, checkoutSession))
}

export async function applyOrderPayment(host: ModuleHost, orderId: string, paymentIntentId: string | null, channel: string, attemptId?: string, untaxedCode?: string, checkoutSession?: Record<string, any>): Promise<void> {
  const store = await host.use()
  let shouldFulfill = false
  await host.withEvents(() => store.transaction(async () => {
    const order = await store.getOrder(orderId)
    if (!order || order.paymentStatus === 'paid') return
    const attempts = await store.listAttempts(orderId)
    const attempt =
      (attemptId ? attempts.find((item) => item.id === attemptId) : undefined) ??
      attempts.find((item) => item.channel === channel && item.state !== 'expired' && item.state !== 'failed') ??
      attempts[attempts.length - 1]
    if (attempt) await store.updateAttempt(attempt.id, { state: 'paid', paymentIntentId: paymentIntentId ?? undefined })
    const quote = order.quoteId ? await store.getQuote(order.quoteId) : null
    const offer = quote?.oneTimePriceId ? await store.getOneTime(quote.oneTimePriceId) : null
    const serviceBehavior = quote && !quote.oneTimePriceId ? host.handlers?.get(quote.serviceId)?.pricing?.taxBehavior : null
    const paidTax = checkoutSession ? checkoutTax(checkoutSession, host.config.stripe.tax, offer?.taxBehavior ?? serviceBehavior ?? null, Boolean(untaxedCode)) : machineChargeTax(order.totalMinor, host.config.stripe.tax)
    const chargedTotal = paidTax.totalMinor ?? order.totalMinor
    await store.updateOrder(orderId, { paymentStatus: 'paid', orderStatus: 'paid', totalMinor: chargedTotal, subtotalMinor: paidTax.subtotalMinor, discountMinor: paidTax.discountMinor, taxMinor: paidTax.taxMinor, taxBehavior: paidTax.taxBehavior, taxStatus: paidTax.taxStatus })
    const paymentMetadata = { ...(quote?.oneTimePriceId ? { priceId: quote.oneTimePriceId } : {}), ...(untaxedCode ? { untaxedCode } : {}) }
    await store.insertPayment({ orderId, accountId: quote?.accountId ?? null, type: `order_${channel}`, amountCents: chargedTotal, currency: order.currency, providerObjectId: paymentIntentId, channel, oneTimePriceId: quote?.oneTimePriceId ?? null, metadata: Object.keys(paymentMetadata).length > 0 ? paymentMetadata : undefined, ...storedTax(paidTax) })
    const purchase = hasFeature(host, 'account-purchases') ? await store.findPurchaseByOrder(orderId) : null
    if (purchase && purchase.state !== 'paid') await store.updatePurchase(purchase.id, { state: 'paid', paymentIntentId, subtotalMinor: paidTax.subtotalMinor, discountMinor: paidTax.discountMinor, taxMinor: paidTax.taxMinor, totalMinor: paidTax.totalMinor, taxBehavior: paidTax.taxBehavior, taxStatus: paidTax.taxStatus })
    await host.recordEvent({
      type: 'order.paid',
      accountId: quote?.accountId ?? null,
      correlationId: orderId,
      data: { orderId, channel, amountMinor: chargedTotal, currency: order.currency, ...taxEventData(paidTax) },
    })
    shouldFulfill = true
  }))
  if (shouldFulfill) await host.fulfill(orderId)
}

export async function settleMachineCharge(host: ModuleHost, orderId: string, attempt: { id: string }, intent: { id: string; status: string }, channel: string): Promise<void> {
  const store = await host.use()
  if (intent.status === 'succeeded') {
    await store.updateAttempt(attempt.id, { state: 'paid', paymentIntentId: intent.id })
    await host.applyOrderPayment(orderId, intent.id, channel, attempt.id)
    return
  }
  if (intent.status === 'requires_action' || intent.status === 'processing') {
    await store.updateAttempt(attempt.id, { state: 'processing', paymentIntentId: intent.id })
    throw new PayvoraError(intent.status === 'requires_action' ? 'ACTION_REQUIRED' : 'PAYMENT_PENDING', { status: intent.status })
  }
  await store.updateAttempt(attempt.id, { state: 'failed', paymentIntentId: intent.id })
  throw new PayvoraError('TOKEN_INVALID', { status: intent.status })
}

export function challengeExpired(host: ModuleHost, challenge: { state: string; expiresAt: string }): boolean {
  return challenge.state === 'expired' || Date.parse(challenge.expiresAt) <= host.config.now().getTime()
}

export async function paidMpp(host: ModuleHost, order: OrderRow, challengeId?: string) {
  const store = await host.use()
  const challenge = challengeId ? await store.getChallenge(challengeId) : await store.latestChallenge(order.id)
  if (challengeId && (!challenge || challenge.orderId !== order.id)) throw new PayvoraError('CHALLENGE_NOT_FOUND')
  const receipt = challenge?.orderId === order.id ? await host.rememberMppReceipt(store, order.id, challenge) : undefined
  return { status: 200 as const, order: host.publicOrder(order), receipt }
}

export async function rememberMppReceipt(store: PayvoraStore, orderId: string, challenge: { id: string; attemptId?: string; amount: number; currency: string; receipt?: { challengeId: string; paymentIntentId: string; amountMinor: number; currency: string } | null }) {
  if (challenge.receipt) return challenge.receipt
  const attempts = await store.listAttempts(orderId)
  const paid = attempts.find((attempt) => attempt.paymentIntentId && (attempt.id === challenge.attemptId || attempt.channel === 'mpp'))
  if (!paid?.paymentIntentId) return null
  const receipt = { challengeId: challenge.id, paymentIntentId: paid.paymentIntentId, amountMinor: challenge.amount, currency: challenge.currency }
  await store.updateChallenge(challenge.id, { state: 'paid', receipt })
  return receipt
}

export async function confirmMachineCharge(host: ModuleHost, attempt: { id?: string; paymentIntentId?: string | null }, input: { token: string; amount: number; currency: string; idempotencyKey: string; metadata: Record<string, string> }, orderId?: string) {
  try {
    return await host.requireStripe().confirmSptPayment(input)
  } catch (error) {
    if (isPayvoraError(error) && (error.code === 'TOKEN_INVALID' || error.code === 'TOKEN_EXPIRED' || error.code === 'SPT_AMOUNT_EXCEEDED')) {
      if (orderId) await host.releaseUnusedAttempt(orderId, attempt)
      else await host.failAttemptIfNoCharge(attempt)
    }
    throw error
  }
}

export async function failAttemptIfNoCharge(host: ModuleHost, attempt: { id?: string; paymentIntentId?: string | null }): Promise<void> {
  if (!attempt.id || attempt.paymentIntentId) return
  await (await host.use()).updateAttempt(attempt.id, { state: 'failed' })
}

export async function releaseUnusedAttempt(host: ModuleHost, orderId: string, attempt: { id?: string; paymentIntentId?: string | null }): Promise<void> {
  if (!attempt.id || attempt.paymentIntentId) return
  const store = await host.use()
  const open = await store.findOpenChallenge(orderId)
  if (open && !host.challengeExpired(open)) return
  await store.updateAttempt(attempt.id, { state: 'failed' })
}

export async function resolveMppChallenge(host: ModuleHost, store: PayvoraStore, order: { id: string; totalMinor: number; currency: string; paymentStatus: string }, input: { paymentCredential?: string; challengeId?: string }) {
  if (input.challengeId) {
    const found = await store.getChallenge(input.challengeId)
    if (!found || found.orderId !== order.id) throw new PayvoraError('CHALLENGE_NOT_FOUND')
    if (host.challengeExpired(found)) {
      if (found.state !== 'expired') await store.updateChallenge(found.id, { state: 'expired' })
      if (input.paymentCredential) throw new PayvoraError('TOKEN_EXPIRED')
      return host.mintMppChallenge(store, order)
    }
    return found
  }
  const open = await store.findOpenChallenge(order.id)
  if (open && !host.challengeExpired(open)) return open
  if (open && open.state !== 'expired') await store.updateChallenge(open.id, { state: 'expired' })
  return host.mintMppChallenge(store, order)
}

export async function mintMppChallenge(host: ModuleHost, store: PayvoraStore, order: { id: string; totalMinor: number; currency: string; paymentStatus: string }) {
  const open = await store.findOpenChallenge(order.id)
  if (open && !host.challengeExpired(open)) return open
  if (open) await store.updateChallenge(open.id, { state: 'expired' })
  const attempt = await host.reserveAttempt(order, 'mpp', `mpp:${order.id}`)
  const id = createId('ch')
  const expiresAt = new Date(host.config.now().getTime() + 10 * 60 * 1000).toISOString()
  const binding = sha256(`${id}:${order.id}:${order.totalMinor}:${order.currency}`)
  await store.insertChallenge({ id, orderId: order.id, attemptId: attempt.id, bindingDigest: binding, amount: order.totalMinor, currency: order.currency, expiresAt, state: 'open' })
  const created = await store.getChallenge(id)
  if (!created) throw new PayvoraError('CHALLENGE_NOT_FOUND')
  return created
}

export async function fulfill(host: ModuleHost, orderId: string): Promise<void> {
  const store = await host.use()
  const order = await store.getOrder(orderId)
  if (!order) return
  const quote = order.quoteId ? await store.getQuote(order.quoteId) : null
  if (quote?.oneTimePriceId) {
    await host.fulfillCatalogOrder(order, quote)
    return
  }
  const service = quote?.serviceId ? await store.getService(quote.serviceId) : null
  const handler = quote?.serviceId ? host.handlers.get(quote.serviceId) : undefined
  if (!quote || !service || !handler) {
    await host.noteOrderFulfillment(orderId, quote?.accountId ?? null, 'failed')
    return
  }
  if (service.fulfillmentMode === 'async') {
    await store.insertJob(orderId)
    await store.updateOrder(orderId, { fulfillmentStatus: 'queued' })
    return
  }
  await store.updateOrder(orderId, { fulfillmentStatus: 'running' })
  try {
    const result = await handler.fulfillment.handler(quote.input, { orderId })
    if (result !== undefined) {
      assertJson(result)
    }
    await host.noteOrderFulfillment(orderId, quote.accountId ?? null, 'fulfilled', { fulfillmentStatus: 'succeeded', orderStatus: 'fulfilled', result })
  } catch (error) {
    if (isPayvoraError(error) && error.code === 'INVALID_OUTPUT') {
      throw error
    }
    await host.noteOrderFulfillment(orderId, quote.accountId ?? null, 'failed')
  }
}

export async function authorizedOrder(host: ModuleHost, orderId: string, accessToken: string): Promise<OrderRow> {
  const order = await (await host.use()).getOrder(orderId)
  if (!order || !safeEqual(order.accessTokenHash, sha256(accessToken))) throw new PayvoraError('ORDER_NOT_FOUND')
  return order
}

export function publicOrder(order: OrderRow): PublicOrder {
  return {
    orderId: order.id,
    paymentStatus: order.paymentStatus,
    fulfillmentStatus: order.fulfillmentStatus,
    orderStatus: order.orderStatus,
    totalMinor: order.totalMinor,
    subtotalMinor: order.subtotalMinor ?? null,
    discountMinor: order.discountMinor ?? null,
    taxMinor: order.taxMinor ?? null,
    taxBehavior: order.taxBehavior ?? null,
    taxStatus: order.taxStatus ?? 'unknown',
    currency: order.currency,
    result: order.fulfillmentStatus === 'succeeded' ? order.result : null,
  }
}

export async function recoverAttempts(host: ModuleHost, rows: Array<{ id: string; orderId: string; channel: string; paymentIntentId: string | null }>, dryRun: boolean): Promise<{ findings: Array<{ code: string; detail: string }>; recoveredAttempts: string[] }> {
  const findings: Array<{ code: string; detail: string }> = []
  const recoveredAttempts: string[] = []
  if (!host.stripe) return { findings, recoveredAttempts }
  for (const row of rows) {
    if (!row.paymentIntentId) continue
    let intent: { id: string; status: string }
    try {
      intent = await host.stripe.retrievePaymentIntent(row.paymentIntentId)
    } catch {
      findings.push({ code: 'PAYMENT_INTENT_UNKNOWN', detail: `${row.id} ${row.paymentIntentId}` })
      continue
    }
    if (intent.status === 'processing' || intent.status === 'requires_action') {
      findings.push({ code: 'PAYMENT_STILL_PROCESSING', detail: `${row.id} ${intent.status}` })
      continue
    }
    if (dryRun) {
      findings.push({ code: intent.status === 'succeeded' ? 'PAYMENT_RECOVERABLE' : 'PAYMENT_TERMINAL', detail: `${row.id} ${intent.status}` })
      continue
    }
    if (intent.status === 'succeeded') {
      await host.applyOrderPayment(row.orderId, intent.id, row.channel, row.id)
      recoveredAttempts.push(row.id)
      continue
    }
    await (await host.use()).updateAttempt(row.id, { state: intent.status === 'failed' ? 'failed' : 'canceled', paymentIntentId: intent.id })
    recoveredAttempts.push(row.id)
  }
  return { findings, recoveredAttempts }
}

export async function recoverPurchases(host: ModuleHost, rows: Array<{ id: string; kind: string; channel?: string | null; state: string; paymentIntentId?: string | null; accountId?: string | null; targetId: string; billingInterval?: string | null; currency: string; amountMinor: number; promotionCode?: string | null }>, dryRun: boolean): Promise<{ findings: Array<{ code: string; detail: string }>; recoveredPurchases: string[] }> {
  const findings: Array<{ code: string; detail: string }> = []
  const recoveredPurchases: string[] = []
  if (!host.stripe) return { findings, recoveredPurchases }
  for (const purchase of rows) {
    if (!purchase.paymentIntentId || purchase.channel === 'checkout') continue
    if (purchase.kind !== 'credit_package' && purchase.kind !== 'subscription') continue
    let intent: { id: string; status: string }
    try {
      intent = await host.stripe.retrievePaymentIntent(purchase.paymentIntentId)
    } catch {
      findings.push({ code: 'PAYMENT_INTENT_UNKNOWN', detail: `${purchase.id} ${purchase.paymentIntentId}` })
      continue
    }
    if (intent.status === 'processing' || intent.status === 'requires_action') {
      findings.push({ code: 'PAYMENT_STILL_PROCESSING', detail: `${purchase.id} ${intent.status}` })
      continue
    }
    if (dryRun) {
      findings.push({ code: intent.status === 'succeeded' ? 'PAYMENT_RECOVERABLE' : 'PAYMENT_TERMINAL', detail: `${purchase.id} ${intent.status}` })
      continue
    }
    if (intent.status === 'succeeded') {
      await host.settlePurchaseIntent(purchase, { id: `reconcile:${purchase.id}`, type: 'payment_intent.succeeded', data: { object: { id: intent.id } } })
      recoveredPurchases.push(purchase.id)
      continue
    }
    await (await host.use()).updatePurchase(purchase.id, { state: intent.status === 'failed' ? 'failed' : 'canceled', paymentIntentId: intent.id })
    recoveredPurchases.push(purchase.id)
  }
  return { findings, recoveredPurchases }
}

async function checkoutSessionFor(host: ModuleHost, sessionId: string): Promise<Record<string, any> | undefined> {
  if (!host.stripe) {
    return undefined
  }
  try {
    return await host.stripe.retrieveCheckoutSession(sessionId)
  } catch {
    return undefined
  }
}

export async function onPaymentIntent(host: ModuleHost, event: StripeEvent): Promise<void> {
  const object = event.data.object
  const paymentIntentId = typeof object?.id === 'string' ? object.id : ''
  if (!paymentIntentId) return
  const store = await host.use()
  const attempt = hasFeature(host, 'guest-orders') ? await store.findAttemptByPaymentIntent(paymentIntentId) : null
  if (!attempt) {
    const purchase = hasFeature(host, 'account-purchases') ? await store.findPurchaseByPaymentIntent(paymentIntentId) : null
    if (purchase && purchase.channel !== 'checkout') await host.settlePurchaseIntent(purchase, event)
    else await store.audit({ accountId: null, action: 'uncorrelated_payment_intent', payload: { eventId: event.id, paymentIntentId, type: event.type } })
    return
  }
  if (event.type === 'payment_intent.processing') {
    if (attempt.state !== 'paid') await store.updateAttempt(attempt.id, { state: 'processing', paymentIntentId })
    return
  }
  if (event.type === 'payment_intent.succeeded') {
    const checkoutSession = attempt.channel === 'checkout' && attempt.checkoutSessionId ? await checkoutSessionFor(host, attempt.checkoutSessionId) : undefined
    const untaxedCode = typeof checkoutSession?.metadata?.untaxedCode === 'string' ? checkoutSession.metadata.untaxedCode : undefined
    await host.applyOrderPayment(attempt.orderId, paymentIntentId, attempt.channel, attempt.id, untaxedCode, checkoutSession)
    return
  }
  if (event.type === 'payment_intent.payment_failed' || event.type === 'payment_intent.canceled') {
    if (attempt.state === 'paid') return
    await store.updateAttempt(attempt.id, { state: event.type === 'payment_intent.canceled' ? 'canceled' : 'failed', paymentIntentId })
  }
}

export async function onChargeRefunded(host: ModuleHost, event: StripeEvent): Promise<void> {
  await applyChargeRefund(host as unknown as ModuleHost, event.data.object)
}

export async function onDispute(host: ModuleHost, event: StripeEvent): Promise<void> {
  await applyDispute(host as unknown as ModuleHost, event)
}

export async function expireStripeSessions(host: ModuleHost, stale: Array<{ id: string; channel?: string; checkout_session_id?: string | null }>, expiredIds: string[]): Promise<void> {
  if (!host.stripe) return
  const expired = new Set(expiredIds)
  for (const row of stale) {
    if (!expired.has(row.id) || row.channel !== 'checkout' || !row.checkout_session_id) continue
    try {
      await host.stripe.expireCheckoutSession(row.checkout_session_id)
    } catch {
      // The Checkout Session may already be complete or expired at Stripe.
    }
  }
}

export async function billingView(host: ModuleHost, accountId: string) {
  const store = await host.use()
  const account = await store.getAccount(accountId)
  if (!account) return null
  const pending = account.pendingDowngradePlanId ? await store.getPlan(account.pendingDowngradePlanId) : null
  const payments = await store.listPayments({ accountId, limit: 8 })
  const latest = payments.items.find((item) => item.type !== 'refund')
  const credits = hasFeature(host, 'credits') ? await host.credits.getBalance(accountId) : { total: 0, available: 0, reserved: 0, debt: account.creditDebt, netAvailable: 0 - account.creditDebt, frozen: 0, byBucket: { rollover: 0, plan: 0, promo: 0, topup: 0, trial: 0 }, lots: [] }
  const activeTrial = await openActiveTrial(host, store, accountId)
  return { ...account, pendingDowngradePlanName: pending?.name ?? null, credits, activeTrial, tax: { subtotalMinor: latest?.subtotalMinor ?? null, discountMinor: latest?.discountMinor ?? null, taxMinor: latest?.taxMinor ?? null, totalMinor: latest?.totalMinor ?? null, taxBehavior: latest?.taxBehavior ?? null, taxStatus: latest?.taxStatus ?? 'unknown' } }
}

async function openActiveTrial(host: ModuleHost, store: PayvoraStore, accountId: string): Promise<ActiveTrialSummary | null> {
  if (!hasFeature(host, 'trials')) return null
  const trial = await store.findOpenTrial(accountId)
  if (!trial) return null
  const plan = trial.targetPlanId ? await store.getPlan(trial.targetPlanId) : null
  return activeTrialSummary(accountTrialView(trial, plan?.name ?? null))
}
