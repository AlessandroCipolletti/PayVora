import type { ModuleHost } from './modules/host.js'
import { discountMinor, positive } from './modules/helpers.js'
import { overageLine } from './modules/checkout.js'
import { taxedCheckout, taxedSubscriptionFromCharge } from './modules/tax-charge.js'
import { isPayvoraError, PayvoraError } from '../errors.js'
import { hasFeature, requireFeature } from '../features/runtime.js'
import { canonicalJson, createId, sha256 } from '../ids.js'
import { taxTreatmentFor } from './modules/tax-record.js'
import { PayvoraStore } from '../storage/store.js'
import type { StripeEvent } from '../stripe/types.js'
import { paidPeriodEndUnix } from './modules/period.js'

export async function requireSyncedPlanPrice(host: ModuleHost, plan: { id: string; currency: string }, interval: string, currency?: string) {
  const wanted = (currency ?? plan.currency).toLowerCase()
  const prices = await (await host.use()).listPrices(plan.id)
  const match = prices.find((price) => price.interval === interval && price.currency === wanted)
  if (!match) throw new PayvoraError('CURRENCY_NOT_AVAILABLE', { currency: wanted, interval })
  if (!match.stripePriceId) throw new PayvoraError('PRICE_NOT_FOUND', { currency: wanted, interval })
  return { ...match, stripePriceId: match.stripePriceId }
}

export async function requireSyncedPackagePrice(host: ModuleHost, pack: { id: string; currency: string }, currency?: string) {
  const wanted = (currency ?? pack.currency).toLowerCase()
  const prices = await (await host.use()).listPackagePrices(pack.id)
  const match = prices.find((price) => price.currency === wanted && price.active)
  if (!match) throw new PayvoraError('CURRENCY_NOT_AVAILABLE', { currency: wanted })
  if (!match.stripePriceId) throw new PayvoraError('PRICE_NOT_FOUND', { currency: wanted })
  return { ...match, stripePriceId: match.stripePriceId }
}

export async function requireSyncedOneTimePrice(host: ModuleHost, offer: { id: string; currency: string }, currency?: string) {
  const wanted = (currency ?? offer.currency).toLowerCase()
  const prices = await (await host.use()).listOneTimeAmounts(offer.id)
  const match = prices.find((price) => price.currency === wanted && price.active)
  if (!match) throw new PayvoraError('CURRENCY_NOT_AVAILABLE', { currency: wanted })
  if (!match.stripePriceId) throw new PayvoraError('PRICE_NOT_FOUND', { currency: wanted })
  return { ...match, stripePriceId: match.stripePriceId }
}

export async function deactivateCatalog(host: ModuleHost, kind: 'plan' | 'package' | 'one_time', id: string): Promise<void> {
  const store = await host.use()
  const stripe = host.stripe
  if (kind === 'plan') {
    const plan = (await store.getPlan(id)) ?? (await store.getPlanBySlug(id))
    if (!plan) throw new PayvoraError('PLAN_NOT_FOUND')
    for (const price of await store.listPrices(plan.id)) {
      if (price.stripePriceId && stripe) await stripe.deactivatePrice(price.stripePriceId)
    }
    if (hasFeature(host, 'auto-top-up')) {
      for (const top of await store.listPlanTopUps(plan.id)) {
        if (top.stripePriceId && stripe) await stripe.deactivatePrice(top.stripePriceId)
      }
    }
    await store.setPlanActive(plan.id, false)
    return
  }
  if (kind === 'package') {
    const pack = (await store.getPackage(id)) ?? (await store.getPackageBySlug(id))
    if (!pack) throw new PayvoraError('PACKAGE_NOT_FOUND')
    for (const price of await store.listPackagePrices(pack.id)) {
      if (price.stripePriceId && stripe) await stripe.deactivatePrice(price.stripePriceId)
    }
    await store.setPackageActive(pack.id, false)
    return
  }
  const offer = (await store.getOneTime(id)) ?? (await store.getOneTimeBySlug(id))
  if (!offer) throw new PayvoraError('PRICE_NOT_FOUND')
  for (const price of await store.listOneTimeAmounts(offer.id)) {
    if (price.stripePriceId && stripe) await stripe.deactivatePrice(price.stripePriceId)
  }
  await store.setOneTimeActive(offer.id, false)
}

export async function createCatalogQuote(host: ModuleHost, input: { oneTimePriceId?: string; input?: Record<string, unknown>; maxTotalMinor?: number; currency?: string; accountId?: string }) {
  const store = await host.use()
  const offer = (await store.getOneTime(input.oneTimePriceId ?? '')) ?? (await store.getOneTimeBySlug(input.oneTimePriceId ?? ''))
  if (!offer?.isActive) throw new PayvoraError('PRICE_NOT_FOUND')
  const wanted = (input.currency ?? host.config.currency).toLowerCase()
  const priced = (await store.listOneTimeAmounts(offer.id)).find((price) => price.currency === wanted && price.active)
  if (!priced) throw new PayvoraError('CURRENCY_NOT_AVAILABLE', { currency: wanted })
  const total = priced.amountCents
  positive(total)
  if ((priced.creditsGranted ?? offer.creditsGranted) > 0) requireFeature(host, 'credits')
  if (input.maxTotalMinor !== undefined && total > input.maxTotalMinor) throw new PayvoraError('BUDGET_EXCEEDED', { total, maxTotalMinor: input.maxTotalMinor })
  const id = createId('qt')
  const payload = input.input ?? {}
  const expiresAt = new Date(host.config.now().getTime() + host.config.quoteTtlSeconds * 1000).toISOString()
  await store.insertQuote({ id, serviceId: offer.id, serviceVersion: 'catalog', input: payload, inputDigest: sha256(canonicalJson(payload)), subtotal: total, tax: 0, total, currency: wanted, expiresAt, oneTimePriceId: offer.id, accountId: input.accountId ?? null, quoteKind: 'one_time_catalog' })
  return { id, oneTimePriceId: offer.id, serviceId: null, serviceVersion: 'catalog', amountSubtotalMinor: total, taxMinor: 0, amountTotalMinor: total, currency: wanted, expiresAt, paymentChannels: host.config.stripe.channels, taxTreatment: taxTreatmentFor(host.config.stripe.tax, priced.taxBehavior ?? offer.taxBehavior) }
}

export async function fulfillCatalogOrder(host: ModuleHost, order: { id: string }, quote: { oneTimePriceId: string; accountId?: string | null; currency: string }): Promise<void> {
  const store = await host.use()
  const offer = await store.getOneTime(quote.oneTimePriceId)
  if (!offer) {
    await host.noteOrderFulfillment(order.id, quote.accountId ?? null, 'failed')
    return
  }
  const priced = (await store.listOneTimeAmounts(offer.id)).find((price) => price.currency === quote.currency)
  const credits = priced?.creditsGranted ?? offer.creditsGranted
  if (quote.accountId && credits > 0) {
    requireFeature(host, 'credits')
    await host.credits.grant({ accountId: quote.accountId, amount: credits, reason: 'one_time_catalog', idempotencyKey: `catalog-grant:${order.id}`, kind: 'grant', metadata: { oneTimePriceId: offer.id } })
  }
  await host.noteOrderFulfillment(order.id, quote.accountId ?? null, 'fulfilled', { fulfillmentStatus: 'succeeded', orderStatus: 'fulfilled', result: { oneTimePriceId: offer.id, slug: offer.slug, name: offer.name } })
}

export async function noteOrderFulfillment(host: ModuleHost, orderId: string, accountId: string | null, outcome: 'fulfilled' | 'failed', patch?: { fulfillmentStatus: string; orderStatus: string; result?: unknown }): Promise<void> {
  const store = await host.use()
  await host.withEvents(() => store.transaction(async () => {
    await store.updateOrder(orderId, patch ?? { fulfillmentStatus: 'failed', orderStatus: 'failed' })
    await host.recordEvent({
      type: outcome === 'fulfilled' ? 'order.fulfilled' : 'order.failed',
      accountId,
      correlationId: orderId,
      data: { orderId },
    })
  }))
}

export async function payPurchase(host: ModuleHost, input: { accountId?: string; kind: 'credit_package' | 'subscription'; targetId: string; billingInterval?: 'month' | 'year'; channel: 'checkout' | 'spt' | 'mpp'; currency?: string; successUrl?: string; cancelUrl?: string; promotionCode?: string; idempotencyKey: string; sharedPaymentToken?: string; paymentCredential?: string; challengeId?: string; userId?: string }): Promise<any> {
  if (!input.accountId) throw new PayvoraError('ACCOUNT_REQUIRED')
  if (input.kind !== 'credit_package' && input.kind !== 'subscription') throw new PayvoraError('PURCHASE_KIND_INVALID')
  if (input.kind === 'credit_package') requireFeature(host, 'credits')
  if (input.kind === 'subscription') requireFeature(host, 'subscriptions')
  if (input.channel === 'spt' || input.channel === 'mpp') requireFeature(host, 'agent-payments')
  if (!host.channelEnabled(input.channel)) throw new PayvoraError('CHANNEL_UNAVAILABLE', { channel: input.channel })
  const accountId = input.accountId
  return host.withLock(`purchase:${accountId}`, async () => {
    const store = await host.use()
    const existing = await store.findPurchaseByIdempotency(accountId, input.idempotencyKey)
    const open = await store.findOpenPurchase(accountId)
    if (existing && ['attempting', 'processing', 'paid'].includes(existing.state)) {
      if (existing.channel !== input.channel) throw new PayvoraError('CHANNEL_CONFLICT', { channel: existing.channel, kind: existing.kind })
    } else if (open) {
      throw new PayvoraError('CHANNEL_CONFLICT', { channel: open.channel, kind: open.kind })
    }
    const priced = await host.priceAccountPurchase({ ...input, accountId })
    if (!existing || !['attempting', 'processing', 'paid'].includes(existing.state)) {
      if (input.kind === 'credit_package') await host.requirePackEligible(accountId)
      if (input.kind === 'subscription') {
        const account = await store.ensureAccount(accountId, input.userId)
        if (account.stripeSubscriptionId && (account.status === 'active' || account.status === 'trialing')) throw new PayvoraError('INVALID_SUBSCRIPTION_CHANGE', {}, 'Subscription already active. Renewals are invoiced by Stripe.')
      }
    }
    const purchase = existing && ['attempting', 'processing', 'paid'].includes(existing.state)
      ? existing
      : await store.insertPurchase({ kind: input.kind, accountId, targetId: priced.targetId, billingInterval: input.billingInterval ?? null, amountMinor: priced.amount, currency: priced.currency, state: 'attempting', channel: input.channel, idempotencyKey: input.idempotencyKey, promotionCode: input.promotionCode ?? null, metadata: { discountCodeId: priced.discountId, subtotal: priced.subtotal } })
    if (purchase.state === 'paid') return { purchaseId: purchase.id, status: 'paid', alreadyPaid: true }
    if (input.channel === 'checkout') return host.checkoutPurchase(purchase, priced, input)
    if (input.channel === 'spt') return host.machinePurchase(purchase, priced, input, input.sharedPaymentToken)
    return host.mppPurchase(purchase, priced, input)
  })
}

export async function priceAccountPurchase(host: ModuleHost, input: { accountId?: string; kind: 'credit_package' | 'subscription'; targetId: string; billingInterval?: 'month' | 'year'; currency?: string; promotionCode?: string; userId?: string }) {
  const store = await host.use()
  if (input.kind === 'subscription') {
    const plan = (await store.getPlan(input.targetId)) ?? (await store.getPlanBySlug(input.targetId))
    if (!plan?.isActive) throw new PayvoraError('PLAN_NOT_FOUND')
    const interval = input.billingInterval === 'year' ? 'year' : 'month'
    const price = await host.requireSyncedPlanPrice(plan, interval, input.currency)
    if (input.promotionCode) requireFeature(host, 'discounts')
    const discount = input.promotionCode ? await host.discounts.validate({ code: input.promotionCode, context: 'subscription', planId: plan.id, userId: input.userId, accountId: input.accountId, currency: price.currency }) : null
    const amount = price.promotionalAmountCents - discountMinor(price.promotionalAmountCents, discount)
    return { targetId: plan.id, stripePriceId: price.stripePriceId!, currency: price.currency, subtotal: price.promotionalAmountCents, amount, discount, discountId: discount?.id ?? '', interval, plan }
  }
  const pack = (await store.getPackage(input.targetId)) ?? (await store.getPackageBySlug(input.targetId))
  if (!pack?.isActive) throw new PayvoraError('PACKAGE_NOT_FOUND')
  const price = await host.requireSyncedPackagePrice(pack, input.currency)
  if (input.promotionCode) requireFeature(host, 'discounts')
  const discount = input.promotionCode ? await host.discounts.validate({ code: input.promotionCode, context: 'credit_package', userId: input.userId, accountId: input.accountId, currency: price.currency }) : null
  const amount = price.amountCents - discountMinor(price.amountCents, discount)
  return { targetId: pack.id, stripePriceId: price.stripePriceId!, currency: price.currency, subtotal: price.amountCents, amount, discount, discountId: discount?.id ?? '', interval: null as string | null, pack }
}

export async function checkoutPurchase(host: ModuleHost, purchase: any, priced: any, input: { accountId?: string; successUrl?: string; cancelUrl?: string; idempotencyKey: string; userId?: string; kind: string; billingInterval?: string }) {
  if (!input.successUrl || !input.cancelUrl) throw new PayvoraError('INVALID_INPUT', { field: 'successUrl' })
  if (purchase.checkoutUrl) return { purchaseId: purchase.id, sessionId: purchase.checkoutSessionId, url: purchase.checkoutUrl }
  const account = await (await host.use()).ensureAccount(input.accountId!, input.userId)
  if (account.blockedAt) throw new PayvoraError('ACCOUNT_BLOCKED')
  const customerId = await host.ensureCustomer(account)
  const metadata: Record<string, string> = { kind: input.kind, accountId: account.accountId, purchaseId: purchase.id, userId: input.userId ?? '', discountCodeId: priced.discountId, promotionCode: purchase.promotionCode ?? '', channel: 'checkout' }
  if (input.kind === 'subscription') {
    metadata.planId = priced.targetId
    metadata.billingInterval = input.billingInterval ?? 'month'
  } else {
    metadata.packageId = priced.targetId
  }
  let overage: Awaited<ReturnType<typeof overageLine>> = {}
  if (input.kind === 'subscription' && hasFeature(host, 'metered-overage')) {
    const plan = await (await host.use()).getPlan(priced.targetId)
    if (plan) {
      overage = await overageLine(host, await host.use(), account, plan, input.billingInterval ?? 'month', priced.currency)
    }
  }
  const session = await taxedCheckout(host, {
    mode: input.kind === 'subscription' ? 'subscription' : 'payment',
    customerId,
    priceId: priced.stripePriceId,
    successUrl: input.successUrl,
    cancelUrl: input.cancelUrl,
    metadata,
    subscriptionMetadata: input.kind === 'subscription' ? { accountId: account.accountId, planId: priced.targetId, billingInterval: input.billingInterval ?? 'month' } : undefined,
    promotionCodeId: priced.discount?.stripePromotionCodeId ?? undefined,
    ...overage,
    amountMinor: priced.amount,
    idempotencyKey: input.idempotencyKey,
  })
  await (await host.use()).updatePurchase(purchase.id, { checkoutSessionId: session.id, checkoutUrl: session.url })
  return { purchaseId: purchase.id, sessionId: session.id, url: session.url }
}

export async function machinePurchase(host: ModuleHost, purchase: any, priced: any, input: { accountId?: string; idempotencyKey: string; userId?: string; kind: string; billingInterval?: string }, token?: string) {
  if (!token) throw new PayvoraError('INVALID_INPUT', { field: 'sharedPaymentToken' })
  const metadata: Record<string, string> = { accountId: input.accountId ?? '', purchaseId: purchase.id, kind: input.kind }
  if (priced.discountId) metadata.discountCodeId = priced.discountId
  try {
    const intent = await host.confirmMachineCharge(purchase, { token, amount: priced.amount, currency: priced.currency, idempotencyKey: purchase.paymentIntentId ? purchase.idempotencyKey : input.idempotencyKey, metadata })
    return await host.finishMachinePurchase(purchase, priced, input, intent, 'spt')
  } catch (error) {
    if (isPayvoraError(error) && (error.code === 'TOKEN_INVALID' || error.code === 'TOKEN_EXPIRED' || error.code === 'SPT_AMOUNT_EXCEEDED')) {
      const current = await (await host.use()).getPurchase(purchase.id)
      if (current && !current.paymentIntentId && current.state === 'attempting') await (await host.use()).updatePurchase(purchase.id, { state: 'failed' })
    }
    throw error
  }
}

export async function mppPurchase(host: ModuleHost, purchase: any, priced: any, input: { accountId?: string; idempotencyKey: string; userId?: string; kind: string; billingInterval?: string; paymentCredential?: string; challengeId?: string }) {
  const profileId = host.config.stripe.businessProfileId
  if (!profileId) throw new PayvoraError('CHANNEL_UNAVAILABLE', { channel: 'mpp', reason: 'profile' })
  const store = await host.use()
  const challenge = await host.resolvePurchaseChallenge(store, purchase, priced, input)
  if (!input.paymentCredential) {
    return { status: 402 as const, purchaseId: purchase.id, challengeId: challenge.id, amountMinor: challenge.amount, currency: challenge.currency, expiresAt: challenge.expiresAt, profileId, method: 'stripe' as const, intent: 'charge' as const }
  }
  const intent = await host.confirmMachineCharge(purchase, { token: input.paymentCredential, amount: challenge.amount, currency: challenge.currency, idempotencyKey: `mpp:${challenge.id}`, metadata: { accountId: input.accountId ?? '', purchaseId: purchase.id, kind: input.kind, challengeId: challenge.id, profileId } })
  const settled = await host.finishMachinePurchase(purchase, priced, input, intent, 'mpp')
  await store.updateChallenge(challenge.id, { state: 'paid', receipt: { challengeId: challenge.id, paymentIntentId: intent.id, amountMinor: intent.amount, currency: intent.currency } })
  return { ...settled, status: 200 as const, receipt: { challengeId: challenge.id, paymentIntentId: intent.id, amountMinor: intent.amount, currency: intent.currency } }
}

export async function finishMachinePurchase(host: ModuleHost, purchase: any, priced: any, input: { accountId?: string; userId?: string; kind: string; billingInterval?: string; promotionCode?: string }, intent: { id: string; status: string; amount: number; currency: string }, channel: string) {
  const store = await host.use()
  if (intent.status === 'succeeded') {
    await host.settleAccountPurchase(purchase, priced, input, intent, channel)
    await store.updatePurchase(purchase.id, { state: 'paid', paymentIntentId: intent.id })
    return { purchaseId: purchase.id, status: 'paid' as const, paymentIntentId: intent.id }
  }
  if (intent.status === 'requires_action' || intent.status === 'processing') {
    await store.updatePurchase(purchase.id, { state: 'processing', paymentIntentId: intent.id })
    throw new PayvoraError(intent.status === 'requires_action' ? 'ACTION_REQUIRED' : 'PAYMENT_PENDING', { status: intent.status, purchaseId: purchase.id })
  }
  await store.updatePurchase(purchase.id, { state: 'failed', paymentIntentId: intent.id })
  throw new PayvoraError('TOKEN_INVALID', { status: intent.status })
}

export async function settleAccountPurchase(host: ModuleHost, purchase: any, priced: any, input: { accountId?: string; userId?: string; billingInterval?: string }, intent: { id: string; amount: number; currency: string }, channel: string) {
  const session = {
    id: `purchase:${purchase.id}`,
    customer: null as string | null,
    subscription: null as string | null,
    payment_intent: intent.id,
    amount_subtotal: priced.subtotal,
    amount_total: intent.amount,
    currency: intent.currency,
    metadata: {
      accountId: input.accountId,
      userId: input.userId ?? '',
      planId: purchase.kind === 'subscription' ? purchase.targetId : '',
      packageId: purchase.kind === 'credit_package' ? purchase.targetId : '',
      billingInterval: input.billingInterval ?? purchase.billingInterval ?? 'month',
      discountCodeId: priced.discountId ?? '',
      promotionCode: purchase.promotionCode ?? '',
      channel,
      purchaseId: purchase.id,
    },
  }
  if (purchase.kind === 'subscription') {
    const account = await (await host.use()).ensureAccount(input.accountId!, input.userId)
    const customerId = await host.ensureCustomer(account)
    const trialEnd = paidPeriodEndUnix(session.metadata.billingInterval, host.config.now().getTime())
    const subscription = await taxedSubscriptionFromCharge(host, { customerId, priceId: priced.stripePriceId, metadata: { accountId: account.accountId, planId: purchase.targetId, billingInterval: session.metadata.billingInterval }, trialEnd, amountMinor: priced.amount, idempotencyKey: `subscription-from-charge:${purchase.id}` })
    session.customer = customerId
    session.subscription = subscription.id
    await host.activateSubscription(session)
    return
  }
  const account = await (await host.use()).getAccount(input.accountId!)
  session.customer = account?.stripeCustomerId ?? null
  await host.grantPackage(session)
}

export async function resolvePurchaseChallenge(host: ModuleHost, store: PayvoraStore, purchase: { id: string }, priced: { amount: number; currency: string }, input: { challengeId?: string }) {
  if (input.challengeId) {
    const found = await store.getChallenge(input.challengeId)
    if (!found || found.purchaseId !== purchase.id && found.orderId !== purchase.id) throw new PayvoraError('CHALLENGE_NOT_FOUND')
    if (host.challengeExpired(found)) {
      if (found.state !== 'expired') await store.updateChallenge(found.id, { state: 'expired' })
      return host.mintPurchaseChallenge(store, purchase, priced)
    }
    return found
  }
  const open = await store.findOpenChallenge(purchase.id)
  if (open && !host.challengeExpired(open)) return open
  if (open && open.state !== 'expired') await store.updateChallenge(open.id, { state: 'expired' })
  return host.mintPurchaseChallenge(store, purchase, priced)
}

export async function mintPurchaseChallenge(host: ModuleHost, store: PayvoraStore, purchase: { id: string }, priced: { amount: number; currency: string }) {
  const id = createId('ch')
  const expiresAt = new Date(host.config.now().getTime() + 10 * 60 * 1000).toISOString()
  await store.insertChallenge({ id, orderId: purchase.id, attemptId: purchase.id, purchaseId: purchase.id, bindingDigest: sha256(`${id}:${purchase.id}:${priced.amount}:${priced.currency}`), amount: priced.amount, currency: priced.currency, expiresAt, state: 'open' })
  const created = await store.getChallenge(id)
  if (!created) throw new PayvoraError('CHALLENGE_NOT_FOUND')
  return created
}

export async function settlePurchaseIntent(host: ModuleHost, purchase: any, event: StripeEvent): Promise<void> {
  const store = await host.use()
  if (event.type === 'payment_intent.processing') {
    if (purchase.state !== 'paid') await store.updatePurchase(purchase.id, { state: 'processing', paymentIntentId: event.data.object.id })
    return
  }
  if (event.type === 'payment_intent.payment_failed' || event.type === 'payment_intent.canceled') {
    if (purchase.state === 'paid') return
    await store.updatePurchase(purchase.id, { state: event.type === 'payment_intent.canceled' ? 'canceled' : 'failed', paymentIntentId: event.data.object.id })
    return
  }
  if (event.type !== 'payment_intent.succeeded' || purchase.state === 'paid') return
  const priced = await host.priceAccountPurchase({ kind: purchase.kind, targetId: purchase.targetId, billingInterval: purchase.billingInterval, currency: purchase.currency, promotionCode: purchase.promotionCode ?? undefined, accountId: purchase.accountId, userId: undefined })
  await host.settleAccountPurchase(purchase, priced, { accountId: purchase.accountId, billingInterval: purchase.billingInterval }, { id: event.data.object.id, amount: purchase.amountMinor, currency: purchase.currency }, purchase.channel)
  await store.updatePurchase(purchase.id, { state: 'paid', paymentIntentId: event.data.object.id })
}
