import { isPayvoraError, PayvoraError } from '../../errors.js'
import { hasFeature, webhookOwner } from '../../features/runtime.js'
import type { StripeEvent } from '../../stripe/types.js'
import { parseStripeEvent, verifyStripeSignature } from '../../stripe/webhook.js'
import { invoiceAccountId, invoiceSubscriptionId } from '../payvora-billing.js'
import type { ModuleHost } from './host.js'

export function createWebhooks(host: ModuleHost) {
  return {
    handleRaw: async (rawBody: string, signature: string) => {
      if (host.config.webhookVerifier) {
        await host.config.webhookVerifier({ rawBody, signature, secret: host.config.stripe.webhookSecret, nowMs: host.config.now().getTime() })
      } else {
        if (!host.config.stripe.webhookSecret) throw new PayvoraError('WEBHOOK_SECRET_MISSING')
        verifyStripeSignature(host.config.stripe.webhookSecret, rawBody, signature, 300, host.config.now().getTime())
      }
      return host.webhooks.handleEvent(parseStripeEvent(rawBody))
    },
    handleEvent: async (event: StripeEvent) => {
      const store = await host.use()
      const fresh = await store.beginWebhook(event.id, event.type, event)
      if (!fresh) return { duplicate: true }
      try {
        await store.audit({ accountId: invoiceAccountId(event.data.object), action: 'webhook_received', payload: { eventId: event.id, type: event.type } })
        const owner = webhookOwner(event.type)
        if (!owner) {
          await store.ignoreWebhook(event.id, 'no enabled feature handles this event')
          return { duplicate: false, ignored: true }
        }
        if (owner !== 'core' && !hasFeature(host, owner)) {
          await store.ignoreWebhook(event.id, `feature ${owner} is not enabled`)
          return { duplicate: false, ignored: true }
        }
        if (event.type === 'checkout.session.completed') await host.onCheckoutCompleted(event.data.object)
        if (event.type === 'invoice.paid') await host.onInvoicePaid(event.data.object)
        if (event.type === 'invoice.marked_uncollectible') {
          const subscriptionId = invoiceSubscriptionId(event.data.object)
          const subscription = subscriptionId && host.stripe ? await host.stripe.retrieveSubscription(subscriptionId) : null
          const accountId = invoiceAccountId(event.data.object) ?? subscription?.metadata?.accountId ?? null
          await host.withEvents(() => store.transaction(async () => {
            await host.recordEvent({
              type: 'invoice.uncollectible',
              accountId,
              correlationId: event.id,
              data: { invoiceId: event.data.object?.id ?? null, subscriptionId },
            })
          }))
          if (subscription) await host.onSubscriptionDeleted(subscription, event.id)
        }
        if (event.type === 'subscription_schedule.completed' || event.type === 'subscription_schedule.released' || event.type === 'subscription_schedule.canceled') {
          const scheduleId = event.data.object?.id
          if (typeof scheduleId === 'string') {
            const scheduled = await store.findAccountByScheduleId(scheduleId)
            if (scheduled) await store.updateAccount(scheduled.accountId, { pendingDowngradePlanId: null, pendingDowngradeInterval: null, stripeScheduleId: null })
          }
        }
        if (event.type === 'customer.subscription.trial_will_end') await host.trials.noteTrialEnding(event.data.object)
        if (event.type === 'setup_intent.setup_failed') await host.trials.noteSetupFailed(event.data.object)
        if (event.type === 'setup_intent.succeeded') {
          const customerId = event.data.object?.customer
          if (typeof customerId === 'string' && host.stripe) {
            const pastDue = await host.stripe.listPastDueSubscriptions(customerId)
            for (const subscription of pastDue) {
              try {
                const paid = await host.stripe.payLatestOpenInvoice({ customerId, subscriptionId: subscription.id })
                if (!paid.paid) continue
                const current = await host.stripe.retrieveSubscription(subscription.id)
                await host.onSubscriptionUpdated(current)
              } catch (error) {
                if (!isCardDecline(error)) throw error
              }
            }
          }
        }
        if (event.type === 'invoice.payment_failed') {
          const accountId = invoiceAccountId(event.data.object)
          const invoiceId = event.data.object?.id ?? null
          await host.withEvents(() => store.transaction(async () => {
            await store.audit({ accountId, action: 'invoice_payment_failed', payload: { invoiceId } })
            await host.recordEvent({
              type: 'invoice.payment_failed',
              accountId,
              correlationId: event.id,
              data: { invoiceId },
            })
          }))
        }
        if (event.type === 'customer.subscription.updated') await host.onSubscriptionUpdated(event.data.object)
        if (event.type === 'customer.subscription.deleted') await host.onSubscriptionDeleted(event.data.object, event.id)
        if (event.type.startsWith('payment_intent.')) await host.onPaymentIntent(event)
        if (event.type.startsWith('charge.dispute.')) await host.onDispute(event)
        if (event.type === 'charge.refunded') await host.onChargeRefunded(event)
        await store.finishWebhook(event.id)
        return { duplicate: false }
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Webhook handler failed'
        await store.failWebhook(event.id, message)
        throw error
      }
    },
  }
}

function isCardDecline(error: unknown): boolean {
  if (!isPayvoraError(error)) return false
  if (error.code === 'CARD_DECLINED') return true
  return error.code === 'STRIPE_ERROR' && (typeof error.details.declineCode === 'string' || /declin|insufficient funds/i.test(error.message))
}
