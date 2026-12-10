import { signStripeHeader } from '../dist/stripe/webhook.js'
import { STRIPE_API_VERSION } from '../dist/stripe/version.js'
import type { Payvora } from '../dist/server/index.js'
import type { FakeStripe } from '../dist/stripe/fake.js'
import { cards } from './cards.js'
import { stripeCall } from './safety.js'
import type { PostedWebhook, ScenarioActions } from './types.js'

export function createActions(input: {
  payvora: Payvora
  fake?: FakeStripe
  fetchImpl: typeof fetch
  secretKey: string
  baseUrl: string
  webhookSecret: string
  now(): Date
  takeVersionError(): string | null
  versions(): string[]
  deliverPendingEvents(): Promise<void>
  advanceClock(to: Date): Promise<void>
  runId: string
}): ScenarioActions {
  const postWebhook = async (event: Record<string, unknown>): Promise<PostedWebhook> => {
    const payload = JSON.stringify(event)
    const signature = signStripeHeader(input.webhookSecret, payload, Math.floor(input.now().getTime() / 1000))
    const response = await fetch(`${input.baseUrl}/internal/webhooks/stripe`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': signature },
      body: payload,
    })
    const text = await response.text()
    let json: Record<string, unknown> | null = null
    try {
      json = text ? JSON.parse(text) as Record<string, unknown> : null
    } catch {
      json = null
    }
    return { status: response.status, text, json }
  }

  return {
    postWebhook,
    versions: () => [...input.versions()],
    takeVersionError: () => input.takeVersionError(),
    async completeCheckout(sessionId, options) {
      if (input.fake) {
        const event = input.fake.completeCheckout(sessionId)
        const posted = await postWebhook({ ...event, api_version: STRIPE_API_VERSION })
        if (posted.status >= 400) {
          throw new Error(posted.text || `Checkout webhook failed (${posted.status})`)
        }
        if (options?.card === 'dispute') {
          const paymentIntent = event.data.object.payment_intent
          if (typeof paymentIntent !== 'string' || !paymentIntent) {
            throw new Error('The dispute card needs a card payment')
          }
          const opened = await postWebhook(disputeEvent(`${sessionId}:created`, 'charge.dispute.created', paymentIntent, 'needs_response', Number(event.data.object.amount_total ?? 0)))
          if (opened.status >= 400) {
            throw new Error(opened.text || `Dispute webhook failed (${opened.status})`)
          }
        }
        return
      }
      const session = await stripeJson(input, 'GET', `/v1/checkout/sessions/${sessionId}`)
      const customer = stringField(session.customer)
      const metadata = session.metadata && typeof session.metadata === 'object' ? session.metadata as Record<string, string> : {}
      if (session.mode === 'payment') {
        const paymentMethod = options?.card === 'dispute' ? await disputePaymentMethod(input) : 'pm_card_visa'
        const intent = await stripeJson(input, 'POST', '/v1/payment_intents', {
          amount: session.amount_total,
          currency: session.currency,
          customer,
          payment_method: paymentMethod,
          confirm: true,
          off_session: true,
        }, `${input.runId}:pay:${sessionId}`)
        const posted = await postWebhook({
          id: `evt_${sessionId}_completed`,
          object: 'event',
          api_version: STRIPE_API_VERSION,
          type: 'checkout.session.completed',
          data: { object: checkoutObject(session, { payment_intent: intent.id, subscription: null }) },
        })
        if (posted.status >= 400) {
          throw new Error(posted.text || `Checkout webhook failed (${posted.status})`)
        }
        if (options?.card === 'dispute') {
          await input.deliverPendingEvents()
        }
        return
      }
      const lines = await stripeJson(input, 'GET', `/v1/checkout/sessions/${sessionId}/line_items?limit=10`)
      const price = priceId(lines)
      const method = await stripeJson(input, 'POST', '/v1/payment_methods', {
        type: 'card',
        card: { token: 'tok_visa' },
      }, `${input.runId}:pm:${sessionId}`)
      await stripeJson(input, 'POST', `/v1/payment_methods/${method.id}/attach`, { customer }, `${input.runId}:attach:${sessionId}`)
      const subscription = await stripeJson(input, 'POST', '/v1/subscriptions', {
        customer,
        items: [{ price }],
        default_payment_method: method.id,
        metadata,
      }, `${input.runId}:sub:${sessionId}`)
      const posted = await postWebhook({
        id: `evt_${sessionId}_completed`,
        object: 'event',
        api_version: STRIPE_API_VERSION,
        type: 'checkout.session.completed',
        data: { object: checkoutObject(session, { payment_intent: null, subscription: subscription.id }) },
      })
      if (posted.status >= 400) {
        throw new Error(posted.text || `Checkout webhook failed (${posted.status})`)
      }
    },
    async renew(subscriptionId) {
      if (input.fake) {
        const event = input.fake.emitRenewal(subscriptionId)
        const posted = await postWebhook({ ...event, api_version: STRIPE_API_VERSION })
        if (posted.status >= 400) {
          throw new Error(posted.text || `Renewal webhook failed (${posted.status})`)
        }
        return
      }
      const next = new Date(input.now().getTime() + 32 * 24 * 60 * 60 * 1000)
      await input.advanceClock(next)
    },
    async creditNoteCount(invoiceId) {
      if (input.fake) {
        return input.fake.creditNotes.filter((note) => note.invoiceId === invoiceId).length
      }
      const listed = await stripeJson(input, 'GET', `/v1/credit_notes?invoice=${invoiceId}&limit=100`)
      return Array.isArray(listed.data) ? listed.data.length : 0
    },
    async productTaxCode(productId) {
      if (input.fake) {
        return input.fake.products.get(productId)?.taxCode ?? null
      }
      const product = await stripeJson(input, 'GET', `/v1/products/${productId}`)
      if (typeof product.tax_code === 'string') {
        return product.tax_code
      }
      if (product.tax_code && typeof product.tax_code === 'object' && typeof product.tax_code.id === 'string') {
        return product.tax_code.id
      }
      return null
    },
    async closeDispute(paymentIntentId, status, evidence, amount) {
      if (input.fake) {
        const updated = await postWebhook(disputeEvent(`${paymentIntentId}:updated`, 'charge.dispute.updated', paymentIntentId, 'under_review', amount))
        const closed = await postWebhook(disputeEvent(`${paymentIntentId}:${status}`, 'charge.dispute.closed', paymentIntentId, status, amount))
        if (updated.status >= 400 || closed.status >= 400) {
          throw new Error(closed.text || updated.text || 'Dispute webhook failed')
        }
        return
      }
      let disputeId = ''
      for (let attempt = 0; attempt < 10 && !disputeId; attempt += 1) {
        await input.deliverPendingEvents()
        const listed = await stripeJson(input, 'GET', `/v1/disputes?payment_intent=${paymentIntentId}&limit=10`)
        const row = Array.isArray(listed.data) ? listed.data[0] : undefined
        if (row && typeof row.id === 'string') {
          disputeId = row.id
          break
        }
        await new Promise((resolve) => setTimeout(resolve, 1000))
      }
      if (!disputeId) {
        throw new Error('Stripe did not open a dispute for the dispute card')
      }
      await stripeJson(input, 'POST', `/v1/disputes/${disputeId}`, {
        evidence: { uncategorized_text: evidence },
      }, `${input.runId}:evidence:${disputeId}:${status}`)
      for (let attempt = 0; attempt < 10; attempt += 1) {
        await input.deliverPendingEvents()
        const dispute = await stripeJson(input, 'GET', `/v1/disputes/${disputeId}`)
        if (dispute.status === status) {
          await input.deliverPendingEvents()
          return
        }
        await new Promise((resolve) => setTimeout(resolve, 1000))
      }
      throw new Error(`Dispute evidence did not reach ${status}`)
    },
    async priceActive(priceId) {
      if (input.fake) {
        const price = input.fake.prices.get(priceId)
        if (!price) {
          throw new Error('Stripe price was not recorded')
        }
        return price.active
      }
      const price = await stripeJson(input, 'GET', `/v1/prices/${priceId}`)
      return price.active === true
    },
    async attachIntent(orderId, status) {
      const attempts = await input.payvora.store.listAttempts(orderId)
      const attempt = attempts.find((item) => item.state === 'attempting' || item.state === 'processing')
      if (!attempt) {
        throw new Error('No open payment attempt')
      }
      const paymentIntentId = await createIntent(input, status, attempt.amount, attempt.currency, orderId)
      await input.payvora.store.updateAttempt(attempt.id, { state: 'processing', paymentIntentId })
      return paymentIntentId
    },
  }
}

function disputeEvent(id: string, type: string, paymentIntent: string, status: string, amount: number): Record<string, unknown> {
  return {
    id: `evt_${id}`,
    object: 'event',
    api_version: STRIPE_API_VERSION,
    type,
    data: { object: { id: `dp_${paymentIntent}`, object: 'dispute', payment_intent: paymentIntent, status, amount, currency: 'usd' } },
  }
}

function checkoutObject(session: Record<string, any>, ids: { payment_intent: string | null; subscription: string | null }): Record<string, unknown> {
  return {
    id: session.id,
    object: 'checkout.session',
    mode: session.mode,
    customer: stringField(session.customer),
    subscription: ids.subscription,
    payment_intent: ids.payment_intent,
    metadata: session.metadata ?? {},
    amount_subtotal: session.amount_subtotal,
    amount_total: session.amount_total,
    total_details: session.total_details ?? { amount_discount: 0, amount_tax: 0 },
    currency: session.currency,
    status: 'complete',
  }
}

async function disputePaymentMethod(input: { fetchImpl: typeof fetch; secretKey: string; runId: string }): Promise<string> {
  const number = cards.dispute.number
  if (!number) {
    throw new Error('The dispute card has no number')
  }
  const method = await stripeJson(input, 'POST', '/v1/payment_methods', {
    type: 'card',
    card: { number, exp_month: 12, exp_year: 2034, cvc: '123' },
  }, `${input.runId}:dispute-card`)
  return String(method.id)
}

async function createIntent(input: { fake?: FakeStripe; fetchImpl: typeof fetch; secretKey: string; runId: string }, status: 'processing' | 'succeeded' | 'failed', amount: number, currency: string, orderId: string): Promise<string> {
  if (input.fake) {
    const id = `pi_${input.runId}_${orderId}_${status}`.replace(/[^A-Za-z0-9_]/g, '').slice(0, 80)
    input.fake.paymentIntents.set(id, { id, status, amount, currency, metadata: {}, idempotencyKey: id })
    return id
  }
  if (status === 'failed') {
    const intent = await stripeJson(input, 'POST', '/v1/payment_intents', {
      amount,
      currency,
      payment_method_types: ['card'],
    }, `${input.runId}:failed:${orderId}`)
    return String(intent.id)
  }
  if (status === 'succeeded') {
    const intent = await stripeJson(input, 'POST', '/v1/payment_intents', {
      amount,
      currency,
      payment_method: 'pm_card_visa',
      confirm: true,
      off_session: true,
    }, `${input.runId}:intent:${orderId}`)
    return String(intent.id)
  }
  const intent = await stripeJson(input, 'POST', '/v1/payment_intents', {
    amount,
    currency,
    payment_method_types: ['us_bank_account'],
    payment_method_data: {
      type: 'us_bank_account',
      us_bank_account: { account_number: '000123456789', routing_number: '110000000', account_holder_type: 'individual' },
      billing_details: { name: 'Buyer Example' },
    },
    confirm: true,
    mandate_data: { customer_acceptance: { type: 'offline' } },
  }, `${input.runId}:processing:${orderId}`)
  return String(intent.id)
}

function priceId(lines: Record<string, any>): string {
  const row = Array.isArray(lines.data) ? lines.data[0] : undefined
  const price = row?.price
  if (typeof price === 'string') {
    return price
  }
  if (price && typeof price.id === 'string') {
    return price.id
  }
  throw new Error('Checkout session has no price')
}

function stringField(value: unknown): string | null {
  if (typeof value === 'string') {
    return value
  }
  if (value && typeof value === 'object' && typeof (value as { id?: unknown }).id === 'string') {
    return (value as { id: string }).id
  }
  return null
}

async function stripeJson(input: { fetchImpl: typeof fetch; secretKey: string }, method: string, path: string, body?: Record<string, unknown>, idempotencyKey?: string): Promise<Record<string, any>> {
  const result = await stripeCall(input.fetchImpl, input.secretKey, STRIPE_API_VERSION, method, path, body, idempotencyKey)
  if (!result.ok) {
    const message = typeof result.json?.error?.message === 'string' ? result.json.error.message : `Stripe request failed (${result.status})`
    throw new Error(message)
  }
  return result.json ?? {}
}
