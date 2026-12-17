import { isPayvoraError, PayvoraError } from '../../errors.js'
import { hasFeature } from '../../features/runtime.js'
import { canonicalJson, createId, createSecret, sha256 } from '../../ids.js'
import { nonNegative, positive, validateInput } from './helpers.js'
import { assertJson } from '../../validation/schema.js'
import type { OrderCreateResult } from '../../storage/rows.js'
import type { ModuleHost } from './host.js'
import { taxedCheckout } from './tax-charge.js'
import { taxTreatmentFor } from './tax-record.js'

export function createQuotes(host: ModuleHost) {
  return {
    create: async (input: { serviceId?: string; oneTimePriceId?: string; input?: Record<string, unknown>; maxTotalMinor?: number; currency?: string; accountId?: string }) => {
      const hasService = Boolean(input.serviceId)
      const hasOffer = Boolean(input.oneTimePriceId)
      if (hasService === hasOffer) throw new PayvoraError('INVALID_INPUT', { field: 'serviceId' }, 'Provide serviceId or oneTimePriceId')
      if (hasOffer) return host.createCatalogQuote(input)
      const store = await host.use()
      const service = await store.getService(input.serviceId!)
      const handler = host.handlers.get(input.serviceId!)
      if (!service || !handler) throw new PayvoraError('SERVICE_NOT_FOUND')
      validateInput(service.inputSchema, input.input ?? {})
      let subtotal = 0
      let tax = 0
      let currency = host.config.currency
      if (handler.pricing.type === 'fixed') {
        subtotal = handler.pricing.amountMinor
        currency = handler.pricing.currency
      } else {
        let quoted: { amountMinor: number; taxMinor?: number }
        try {
          quoted = await handler.pricing.quote(input.input ?? {})
        } catch (error) {
          if (isPayvoraError(error)) throw error
          throw new PayvoraError('INVALID_INPUT', {}, error instanceof Error ? error.message : 'Quote failed')
        }
        subtotal = quoted.amountMinor
        tax = quoted.taxMinor ?? 0
        currency = handler.pricing.currency
      }
      positive(subtotal)
      nonNegative(tax)
      const total = subtotal + tax
      if (input.maxTotalMinor !== undefined && total > input.maxTotalMinor) throw new PayvoraError('BUDGET_EXCEEDED', { total, maxTotalMinor: input.maxTotalMinor })
      const id = createId('qt')
      const expiresAt = new Date(host.config.now().getTime() + host.config.quoteTtlSeconds * 1000).toISOString()
      await store.insertQuote({ id, serviceId: service.id, serviceVersion: service.version, input: input.input ?? {}, inputDigest: sha256(canonicalJson(input.input ?? {})), subtotal, tax, total, currency, expiresAt, quoteKind: 'service' })
      return { id, serviceId: service.id, serviceVersion: service.version, amountSubtotalMinor: subtotal, taxMinor: tax, amountTotalMinor: total, currency, expiresAt, paymentChannels: host.config.stripe.channels, taxTreatment: taxTreatmentFor(host.config.stripe.tax, handler.pricing.taxBehavior) }
    },
  }
}

export function createOrders(host: ModuleHost) {
  return {
    create: async (input: { quoteId: string; idempotencyKey: string }): Promise<OrderCreateResult> => {
      const store = await host.use()
      const digest = sha256(canonicalJson({ quoteId: input.quoteId }))
      const existing = await store.getIdempotency('order', input.idempotencyKey)
      if (existing) {
        if (existing.digest !== digest) throw new PayvoraError('IDEMPOTENCY_CONFLICT')
        const replay = replayedOrder(existing.response)
        if (!replay) throw new PayvoraError('IDEMPOTENCY_CONFLICT')
        return replay
      }
      const quote = await store.getQuote(input.quoteId)
      if (!quote) throw new PayvoraError('QUOTE_NOT_FOUND')
      if (quote.consumedByOrderId) throw new PayvoraError('QUOTE_CONSUMED')
      if (Date.parse(quote.expiresAt) <= host.config.now().getTime()) throw new PayvoraError('QUOTE_EXPIRED')
      const id = createId('ord')
      const accessToken = createSecret('oat')
      const response = { orderId: id, paymentStatus: 'unpaid' as const, fulfillmentStatus: 'not_started' as const, totalMinor: quote.total, currency: quote.currency, accessTokenReturned: false }
      await store.transaction(async () => {
        const current = await store.getQuote(input.quoteId)
        if (!current) throw new PayvoraError('QUOTE_NOT_FOUND')
        if (current.consumedByOrderId) throw new PayvoraError('QUOTE_CONSUMED')
        if (Date.parse(current.expiresAt) <= host.config.now().getTime()) throw new PayvoraError('QUOTE_EXPIRED')
        response.totalMinor = current.total
        response.currency = current.currency
        const consumed = await store.consumeQuote(current.id, id)
        if (!consumed) throw new PayvoraError('QUOTE_CONSUMED')
        await store.insertOrder({ id, quoteId: current.id, accessTokenHash: sha256(accessToken), idempotencyKey: input.idempotencyKey, total: current.total, currency: current.currency })
        if (hasFeature(host, 'account-purchases')) {
          const targetId = current.oneTimePriceId ?? current.serviceId
        if (!targetId) throw new PayvoraError('INVALID_INPUT', { field: 'quoteId' }, 'Quote has no target')
        await store.insertPurchase({ kind: current.oneTimePriceId ? 'one_time_catalog' : 'guest_order', orderId: id, accountId: current.accountId, targetId, amountMinor: current.total, currency: current.currency, state: 'attempting', idempotencyKey: input.idempotencyKey })
        }
        await store.putIdempotency('order', input.idempotencyKey, digest, 201, response)
      })
      return { ...response, accessToken, accessTokenReturned: true }
    },
    get: async (input: { orderId: string; accessToken: string }) => host.authorizedOrder(input.orderId, input.accessToken),
    payCheckout: async (input: { orderId: string; accessToken: string; successUrl: string; cancelUrl: string; idempotencyKey: string }) => {
      if (!host.channelEnabled('checkout')) throw new PayvoraError('CHANNEL_UNAVAILABLE', { channel: 'checkout' })
      const order = await host.authorizedOrder(input.orderId, input.accessToken)
      if (order.paymentStatus === 'canceled') throw new PayvoraError('ORDER_NOT_CANCELABLE')
      if (order.paymentStatus === 'paid') return { alreadyPaid: true, orderId: order.id }
      const attempt = await host.reserveAttempt(order, 'checkout', input.idempotencyKey)
      if (attempt.checkoutSessionId) return { sessionId: attempt.checkoutSessionId, url: attempt.checkoutUrl, orderId: order.id }
      const prepared = await host.prepareOrderCheckout(order)
      const session = await taxedCheckout(host, {
        mode: 'payment',
        customerId: prepared.customerId,
        priceId: prepared.priceId,
        successUrl: input.successUrl,
        cancelUrl: input.cancelUrl,
        metadata: { kind: 'order', orderId: order.id, attemptId: attempt.id },
        amountMinor: order.totalMinor,
        idempotencyKey: input.idempotencyKey,
      })
      await (await host.use()).updateAttempt(attempt.id, { checkoutSessionId: session.id, checkoutUrl: session.url })
      return { sessionId: session.id, url: session.url, orderId: order.id }
    },
    paySpt: async (input: { orderId: string; accessToken: string; sharedPaymentToken: string; idempotencyKey: string }) => {
      if (!host.channelEnabled('spt')) throw new PayvoraError('CHANNEL_UNAVAILABLE', { channel: 'spt' })
      if (!input.sharedPaymentToken) throw new PayvoraError('INVALID_INPUT', { field: 'sharedPaymentToken' })
      const order = await host.authorizedOrder(input.orderId, input.accessToken)
      if (order.paymentStatus === 'canceled') throw new PayvoraError('ORDER_NOT_CANCELABLE')
      if (order.paymentStatus === 'paid') return host.publicOrder(order)
      return host.withLock(`order:${order.id}`, async () => {
        const current = await host.authorizedOrder(input.orderId, input.accessToken)
        if (current.paymentStatus === 'paid') return host.publicOrder(current)
        const attempt = await host.reserveAttempt(current, 'spt', input.idempotencyKey)
        const intent = await host.confirmMachineCharge(attempt, {
          token: input.sharedPaymentToken,
          amount: current.totalMinor,
          currency: current.currency,
          idempotencyKey: attempt.paymentIntentId ? attempt.idempotencyKey : input.idempotencyKey,
          metadata: { orderId: current.id },
        })
        await host.settleMachineCharge(current.id, attempt, intent, 'spt')
        return host.publicOrder(await host.authorizedOrder(current.id, input.accessToken))
      })
    },
    payMpp: async (input: { orderId: string; accessToken: string; paymentCredential?: string; challengeId?: string }) => {
      if (!host.channelEnabled('mpp')) throw new PayvoraError('CHANNEL_UNAVAILABLE', { channel: 'mpp' })
      const profileId = host.config.stripe.businessProfileId
      if (!profileId) throw new PayvoraError('CHANNEL_UNAVAILABLE', { channel: 'mpp', reason: 'profile' })
      const order = await host.authorizedOrder(input.orderId, input.accessToken)
      if (order.paymentStatus === 'canceled') throw new PayvoraError('ORDER_NOT_CANCELABLE')
      if (order.paymentStatus === 'paid') return host.paidMpp(order, input.challengeId)
      return host.withLock(`order:${order.id}`, async () => {
        const current = await host.authorizedOrder(input.orderId, input.accessToken)
        if (current.paymentStatus === 'paid') return host.paidMpp(current, input.challengeId)
        const reserved = await host.reserveAttempt(current, 'mpp', `mpp:${current.id}`)
        const store = await host.use()
        const challenge = await host.resolveMppChallenge(store, current, input).catch(async (error: unknown) => {
          if (isPayvoraError(error) && error.code === 'CHALLENGE_NOT_FOUND') await host.releaseUnusedAttempt(current.id, reserved)
          throw error
        })
        if (!input.paymentCredential) {
          return { status: 402 as const, challengeId: challenge.id, amountMinor: challenge.amount, currency: challenge.currency, expiresAt: challenge.expiresAt, profileId, method: 'stripe' as const, intent: 'charge' as const }
        }
        if (challenge.receipt) return { status: 200 as const, order: host.publicOrder(current), receipt: challenge.receipt }
        const attempt = await host.reserveAttempt(current, 'mpp', `mpp:${current.id}`)
        const intent = await host.confirmMachineCharge(attempt, {
          token: input.paymentCredential,
          amount: challenge.amount,
          currency: challenge.currency,
          idempotencyKey: `mpp:${challenge.id}`,
          metadata: { orderId: current.id, challengeId: challenge.id, profileId },
        }, current.id)
        await host.settleMachineCharge(current.id, attempt, intent, 'mpp')
        const receipt = { challengeId: challenge.id, paymentIntentId: intent.id, amountMinor: intent.amount, currency: intent.currency }
        await store.updateChallenge(challenge.id, { state: 'paid', receipt })
        return { status: 200 as const, order: host.publicOrder(await host.authorizedOrder(current.id, input.accessToken)), receipt }
      })
    },
    requestRefund: async (input: { orderId: string; accessToken: string; reason?: string; amountMinor?: number }) => {
      await host.authorizedOrder(input.orderId, input.accessToken)
      return host.refundOrder({ orderId: input.orderId, reason: input.reason, amountMinor: input.amountMinor })
    },
    cancel: async (input: { orderId: string; accessToken: string }) => {
      const order = await host.authorizedOrder(input.orderId, input.accessToken)
      if (['paid', 'partially_refunded', 'refunded', 'canceled'].includes(order.paymentStatus)) throw new PayvoraError('ORDER_NOT_CANCELABLE')
      const store = await host.use()
      const attempts = await store.listAttempts(order.id)
      if (attempts.some((attempt) => attempt.state === 'processing' || attempt.state === 'paid')) throw new PayvoraError('ORDER_NOT_CANCELABLE')
      for (const attempt of attempts) {
        if (attempt.state !== 'attempting') continue
        if (attempt.checkoutSessionId && host.stripe) {
          try {
            await host.stripe.expireCheckoutSession(attempt.checkoutSessionId)
          } catch {
            // The session may already be expired.
          }
        }
        await store.updateAttempt(attempt.id, { state: 'canceled' })
      }
      await store.updateOrder(order.id, { paymentStatus: 'canceled', orderStatus: 'closed' })
      if (hasFeature(host, 'account-purchases')) {
        const purchase = await store.findPurchaseByOrder(order.id)
        if (purchase && purchase.state !== 'paid') await store.updatePurchase(purchase.id, { state: 'canceled' })
      }
      return host.publicOrder(await store.getOrder(order.id))
    },
    receipt: async (input: { orderId: string; accessToken: string }) => {
      const order = await host.authorizedOrder(input.orderId, input.accessToken)
      const attempts = await (await host.use()).listAttempts(order.id)
      const paid = attempts.find((attempt) => attempt.state === 'paid') ?? attempts.find((attempt) => attempt.paymentIntentId) ?? attempts.at(-1)
      return {
        orderId: order.id,
        amountMinor: order.totalMinor,
        subtotalMinor: order.subtotalMinor ?? null,
        discountMinor: order.discountMinor ?? null,
        taxMinor: order.taxMinor ?? null,
        taxBehavior: order.taxBehavior ?? null,
        taxStatus: order.taxStatus ?? 'unknown',
        refundedMinor: order.refundedMinor,
        currency: order.currency,
        channel: paid?.channel ?? null,
        paymentIntentId: paid?.paymentIntentId ?? null,
        checkoutSessionId: paid?.checkoutSessionId ?? null,
        paymentStatus: order.paymentStatus,
        createdAt: order.createdAt,
        updatedAt: order.updatedAt,
      }
    },
  }
}

export function createFulfillment(host: ModuleHost) {
  return {
    runOnce: async () => {
      const store = await host.use()
      const job = await store.claimJob()
      if (!job) return { processed: false }
      const order = await store.getOrder(job.orderId)
      const quote = order?.quoteId ? await store.getQuote(order.quoteId) : null
      const handler = quote?.serviceId ? host.handlers.get(quote.serviceId) : undefined
      if (!order || !quote || !handler) {
        await store.updateJob(job.id, 'failed', 'HANDLER_NOT_REGISTERED', job.attemptToken)
        if (order) await host.noteOrderFulfillment(order.id, quote?.accountId ?? null, 'failed')
        return { processed: true, status: 'failed' }
      }
      if (order.paymentStatus !== 'paid') {
        await store.updateJob(job.id, 'queued', undefined, job.attemptToken)
        return { processed: false }
      }
      try {
        const result = await handler.fulfillment.handler(quote.input, { orderId: order.id })
        if (result !== undefined) {
          assertJson(result)
        }
        await host.noteOrderFulfillment(order.id, quote.accountId ?? null, 'fulfilled', { fulfillmentStatus: 'succeeded', orderStatus: 'fulfilled', result })
        await store.updateJob(job.id, 'succeeded', undefined, job.attemptToken)
        return { processed: true, status: 'succeeded', orderId: order.id }
      } catch (error) {
        if (isPayvoraError(error) && error.code === 'INVALID_OUTPUT') {
          throw error
        }
        await store.updateJob(job.id, 'failed', 'failed', job.attemptToken)
        await host.noteOrderFulfillment(order.id, quote.accountId ?? null, 'failed')
        return { processed: true, status: 'failed', orderId: order.id }
      }
    },
  }
}

function replayedOrder(value: unknown): OrderCreateResult | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  if (typeof row.orderId !== 'string' || typeof row.paymentStatus !== 'string' || typeof row.fulfillmentStatus !== 'string' || typeof row.totalMinor !== 'number' || typeof row.currency !== 'string' || typeof row.accessTokenReturned !== 'boolean') return null
  return {
    orderId: row.orderId,
    paymentStatus: row.paymentStatus,
    fulfillmentStatus: row.fulfillmentStatus,
    totalMinor: row.totalMinor,
    currency: row.currency,
    accessTokenReturned: row.accessTokenReturned,
    ...(typeof row.accessToken === 'string' ? { accessToken: row.accessToken } : {}),
  }
}
