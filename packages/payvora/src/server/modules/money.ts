import { hasFeature } from '../../features/runtime.js'
import { disputeBlocksRefund } from './helpers.js'
import { applyClawback } from './credits.js'
import { refundTaxAmount, taxEventData, type TaxRecord } from './tax-record.js'
import type { ModuleHost } from './host.js'
import type { PayvoraStore } from '../../storage/store.js'

export type ClawbackMode = 'none' | 'unspent_bonus_only' | 'unspent_full'

export function clawbackMode(value: unknown, fallback: ClawbackMode): ClawbackMode {
  if (value === 'none' || value === 'unspent_bonus_only' || value === 'unspent_full') return value
  return fallback
}

export function grantSourceIds(log: { metadata?: Record<string, unknown> | null; providerObjectId?: string | null; orderId?: string | null } | null, orderId?: string | null): string[] {
  const ids: string[] = []
  const grantKey = log?.metadata?.grantKey
  if (typeof grantKey === 'string' && grantKey) ids.push(grantKey)
  if (log?.providerObjectId) ids.push(`invoice:${log.providerObjectId}`)
  const order = orderId ?? log?.orderId
  if (order) ids.push(`catalog-grant:${order}`)
  return ids
}

export async function applyChargeRefund(host: ModuleHost, charge: Record<string, any>): Promise<void> {
  const store = await host.use()
  const paymentIntentId = typeof charge.payment_intent === 'string' ? charge.payment_intent : ''
  const invoiceId = typeof charge.invoice === 'string' ? charge.invoice : ''
  const amountRefunded = Number(charge.amount_refunded ?? 0)
  const full = charge.refunded === true || (Number(charge.amount ?? 0) > 0 && amountRefunded >= Number(charge.amount))
  const log = (paymentIntentId ? await store.findPaymentByProvider(paymentIntentId) : null) ?? (invoiceId ? await store.findPaymentByProvider(invoiceId) : null)
  const purchase = paymentIntentId && hasFeature(host, 'account-purchases') ? await store.findPurchaseByPaymentIntent(paymentIntentId) : null
  const attempt = paymentIntentId && hasFeature(host, 'guest-orders') ? await store.findAttemptByPaymentIntent(paymentIntentId) : null
  const order = attempt ? await store.getOrder(attempt.orderId) : null
  if (!log && !purchase && !order) {
    await store.audit({ accountId: null, action: 'uncorrelated_refund', payload: { paymentIntentId, invoiceId, amountRefunded } })
    return
  }
  const mode = clawbackMode(host.config.creditClawback, 'none')
  await host.withEvents(() => store.transaction(async () => {
    if (log) await store.setPaymentRefunded(log.id, Math.max(log.refundedAmountCents, amountRefunded))
    if (order) {
      const refundedMinor = Math.max(order.refundedMinor, amountRefunded)
      const paymentStatus = full || refundedMinor >= order.totalMinor ? 'refunded' : 'partially_refunded'
      await store.updateOrder(order.id, { paymentStatus, refundedMinor, orderStatus: paymentStatus === 'refunded' ? 'closed' : order.orderStatus })
    }
    if (purchase) {
      const refundedMinor = Math.max(purchase.refundedMinor, amountRefunded)
      const state = full || refundedMinor >= purchase.amountMinor ? 'refunded' : 'partially_refunded'
      await store.updatePurchase(purchase.id, { state, refundedMinor })
    }
    const accountId = log?.accountId ?? purchase?.accountId ?? null
    if (full) {
      await applyClawback(store, host, {
        accountId,
        sourceIds: grantSourceIds(log, order?.id),
        mode,
        idempotencyKey: `clawback:${log?.id ?? purchase?.id ?? order?.id}`,
      })
    }
    const recorded = refundTaxAmount(log?.taxMinor ?? order?.taxMinor ?? purchase?.taxMinor ?? null, log?.totalMinor ?? order?.totalMinor ?? purchase?.totalMinor ?? purchase?.amountMinor ?? null, amountRefunded, typeof charge.tax === 'number' ? charge.tax : null)
    const refundTax: TaxRecord = { subtotalMinor: null, discountMinor: null, taxMinor: recorded.taxMinor, totalMinor: amountRefunded, taxBehavior: log?.taxBehavior ?? order?.taxBehavior ?? purchase?.taxBehavior ?? null, taxStatus: log?.taxStatus ?? order?.taxStatus ?? purchase?.taxStatus ?? 'unknown', taxEstimated: recorded.taxEstimated }
    await host.recordEvent({
      type: 'payment.refunded',
      accountId,
      correlationId: String(charge.id ?? invoiceId ?? paymentIntentId),
      data: { orderId: order?.id ?? null, purchaseId: purchase?.id ?? null, amountMinor: amountRefunded, currency: String(charge.currency ?? log?.currency ?? purchase?.currency ?? 'usd'), refundId: String(charge.id ?? ''), ...taxEventData(refundTax), taxEstimated: refundTax.taxEstimated },
    })
  }))
}

export async function applyDispute(host: ModuleHost, event: { id: string; type: string; data: { object: Record<string, any> } }): Promise<void> {
  const object = event.data.object
  const paymentIntentId = typeof object.payment_intent === 'string' ? object.payment_intent : ''
  const invoiceId = typeof object.invoice === 'string' ? object.invoice : typeof object.charge === 'object' && typeof object.charge?.invoice === 'string' ? object.charge.invoice : ''
  const status = typeof object.status === 'string' ? object.status : 'unknown'
  const amount = Number(object.amount ?? 0)
  const store = await host.use()
  const attempt = paymentIntentId && hasFeature(host, 'guest-orders') ? await store.findAttemptByPaymentIntent(paymentIntentId) : null
  const purchase = paymentIntentId && hasFeature(host, 'account-purchases') ? await store.findPurchaseByPaymentIntent(paymentIntentId) : null
  const log = (paymentIntentId ? await store.findPaymentByProvider(paymentIntentId) : null) ?? (invoiceId ? await store.findPaymentByProvider(invoiceId) : null)
  if (!attempt && !purchase && !log) {
    await store.audit({ accountId: null, action: 'uncorrelated_dispute', payload: { eventId: event.id, paymentIntentId, invoiceId, status, type: event.type } })
    return
  }
  const order = attempt ? await store.getOrder(attempt.orderId) : null
  const quote = order?.quoteId ? await store.getQuote(order.quoteId) : null
  const accountId = quote?.accountId ?? purchase?.accountId ?? log?.accountId ?? null
  const domain = event.type.endsWith('.created') ? 'dispute.created' : event.type.endsWith('.closed') ? 'dispute.closed' : 'dispute.updated'
  await host.withEvents(() => store.transaction(async () => {
    if (order) await store.updateOrder(order.id, { disputeStatus: status })
    if (purchase) await store.updatePurchase(purchase.id, { disputeStatus: status })
    if (log) await store.setPaymentDispute(log.id, { status, disputedAmountCents: amount })
    await store.audit({ accountId, action: 'dispute_updated', payload: { eventId: event.id, orderId: order?.id ?? null, purchaseId: purchase?.id ?? null, paymentLogId: log?.id ?? null, status, type: event.type } })
    await host.recordEvent({
      type: domain,
      accountId,
      correlationId: event.id,
      data: { orderId: order?.id ?? null, purchaseId: purchase?.id ?? null, paymentLogId: log?.id ?? null, status, amountMinor: amount, disputeType: event.type },
    })
    if (domain === 'dispute.closed' && status === 'lost') {
      const remembered = await rememberedSourceIds(store, order?.id, log?.providerObjectId ?? (paymentIntentId || invoiceId))
      await applyClawback(store, host, {
        accountId,
        sourceIds: [...new Set([...grantSourceIds(log, order?.id), ...remembered])],
        mode: clawbackMode(host.config.creditClawback, 'none'),
        idempotencyKey: `clawback:dispute:${event.id}`,
      })
    }
  }))
}

export function refundBlocked(status: string | null | undefined): boolean {
  return disputeBlocksRefund(status)
}

export async function rememberedSourceIds(store: PayvoraStore, orderId?: string | null, providerObjectId?: string | null): Promise<string[]> {
  const ids = grantSourceIds(providerObjectId ? await store.findPaymentByProvider(providerObjectId) : null, orderId)
  if (orderId) {
    for (const log of await store.listPaymentsForOrder(orderId)) ids.push(...grantSourceIds(log, orderId))
  }
  return [...new Set(ids)]
}
