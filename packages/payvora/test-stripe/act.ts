import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { signStripeHeader } from '../dist/stripe/webhook.js'
import { STRIPE_API_VERSION } from '../dist/stripe/version.js'
import type { Payvora } from '../dist/server/index.js'
import type { FakeStripe } from '../dist/stripe/fake.js'
import { suiteAddress, suiteTaxRateBps } from './address.js'
import { cards } from './cards.js'
import { redact, sleep, stripeCall } from './safety.js'
import type { CheckoutFieldSnapshot, PortalFieldSnapshot, PostedWebhook, ScenarioActions, TaxAmounts } from './types.js'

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
  checkoutBodies(): string[]
  deliverPendingEvents(): Promise<void>
  advanceClock(to: Date): Promise<void>
  moveClock(to: Date): Promise<void>
  runId: string
}): ScenarioActions {
  const declinedRenewals = new Set<string>()
  const taxedSessions = new Map<string, TaxAmounts>()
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
        const priced = await taxCheckoutSession(input, session, customer, taxedSessions, sessionId)
        const paymentMethod = options?.card === 'dispute' ? await disputePaymentMethod() : await paymentMethodFromToken(input, cardToken(cards.success), customer ?? undefined, sessionId)
        const intent = await stripeJson(input, 'POST', '/v1/payment_intents', {
          amount: priced.amount_total,
          currency: priced.currency,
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
          data: { object: checkoutObject(priced, { payment_intent: intent.id, subscription: null }) },
        })
        if (posted.status >= 400) {
          throw new Error(posted.text || `Checkout webhook failed (${posted.status})`)
        }
        if (options?.card === 'dispute') {
          const deadline = Date.now() + 30_000
          for (;;) {
            await input.deliverPendingEvents()
            const listed = await stripeJson(input, 'GET', `/v1/disputes?payment_intent=${intent.id}&limit=1`)
            const row = Array.isArray(listed.data) ? listed.data[0] : undefined
            if (row && typeof row.id === 'string') {
              await input.deliverPendingEvents()
              break
            }
            if (Date.now() >= deadline) {
              break
            }
            await sleep(1000)
          }
        }
        return
      }
      const lines = await stripeJson(input, 'GET', `/v1/checkout/sessions/${sessionId}/line_items?limit=10`)
      const items = await subscriptionItems(input, lines)
      const method = await stripeJson(input, 'POST', '/v1/payment_methods', {
        type: 'card',
        card: { token: 'tok_visa' },
      }, `${input.runId}:pm:${sessionId}`)
      await stripeJson(input, 'POST', `/v1/payment_methods/${method.id}/attach`, { customer }, `${input.runId}:attach:${sessionId}`)
      await stripeJson(input, 'POST', `/v1/customers/${customer}`, {
        invoice_settings: { default_payment_method: method.id },
      }, `${input.runId}:customer-pm:${sessionId}`)
      const trialDays = trialDaysFor(input.checkoutBodies(), metadata)
      const automaticTax = session.automatic_tax?.enabled === true
      const discounts = checkoutDiscounts(session)
      const subscription = await stripeJson(input, 'POST', '/v1/subscriptions', {
        customer,
        items,
        default_payment_method: method.id,
        metadata,
        ...(discounts.length > 0 ? { discounts } : {}),
        ...(trialDays ? { trial_period_days: trialDays } : {}),
        ...(automaticTax ? { automatic_tax: { enabled: true } } : {}),
      }, `${input.runId}:sub:${sessionId}`)
      const priced = automaticTax ? await taxSubscriptionSession(input, session, subscription, taxedSessions, sessionId) : session
      const posted = await postWebhook({
        id: `evt_${sessionId}_completed`,
        object: 'event',
        api_version: STRIPE_API_VERSION,
        type: 'checkout.session.completed',
        data: { object: checkoutObject(priced, { payment_intent: null, subscription: subscription.id }) },
      })
      if (posted.status >= 400) {
        throw new Error(posted.text || `Checkout webhook failed (${posted.status})`)
      }
    },
    async renew(subscriptionId) {
      const declined = declinedRenewals.delete(subscriptionId)
      if (!input.fake) {
        await advanceStripeRenewal(input, subscriptionId)
        if (declined) {
          await finalizeRenewal(input, subscriptionId)
        } else {
          await payDraftRenewal(input, subscriptionId)
        }
        await input.deliverPendingEvents()
        return
      }
      const next = new Date(input.now().getTime() + 32 * 24 * 60 * 60 * 1000)
      await input.advanceClock(next)
      if (declined) {
        await failRenewal(input.fake, postWebhook, subscriptionId)
        return
      }
      const event = input.fake.emitRenewal(subscriptionId)
      const posted = await postWebhook({ ...event, api_version: STRIPE_API_VERSION })
      if (posted.status >= 400) {
        throw new Error(posted.text || `Renewal webhook failed (${posted.status})`)
      }
    },
    async emitRenewal(subscriptionId) {
      if (input.fake) {
        const event = input.fake.emitRenewal(subscriptionId)
        const posted = await postWebhook({ ...event, api_version: STRIPE_API_VERSION })
        if (posted.status >= 400) {
          throw new Error(posted.text || `Renewal webhook failed (${posted.status})`)
        }
        return
      }
      await payDraftRenewal(input, subscriptionId)
      await input.deliverPendingEvents()
    },
    async armOffSessionDecline(customerId, on) {
      if (input.fake) {
        input.fake.offSessionResult = on ? 'failed' : 'paid'
        return
      }
      if (!on) {
        return
      }
      const paymentMethod = await paymentMethodFromToken(input, cardToken(cards.attachThenDecline), customerId)
      await stripeJson(input, 'POST', `/v1/customers/${customerId}`, {
        invoice_settings: { default_payment_method: paymentMethod },
      }, `${input.runId}:decline:${customerId}`)
    },
    async offSessionVoided(customerId) {
      if (input.fake) {
        return input.fake.voidedInvoiceIds.length > 0
      }
      const listed = await stripeJson(input, 'GET', `/v1/invoices?customer=${customerId}&status=void&limit=10`)
      return Array.isArray(listed.data) && listed.data.length > 0
    },
    async meterEvents(customerId) {
      if (!input.fake) {
        return []
      }
      return input.fake.meterEvents
        .filter((event) => event.customerId === customerId)
        .map((event) => ({ value: event.value, identifier: event.identifier }))
    },
    async meterSummary(meterId, customerId, eventName, at) {
      if (!meterId) {
        throw new Error('Meter id is required')
      }
      if (input.fake) {
        return input.fake.meterEvents
          .filter((event) => event.customerId === customerId && event.eventName === eventName)
          .reduce((sum, event) => sum + event.value, 0)
      }
      const eventSecond = Math.floor(at.getTime() / 1000)
      const start = eventSecond - (eventSecond % 3600)
      const end = start + 3600
      await sleep(5000)
      await input.moveClock(new Date((end + 60) * 1000))
      const deadline = Date.now() + 60_000
      let total = 0
      while (Date.now() < deadline) {
        const listed = await stripeJson(input, 'GET', `/v1/billing/meters/${meterId}/event_summaries?customer=${customerId}&start_time=${start}&end_time=${end}`)
        const rows = Array.isArray(listed.data) ? listed.data : []
        total = rows.reduce((sum, row) => sum + Number(row.aggregated_value ?? 0), 0)
        if (total !== 0) {
          return total
        }
        await sleep(1000)
      }
      return total
    },
    async meteredPrice(priceId) {
      if (input.fake) {
        const price = input.fake.prices.get(priceId)
        if (!price) {
          throw new Error('Price was not recorded')
        }
        return { metered: price.metered === true, meterId: price.meterId ?? null }
      }
      const price = await stripeJson(input, 'GET', `/v1/prices/${priceId}`)
      const meter = price.recurring?.meter
      return { metered: price.recurring?.usage_type === 'metered', meterId: typeof meter === 'string' ? meter : meter?.id ?? null }
    },
    async billingThreshold(subscriptionId) {
      if (input.fake) {
        return input.fake.subscriptions.get(subscriptionId)?.billingThresholdMinor ?? null
      }
      const subscription = await stripeJson(input, 'GET', `/v1/subscriptions/${subscriptionId}`)
      const amount = subscription.billing_thresholds?.amount_gte
      return amount == null ? null : Number(amount)
    },
    async contractInvoice(invoiceId, subscriptionId) {
      if (input.fake) {
        const row = input.fake.contractInvoices.get(invoiceId)
        if (!row) {
          throw new Error('Contract invoice was not recorded')
        }
        return { customFields: row.customFields, daysUntilDue: row.daysUntilDue, emailed: row.sent }
      }
      const invoice = await stripeJson(input, 'GET', `/v1/invoices/${invoiceId}`)
      const subscription = await stripeJson(input, 'GET', `/v1/subscriptions/${subscriptionId}`)
      const fields = Array.isArray(invoice.custom_fields) ? invoice.custom_fields : []
      return {
        customFields: fields.map((field: { name?: string; value?: string }) => ({ name: String(field.name ?? ''), value: String(field.value ?? '') })),
        daysUntilDue: subscription.days_until_due == null ? null : Number(subscription.days_until_due),
        emailed: typeof invoice.hosted_invoice_url === 'string' && invoice.hosted_invoice_url.length > 0,
      }
    },
    async couponView(couponId, promotionCodeId) {
      if (input.fake) {
        const coupon = input.fake.coupons.get(couponId)
        const promo = input.fake.promotionCodes.get(promotionCodeId)
        return {
          percentOff: coupon?.percentOff ?? null,
          duration: coupon?.duration ?? null,
          durationInMonths: coupon?.durationInMonths ?? null,
          code: promo?.code ?? null,
          active: promo?.active ?? false,
        }
      }
      const coupon = await stripeJson(input, 'GET', `/v1/coupons/${couponId}`)
      const promo = await stripeJson(input, 'GET', `/v1/promotion_codes/${promotionCodeId}`)
      return {
        percentOff: typeof coupon.percent_off === 'number' ? coupon.percent_off : null,
        duration: typeof coupon.duration === 'string' ? coupon.duration : null,
        durationInMonths: typeof coupon.duration_in_months === 'number' ? coupon.duration_in_months : null,
        code: typeof promo.code === 'string' ? promo.code : null,
        active: promo.active === true,
      }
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
    async checkoutFields(sessionId) {
      if (input.fake) {
        const session = input.fake.sessions.get(sessionId)
        if (!session) {
          throw new Error('Checkout session was not recorded')
        }
        return {
          metadata: { ...session.metadata },
          allowPromotionCodes: session.allowPromotionCodes === true,
          trialPeriodDays: session.trialPeriodDays ?? null,
          additionalPriceId: session.additionalPriceId ?? null,
          billingThresholdMinor: session.billingThresholdMinor ?? null,
          amountSubtotal: session.amountSubtotal,
          currency: session.currency,
        }
      }
      const parsed = checkoutFieldsFromBody(input.checkoutBodies().at(-1) ?? '')
      const session = await stripeJson(input, 'GET', `/v1/checkout/sessions/${sessionId}`)
      return {
        ...parsed,
        amountSubtotal: typeof session.amount_subtotal === 'number' ? session.amount_subtotal : null,
        currency: typeof session.currency === 'string' ? session.currency : null,
      }
    },
    async confirmSetup(setupIntentId, card) {
      if (input.fake) {
        input.fake.confirmSetupIntent(setupIntentId, {
          fingerprint: card?.fingerprint ?? `fp_${setupIntentId}`,
          funding: card?.funding === 'prepaid' ? 'prepaid' : 'credit',
        })
        return
      }
      const funding = card?.funding ?? 'credit'
      if (funding === 'hard') {
        const preset = 'pm_card_chargeCustomerFail'
        const intent = await stripeJson(input, 'GET', `/v1/setup_intents/${setupIntentId}`)
        const customerId = stringField(intent.customer)
        if (customerId) {
          await stripeJson(input, 'POST', `/v1/payment_methods/${preset}/attach`, { customer: customerId }, `${input.runId}:setup-attach:${setupIntentId}`)
        }
        const confirmed = await stripeJson(input, 'POST', `/v1/setup_intents/${setupIntentId}/confirm`, {
          payment_method: preset,
        }, `${input.runId}:confirm:${setupIntentId}`)
        if (confirmed.status !== 'succeeded') {
          throw new Error(`SetupIntent ended ${confirmed.status}`)
        }
        return
      }
      if (funding === 'insufficient') {
        let confirmed = await stripeJson(input, 'POST', `/v1/setup_intents/${setupIntentId}/confirm`, {
          payment_method: 'pm_card_authenticationRequiredChargeDeclinedInsufficientFunds',
          return_url: 'https://example.com/payvora-setup',
        }, `${input.runId}:confirm:${setupIntentId}`)
        if (confirmed.status === 'requires_action') {
          const url = confirmed.next_action?.redirect_to_url?.url
          if (typeof url !== 'string') {
            throw new Error('SetupIntent needs authentication without a test page')
          }
          await completeHostedAuthentication(url)
          confirmed = await stripeJson(input, 'GET', `/v1/setup_intents/${setupIntentId}`)
        }
        if (confirmed.status !== 'succeeded') {
          throw new Error(`SetupIntent ended ${confirmed.status}`)
        }
        return
      }
      await stripeJson(input, 'POST', `/v1/setup_intents/${setupIntentId}/confirm`, {
        payment_method: await setupPaymentMethod(input, setupIntentId, funding),
      }, `${input.runId}:confirm:${setupIntentId}`)
    },
    async confirmCustomerSetup(accountId) {
      if (input.fake) {
        throw new Error('The fake backend scripts trial charges')
      }
      const account = await input.payvora.accounts.get(accountId)
      const customerId = account?.stripeCustomerId
      if (!customerId) {
        throw new Error('The trial has no customer')
      }
      const intent = await stripeJson(input, 'POST', '/v1/setup_intents', {
        customer: customerId,
        usage: 'off_session',
        automatic_payment_methods: { enabled: true, allow_redirects: 'never' },
      }, `${input.runId}:replace-setup:${accountId}`)
      const confirmed = await stripeJson(input, 'POST', `/v1/setup_intents/${intent.id}/confirm`, {
        payment_method: await setupPaymentMethod(input, String(intent.id), 'credit'),
      }, `${input.runId}:replace-confirm:${accountId}`)
      if (confirmed.status !== 'succeeded') {
        throw new Error(`SetupIntent ended ${confirmed.status}`)
      }
      return String(intent.id)
    },
    async replaceTrialCard(accountId, funding) {
      if (input.fake) return
      const account = await input.payvora.accounts.get(accountId)
      const customerId = account?.stripeCustomerId
      if (!customerId) throw new Error('The trial has no customer')
      const preset = funding === 'hard' ? 'pm_card_chargeCustomerFail' : 'pm_card_authenticationRequiredChargeDeclinedInsufficientFunds'
      await stripeJson(input, 'POST', `/v1/payment_methods/${preset}/attach`, { customer: customerId }, `${input.runId}:trial-attach:${accountId}:${funding}`)
      const paymentMethod = preset
      const trials = await input.payvora.store.listTrialsForAccount(accountId)
      const open = trials.find((trial) => trial.status === 'active' || trial.status === 'converting')
      if (!open) throw new Error('The trial was not started')
      await input.payvora.store.updateTrial(open.id, { paymentMethodId: paymentMethod })
    },
    async payContract(invoiceId, kind) {
      if (input.fake) {
        const event = kind === 'bank_transfer'
          ? input.fake.fundOpenContractInvoice(invoiceId)
          : input.fake.payContractInvoice(invoiceId, { type: 'card', paymentMethodId: 'pm_card_visa' })
        const posted = await postWebhook({ ...event, api_version: STRIPE_API_VERSION })
        if (posted.status >= 400) {
          throw new Error(posted.text || `Contract webhook failed (${posted.status})`)
        }
        return
      }
      const invoice = await stripeJson(input, 'GET', `/v1/invoices/${invoiceId}`)
      const customer = stringField(invoice.customer)
      if (!customer) {
        throw new Error('Contract invoice has no customer')
      }
      if (kind === 'bank_transfer') {
        const amount = Number(invoice.amount_remaining ?? invoice.amount_due ?? invoice.total ?? 0)
        await stripeJson(input, 'POST', `/v1/invoices/${invoiceId}`, {
          payment_settings: {
            payment_method_types: ['customer_balance'],
            payment_method_options: { customer_balance: { funding_type: 'bank_transfer', bank_transfer: { type: 'us_bank_transfer' } } },
          },
        }, `${input.runId}:balance:${invoiceId}`)
        await stripeJson(input, 'POST', `/v1/test_helpers/customers/${customer}/fund_cash_balance`, {
          amount,
          currency: invoice.currency,
        }, `${input.runId}:fund:${invoiceId}`)
        await input.deliverPendingEvents()
        const paid = await stripeJson(input, 'GET', `/v1/invoices/${invoiceId}`)
        if (paid.status !== 'paid') {
          throw new Error('Funding the cash balance did not pay the contract invoice')
        }
        return
      }
      const method = await stripeJson(input, 'POST', '/v1/payment_methods', {
        type: 'card',
        card: { token: 'tok_visa' },
      }, `${input.runId}:contract-pm:${invoiceId}`)
      await stripeJson(input, 'POST', `/v1/payment_methods/${method.id}/attach`, { customer }, `${input.runId}:contract-attach:${invoiceId}`)
      await stripeJson(input, 'POST', `/v1/invoices/${invoiceId}/pay`, { payment_method: method.id }, `${input.runId}:contract-pay:${invoiceId}`)
      const paid = await stripeJson(input, 'GET', `/v1/invoices/${invoiceId}`)
      const subscriptionId = stringField(paid.subscription) || stringField(paid.parent?.subscription_details?.subscription) || await customerSubscriptionId(input, customer)
      const posted = await postWebhook({
        id: `evt_${invoiceId}_paid`,
        object: 'event',
        api_version: STRIPE_API_VERSION,
        type: 'invoice.paid',
        data: {
          object: {
            ...paid,
            subscription: subscriptionId,
            parent: {
              ...(paid.parent && typeof paid.parent === 'object' ? paid.parent : {}),
              subscription_details: {
                ...(paid.parent?.subscription_details && typeof paid.parent.subscription_details === 'object' ? paid.parent.subscription_details : {}),
                subscription: subscriptionId,
              },
            },
          },
        },
      })
      if (posted.status >= 400) {
        throw new Error(posted.text || `Contract webhook failed (${posted.status})`)
      }
      await input.deliverPendingEvents()
    },
    async failSetup(setupIntentId) {
      if (input.fake) {
        const event = input.fake.failSetupIntent(setupIntentId, { declineCode: 'card_declined', fingerprint: `fp_${setupIntentId}` })
        const posted = await postWebhook({ ...event, api_version: STRIPE_API_VERSION })
        if (posted.status >= 400) {
          throw new Error(posted.text || `Setup failure webhook failed (${posted.status})`)
        }
        return
      }
      const intent = await stripeJson(input, 'GET', `/v1/setup_intents/${setupIntentId}`)
      const posted = await postWebhook({
        id: `evt_setup_failed_${setupIntentId}_${Date.now()}`,
        object: 'event',
        api_version: STRIPE_API_VERSION,
        type: 'setup_intent.setup_failed',
        data: { object: { ...intent, object: 'setup_intent', last_setup_error: { code: 'card_declined', decline_code: 'card_declined', payment_method: { card: { fingerprint: `fp_${setupIntentId}` } } } } },
      })
      if (posted.status >= 400) {
        throw new Error(posted.text || `Setup failure webhook failed (${posted.status})`)
      }
    },
    async noteSetupSucceeded(setupIntentId) {
      const intent = input.fake
        ? await input.fake.retrieveSetupIntent(setupIntentId)
        : await stripeJson(input, 'GET', `/v1/setup_intents/${setupIntentId}`)
      const record = intent as { customer?: unknown; customerId?: unknown }
      const customer = typeof record.customer === 'string' ? record.customer : typeof record.customerId === 'string' ? record.customerId : undefined
      const posted = await postWebhook({
        id: `evt_setup_ok_${setupIntentId}`,
        object: 'event',
        api_version: STRIPE_API_VERSION,
        type: 'setup_intent.succeeded',
        data: { object: { ...intent, object: 'setup_intent', ...(customer ? { customer } : {}) } },
      })
      if (posted.status >= 400) {
        throw new Error(posted.text || `Setup success webhook failed (${posted.status})`)
      }
    },
    async trialWillEnd(subscriptionId) {
      if (input.fake) {
        const event = input.fake.emitTrialWillEnd(subscriptionId)
        const posted = await postWebhook({ ...event, api_version: STRIPE_API_VERSION })
        if (posted.status >= 400) {
          throw new Error(posted.text || `Trial reminder webhook failed (${posted.status})`)
        }
        return
      }
      const subscription = await stripeJson(input, 'GET', `/v1/subscriptions/${subscriptionId}`)
      const posted = await postWebhook({
        id: `evt_trial_end_${subscriptionId}`,
        object: 'event',
        api_version: STRIPE_API_VERSION,
        type: 'customer.subscription.trial_will_end',
        data: { object: { ...subscription, object: 'subscription' } },
      })
      if (posted.status >= 400) {
        throw new Error(posted.text || `Trial reminder webhook failed (${posted.status})`)
      }
    },
    async finishNativeTrial(subscriptionId) {
      if (input.fake) {
        const event = input.fake.emitSubscriptionUpdated(subscriptionId, { status: 'active' })
        const posted = await postWebhook({ ...event, api_version: STRIPE_API_VERSION })
        if (posted.status >= 400) {
          throw new Error(posted.text || `Trial conversion webhook failed (${posted.status})`)
        }
        return
      }
      const subscription = await stripeJson(input, 'GET', `/v1/subscriptions/${subscriptionId}`)
      const posted = await postWebhook({
        id: `evt_trial_active_${subscriptionId}`,
        object: 'event',
        api_version: STRIPE_API_VERSION,
        type: 'customer.subscription.updated',
        data: { object: { ...subscription, object: 'subscription', status: subscription.status === 'trialing' ? 'active' : subscription.status } },
      })
      if (posted.status >= 400) {
        throw new Error(posted.text || `Trial conversion webhook failed (${posted.status})`)
      }
    },
    async armTrialCharges(steps) {
      if (!input.fake) {
        return
      }
      for (const step of steps) {
        if (step === 'paid') {
          input.fake.offSessionScript.push('paid')
        } else if (step === 'soft') {
          input.fake.offSessionScript.push({ declineCode: 'try_again_later' })
        } else {
          input.fake.offSessionScript.push({ declineCode: 'stolen_card' })
        }
      }
    },
    async issueGrantedToken(token) {
      if (input.fake) {
        return input.fake.grantSpt({ amountCap: token.amountCap, currency: token.currency, profileId: 'profile_test', expiresAt: token.expiresAt })
      }
      const usageLimits: Record<string, unknown> = { currency: token.currency, max_amount: token.amountCap }
      if (token.expiresAt) {
        usageLimits.expires_at = Math.floor(Date.parse(token.expiresAt) / 1000)
      }
      const created = await stripeJson(input, 'POST', '/v1/test_helpers/shared_payment/granted_tokens', {
        payment_method: 'pm_card_visa',
        usage_limits: usageLimits,
      }, `${input.runId}:spt:${token.amountCap}:${token.currency}:${token.expiresAt ?? 'open'}:${Date.now()}`)
      return String(created.id)
    },
    async mcpCheckoutUrl(databaseUrl, features, serviceId) {
      return mcpCheckoutUrl(input, databaseUrl, features, serviceId)
    },
    async armAuthentication(subscriptionId, on) {
      if (input.fake) {
        input.fake.upgradeOutcome = on ? 'requires_action' : 'paid'
        return
      }
      const customerId = await subscriptionCustomer(input, subscriptionId)
      const paymentMethod = await paymentMethodFromToken(input, on ? cardToken(cards.threeDSecure) : cardToken(cards.success), customerId)
      await stripeJson(input, 'POST', `/v1/subscriptions/${subscriptionId}`, {
        default_payment_method: paymentMethod,
      }, `${input.runId}:card:${subscriptionId}:${on ? '3ds' : 'visa'}`)
    },
    async collectDeclinedRenewal(subscriptionId) {
      if (input.fake) return
      const invoice = await latestSubscriptionInvoice(input, subscriptionId)
      if (!invoice) throw new Error('The renewal invoice was not created')
      let current = invoice
      if (current.status === 'draft') {
        try {
          current = await stripeJson(input, 'POST', `/v1/invoices/${invoice.id}/finalize`, { auto_advance: true })
        } catch (error) {
          const message = error instanceof Error ? error.message : ''
          if (!/declin|insufficient funds/i.test(message)) throw error
        }
      }
      const subscription = await stripeJson(input, 'GET', `/v1/subscriptions/${subscriptionId}`)
      if (subscription.status !== 'past_due') {
        throw new Error(`Renewal left the subscription ${subscription.status} and the invoice ${current.status}`)
      }
      const posted = await postWebhook({
        id: `evt_${subscriptionId}_past_due`,
        object: 'event',
        api_version: STRIPE_API_VERSION,
        type: 'customer.subscription.updated',
        data: { object: subscription },
      })
      if (posted.status >= 400) {
        throw new Error(posted.text || `Past-due webhook failed (${posted.status})`)
      }
    },
    async armRenewalDecline(subscriptionId) {
      declinedRenewals.add(subscriptionId)
      if (input.fake) {
        return
      }
      const customerId = await subscriptionCustomer(input, subscriptionId)
      const paymentMethod = await paymentMethodFromToken(input, cardToken(cards.attachThenDecline), customerId)
      await stripeJson(input, 'POST', `/v1/customers/${customerId}`, {
        invoice_settings: { default_payment_method: paymentMethod },
      }, `${input.runId}:decline-customer:${subscriptionId}`)
      await stripeJson(input, 'POST', `/v1/subscriptions/${subscriptionId}`, {
        default_payment_method: paymentMethod,
      }, `${input.runId}:decline:${subscriptionId}`)
    },
    async enterPastDue(subscriptionId) {
      if (!input.fake) {
        throw new Error('Stripe past due comes from a declined renewal on the test clock')
      }
      await failRenewal(input.fake, postWebhook, subscriptionId)
    },
    async recoverPastDue(customerId, subscriptionId) {
      if (!input.fake) {
        const paymentMethod = await paymentMethodFromToken(input, cardToken(cards.success), customerId, `recover:${subscriptionId}`)
        await stripeJson(input, 'POST', `/v1/customers/${customerId}`, {
          invoice_settings: { default_payment_method: paymentMethod },
        }, `${input.runId}:recover-customer:${subscriptionId}`)
        await stripeJson(input, 'POST', `/v1/subscriptions/${subscriptionId}`, {
          default_payment_method: paymentMethod,
        }, `${input.runId}:recover:${subscriptionId}`)
      }
      const posted = await postWebhook({
        id: `evt_setup_${subscriptionId}`,
        object: 'event',
        api_version: STRIPE_API_VERSION,
        type: 'setup_intent.succeeded',
        data: { object: { id: `seti_${subscriptionId}`, object: 'setup_intent', customer: customerId } },
      })
      if (posted.status >= 400) {
        throw new Error(posted.text || `Recovery webhook failed (${posted.status})`)
      }
    },
    async portalFields(configurationId): Promise<PortalFieldSnapshot> {
      if (input.fake) {
        const configuration = input.fake.portalConfigurations.find((item) => item.id === configurationId)
        if (!configuration) {
          throw new Error('Portal configuration was not recorded')
        }
        return {
          allowCancel: configuration.features?.allowCancel !== false,
          allowPlanSwitch: configuration.features?.allowPlanSwitch === true,
          customerUpdates: configuration.features?.allowCustomerUpdate ? ['email', 'address'] : [],
        }
      }
      const configuration = await stripeJson(input, 'GET', `/v1/billing_portal/configurations/${configurationId}`)
      const updates = configuration.features?.customer_update?.allowed_updates
      return {
        allowCancel: configuration.features?.subscription_cancel?.enabled === true,
        allowPlanSwitch: configuration.features?.subscription_update?.enabled === true,
        customerUpdates: Array.isArray(updates) ? updates.map(String) : [],
      }
    },
    async scheduleEvent(scheduleId, type) {
      const id = `evt_${type}_${scheduleId}`
      const posted = await postWebhook({
        id,
        object: 'event',
        api_version: STRIPE_API_VERSION,
        type,
        data: { object: { id: scheduleId, object: 'subscription_schedule' } },
      })
      if (posted.status >= 400) {
        throw new Error(posted.text || `Schedule webhook failed (${posted.status})`)
      }
      return id
    },
    async scheduleStatus(scheduleId) {
      if (input.fake) {
        const schedule = input.fake.schedules.get(scheduleId)
        if (!schedule) {
          throw new Error('Schedule was not recorded')
        }
        return schedule.status
      }
      const schedule = await stripeJson(input, 'GET', `/v1/subscription_schedules/${scheduleId}`)
      return String(schedule.status ?? '')
    },
    async scheduleChargesTax(scheduleId) {
      if (input.fake) {
        const schedule = input.fake.schedules.get(scheduleId)
        if (!schedule) {
          throw new Error('Schedule was not recorded')
        }
        const phases = schedule.phases ?? []
        if (phases.length < 2) {
          return false
        }
        return phases.every((phase) => phase.automaticTax === true)
      }
      const schedule = await stripeJson(input, 'GET', `/v1/subscription_schedules/${scheduleId}`)
      const phases = Array.isArray(schedule.phases) ? schedule.phases : []
      if (phases.length < 2) {
        return false
      }
      return phases.every((phase: { automatic_tax?: { enabled?: boolean } }) => phase.automatic_tax?.enabled === true)
    },
    async placeTaxAddress(customerId) {
      if (input.fake) {
        const customer = input.fake.customers.get(customerId)
        if (!customer) {
          throw new Error('Customer was not created')
        }
        customer.country = suiteAddress.country
        customer.line1 = suiteAddress.line1
        customer.city = suiteAddress.city
        customer.state = suiteAddress.state
        customer.postalCode = suiteAddress.postalCode
        input.fake.countryRates.set(suiteAddress.country, suiteTaxRateBps)
        input.fake.customerTax.set(customerId, 'supported')
        input.fake.repriceOpenSessions(customerId)
        return
      }
      await stripeJson(input, 'POST', `/v1/customers/${customerId}`, {
        address: {
          line1: suiteAddress.line1,
          city: suiteAddress.city,
          state: suiteAddress.state,
          postal_code: suiteAddress.postalCode,
          country: suiteAddress.country,
        },
      }, `${input.runId}:address:${customerId}`)
    },
    async customerAddress(customerId) {
      if (input.fake) {
        const customer = input.fake.customers.get(customerId)
        if (!customer?.line1 || !customer.country) {
          throw new Error('The tax address was not stored')
        }
        return {
          line1: customer.line1,
          city: customer.city ?? '',
          state: customer.state ?? '',
          postalCode: customer.postalCode ?? '',
          country: customer.country,
        }
      }
      const customer = await stripeJson(input, 'GET', `/v1/customers/${customerId}`)
      const address = customer.address ?? {}
      return {
        line1: String(address.line1 ?? ''),
        city: String(address.city ?? ''),
        state: String(address.state ?? ''),
        postalCode: String(address.postal_code ?? ''),
        country: String(address.country ?? ''),
      }
    },
    async creditNoteFor(invoiceId) {
      if (input.fake) {
        const note = input.fake.creditNotes.find((item) => item.invoiceId === invoiceId)
        if (!note) {
          throw new Error('Credit note was not created')
        }
        return { refundId: note.refundId, taxMinor: note.taxMinor }
      }
      const listed = await stripeJson(input, 'GET', `/v1/credit_notes?invoice=${invoiceId}&limit=100`)
      const note = Array.isArray(listed.data) ? listed.data[0] : undefined
      if (!note) {
        throw new Error('Credit note was not created')
      }
      const refund = note.refund
      const refundId = typeof refund === 'string' ? refund : typeof refund?.id === 'string' ? refund.id : null
      const taxes = Array.isArray(note.tax_amounts) ? note.tax_amounts : []
      const taxMinor = taxes.reduce((sum: number, row: { amount?: number }) => sum + Number(row?.amount ?? 0), 0)
      return { refundId, taxMinor }
    },
    async markTaxLocation(customerId, status) {
      if (!input.fake) {
        return
      }
      input.fake.customerTax.set(customerId, status)
    },
    async armTaxCalculation(code) {
      if (!input.fake) {
        throw new Error('A tax calculation error can be armed on the fake backend')
      }
      if (!code) {
        input.fake.taxOutcome = 'ok'
        input.fake.taxErrorCode = null
        return
      }
      input.fake.taxOutcome = 'fail'
      input.fake.taxErrorCode = code
    },
    async clearAutomaticTax(subscriptionId) {
      if (input.fake) {
        const subscription = input.fake.subscriptions.get(subscriptionId)
        if (!subscription) {
          throw new Error('Subscription was not created')
        }
        subscription.automaticTax = false
        return
      }
      await stripeJson(input, 'POST', `/v1/subscriptions/${subscriptionId}`, {
        automatic_tax: { enabled: false },
      }, `${input.runId}:tax-off:${subscriptionId}`)
    },
    async subscriptionChargesTax(subscriptionId) {
      if (input.fake) {
        return input.fake.subscriptions.get(subscriptionId)?.automaticTax === true
      }
      const subscription = await stripeJson(input, 'GET', `/v1/subscriptions/${subscriptionId}`)
      return subscription.automatic_tax?.enabled === true
    },
    async sessionCustomer(sessionId) {
      if (input.fake) {
        const session = input.fake.sessions.get(sessionId)
        if (!session?.customerId) {
          throw new Error('Checkout session has no customer')
        }
        return session.customerId
      }
      const session = await stripeJson(input, 'GET', `/v1/checkout/sessions/${sessionId}`)
      const customer = stringField(session.customer)
      if (!customer) {
        throw new Error('Checkout session has no customer')
      }
      return customer
    },
    async sessionAmounts(sessionId) {
      const saved = taxedSessions.get(sessionId)
      if (saved) {
        return saved
      }
      if (input.fake) {
        const session = input.fake.sessions.get(sessionId)
        if (!session) {
          throw new Error('Checkout session was not found')
        }
        return { subtotal: session.amountSubtotal, discount: session.amountDiscount, tax: session.amountTax, total: session.amountTotal }
      }
      const session = await stripeJson(input, 'GET', `/v1/checkout/sessions/${sessionId}`)
      return amountsFromSession(session)
    },
    async stalePastDue(subscriptionId) {
      const id = `evt_stale_past_due_${subscriptionId}`
      const live = input.fake
        ? input.fake.subscriptions.get(subscriptionId)
        : await stripeJson(input, 'GET', `/v1/subscriptions/${subscriptionId}`)
      if (!live) {
        throw new Error('Subscription was not recorded')
      }
      const posted = await postWebhook({
        id,
        object: 'event',
        api_version: STRIPE_API_VERSION,
        type: 'customer.subscription.updated',
        data: { object: { ...live, object: 'subscription', status: 'past_due' } },
      })
      if (posted.status >= 400) {
        throw new Error(posted.text || `Stale past-due webhook failed (${posted.status})`)
      }
      return id
    },
    async subscriptionEvent(subscriptionId, type) {
      if (input.fake) {
        const event = type === 'customer.subscription.deleted'
          ? input.fake.emitSubscriptionDeleted(subscriptionId)
          : input.fake.emitSubscriptionUpdated(subscriptionId, {})
        const posted = await postWebhook({ ...event, api_version: STRIPE_API_VERSION })
        if (posted.status >= 400) {
          throw new Error(posted.text || `Subscription webhook failed (${posted.status})`)
        }
        return String(event.id)
      }
      const subscription = await stripeJson(input, 'GET', `/v1/subscriptions/${subscriptionId}`)
      const id = `evt_${type}_${subscriptionId}`
      const posted = await postWebhook({
        id,
        object: 'event',
        api_version: STRIPE_API_VERSION,
        type,
        data: { object: { ...subscription, object: 'subscription' } },
      })
      if (posted.status >= 400) {
        throw new Error(posted.text || `Subscription webhook failed (${posted.status})`)
      }
      return id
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
    async subscriptionTrialEnd(subscriptionId) {
      if (input.fake) {
        return input.fake.chargeTrialEnds.at(-1) ?? input.fake.subscriptions.get(subscriptionId)?.current_period_end ?? null
      }
      const subscription = await stripeJson(input, 'GET', `/v1/subscriptions/${subscriptionId}`)
      return typeof subscription.trial_end === 'number' ? subscription.trial_end : null
    },
    async postRotatedWebhook(event, mode = 'rotated') {
      const payload = JSON.stringify(event)
      const ts = Math.floor(input.now().getTime() / 1000)
      const oldSigned = signStripeHeader('whsec_rotated_old_secret', payload, ts)
      const activeSigned = signStripeHeader(input.webhookSecret, payload, ts)
      const signature = mode === 'wrong_secret'
        ? oldSigned
        : `t=${ts},${oldSigned.split(',')[1]},${activeSigned.split(',')[1]}`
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
    },
  }
}

function checkoutFieldsFromBody(body: string): CheckoutFieldSnapshot {
  const params = new URLSearchParams(body)
  const metadata: Record<string, string> = {}
  for (const [key, value] of params.entries()) {
    const match = key.match(/^metadata\[(.+)\]$/)
    if (match?.[1]) {
      metadata[match[1]] = value
    }
  }
  const trial = params.get('subscription_data[trial_period_days]')
  const threshold = params.get('subscription_data[billing_thresholds][amount_gte]')
  return {
    metadata,
    allowPromotionCodes: params.get('allow_promotion_codes') === 'true',
    trialPeriodDays: trial ? Number(trial) : null,
    additionalPriceId: params.get('line_items[1][price]'),
    billingThresholdMinor: threshold ? Number(threshold) : null,
    amountSubtotal: null,
    currency: null,
  }
}

async function failRenewal(fake: FakeStripe, postWebhook: (event: Record<string, unknown>) => Promise<PostedWebhook>, subscriptionId: string): Promise<void> {
  const subscription = fake.subscriptions.get(subscriptionId)
  if (!subscription) {
    throw new Error('Subscription was not recorded')
  }
  subscription.status = 'past_due'
  const invoiceId = `in_fail_${subscriptionId}`.replace(/[^A-Za-z0-9_]/g, '').slice(0, 60)
  fake.openInvoices.push({ id: invoiceId, subscriptionId, customerId: subscription.customer, status: 'open' })
  const failed = await postWebhook({
    id: `evt_fail_${invoiceId}`,
    object: 'event',
    api_version: STRIPE_API_VERSION,
    type: 'invoice.payment_failed',
    data: { object: { id: invoiceId, object: 'invoice', subscription: subscriptionId, metadata: { accountId: subscription.metadata.accountId ?? '' } } },
  })
  const updated = await postWebhook({ ...fake.emitSubscriptionUpdated(subscriptionId, { status: 'past_due' }), api_version: STRIPE_API_VERSION })
  if (failed.status >= 400 || updated.status >= 400) {
    throw new Error(updated.text || failed.text || 'Renewal failure webhook failed')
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

async function disputePaymentMethod(): Promise<string> {
  const method = cards.dispute.paymentMethod
  if (!method) {
    throw new Error('The dispute card has no test payment method')
  }
  return method
}

async function createIntent(input: { fake?: FakeStripe; fetchImpl: typeof fetch; secretKey: string; runId: string }, status: 'processing' | 'succeeded' | 'failed', amount: number, currency: string, orderId: string): Promise<string> {
  if (input.fake) {
    const id = `pi_${input.runId}_${orderId}_${status}`.replace(/[^A-Za-z0-9_]/g, '').slice(0, 80)
    input.fake.paymentIntents.set(id, { id, status, amount, currency, metadata: {}, idempotencyKey: id })
    return id
  }
  if (status === 'failed') {
    const method = await paymentMethodFromToken(input, cardToken(cards.genericDecline), undefined, orderId)
    const result = await stripeCall(input.fetchImpl, input.secretKey, STRIPE_API_VERSION, 'POST', '/v1/payment_intents', {
      amount,
      currency,
      payment_method: method,
      confirm: true,
      off_session: true,
      automatic_payment_methods: { enabled: true, allow_redirects: 'never' },
    }, `${input.runId}:failed:${orderId}`)
    const intent = result.json?.id ? result.json : result.json?.error?.payment_intent
    if (!intent?.id) {
      const message = typeof result.json?.error?.message === 'string' ? result.json.error.message : `Stripe request failed (${result.status})`
      throw new Error(message)
    }
    return String(intent.id)
  }
  if (status === 'succeeded') {
    const method = await paymentMethodFromToken(input, cardToken(cards.success), undefined, orderId)
    const intent = await stripeJson(input, 'POST', '/v1/payment_intents', {
      amount,
      currency,
      payment_method: method,
      confirm: true,
      off_session: true,
      automatic_payment_methods: { enabled: true, allow_redirects: 'never' },
    }, `${input.runId}:intent:${orderId}`)
    return String(intent.id)
  }
  const intent = await stripeJson(input, 'POST', '/v1/payment_intents', {
    amount,
    currency,
    allowed_payment_method_types: ['us_bank_account'],
    payment_method_data: {
      type: 'us_bank_account',
      us_bank_account: { account_number: '000000000009', routing_number: '110000000', account_holder_type: 'individual' },
      billing_details: {
        name: 'Buyer Example',
        address: { line1: suiteAddress.line1, city: suiteAddress.city, state: suiteAddress.state, postal_code: suiteAddress.postalCode, country: suiteAddress.country },
      },
    },
    payment_method_options: { us_bank_account: { verification_method: 'microdeposits' } },
    confirm: true,
    mandate_data: { customer_acceptance: { type: 'offline' } },
  }, `${input.runId}:processing:${orderId}`)
  if (intent.status !== 'requires_action') {
    return String(intent.id)
  }
  const microdepositType = intent.next_action?.verify_with_microdeposits?.microdeposit_type
  const verified = await stripeJson(input, 'POST', `/v1/payment_intents/${intent.id}/verify_microdeposits`, microdepositType === 'descriptor_code' ? { descriptor_code: 'SM11AA' } : { amounts: [32, 45] }, `${input.runId}:verify:${orderId}`)
  return String(verified.id)
}

async function subscriptionItems(input: { fetchImpl: typeof fetch; secretKey: string }, lines: Record<string, any>): Promise<Array<Record<string, unknown>>> {
  const rows = Array.isArray(lines.data) ? lines.data : []
  const items: Array<Record<string, unknown>> = []
  for (const row of rows) {
    const id = linePriceId(row)
    const price = await stripeJson(input, 'GET', `/v1/prices/${id}`)
    if (price.recurring?.usage_type === 'metered') {
      items.push({ price: id })
      continue
    }
    items.push({ price: id, quantity: Number(row.quantity ?? 1) })
  }
  if (!items.length) {
    throw new Error('Checkout session has no price')
  }
  return items
}

function linePriceId(row: Record<string, any>): string {
  const price = row?.price
  if (typeof price === 'string') {
    return price
  }
  if (price && typeof price.id === 'string') {
    return price.id
  }
  throw new Error('Checkout session has no price')
}

async function customerSubscriptionId(input: { fetchImpl: typeof fetch; secretKey: string }, customerId: string): Promise<string | null> {
  const listed = await stripeJson(input, 'GET', `/v1/subscriptions?customer=${customerId}&status=all&limit=1`)
  const row = Array.isArray(listed.data) ? listed.data[0] : undefined
  return typeof row?.id === 'string' ? row.id : null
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

async function advanceStripeRenewal(input: { fetchImpl: typeof fetch; secretKey: string; now(): Date; advanceClock(to: Date): Promise<void> }, subscriptionId: string): Promise<void> {
  const current = await stripeJson(input, 'GET', `/v1/subscriptions/${subscriptionId}`)
  const item = Array.isArray(current.items?.data) ? current.items.data[0] : undefined
  const periodEnd = Number(current.current_period_end ?? item?.current_period_end ?? 0)
  const nowSeconds = Math.floor(input.now().getTime() / 1000)
  const renewalAt = periodEnd > nowSeconds ? new Date((periodEnd + 60) * 1000) : new Date(input.now().getTime() + 32 * 24 * 60 * 60 * 1000)
  await input.advanceClock(renewalAt)
  await input.advanceClock(new Date(input.now().getTime() + 60 * 60 * 1000))
  const invoice = await latestSubscriptionInvoice(input, subscriptionId)
  const finalizesAt = Number(invoice?.automatically_finalizes_at ?? 0)
  if (invoice?.status === 'draft' && finalizesAt * 1000 > input.now().getTime()) {
    await input.advanceClock(new Date((finalizesAt + 60) * 1000))
  }
}

function checkoutDiscounts(session: Record<string, any>): Array<Record<string, string>> {
  const rows = Array.isArray(session.discounts) ? session.discounts : []
  const discounts: Array<Record<string, string>> = []
  for (const row of rows) {
    const promotion = typeof row?.promotion_code === 'string' ? row.promotion_code : row?.promotion_code?.id
    const coupon = typeof row?.coupon === 'string' ? row.coupon : row?.coupon?.id
    if (typeof promotion === 'string' && promotion) discounts.push({ promotion_code: promotion })
    else if (typeof coupon === 'string' && coupon) discounts.push({ coupon })
  }
  return discounts
}

async function finalizeRenewal(input: { fetchImpl: typeof fetch; secretKey: string }, subscriptionId: string): Promise<void> {
  const invoice = await latestSubscriptionInvoice(input, subscriptionId)
  if (!invoice || invoice.billing_reason !== 'subscription_cycle' || invoice.status !== 'draft') return
  try {
    await stripeJson(input, 'POST', `/v1/invoices/${invoice.id}/finalize`, { auto_advance: true })
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (!/declin|insufficient funds/i.test(message)) throw error
  }
}

async function payDraftRenewal(input: { fetchImpl: typeof fetch; secretKey: string; runId: string }, subscriptionId: string): Promise<void> {
  const invoice = await latestSubscriptionInvoice(input, subscriptionId)
  if (!invoice || invoice.billing_reason !== 'subscription_cycle') return
  const payable = invoice.status === 'draft'
    ? await stripeJson(input, 'POST', `/v1/invoices/${invoice.id}/finalize`, { auto_advance: true })
    : invoice
  if (payable.status === 'open') {
    const card = await customerCard(input, stringField(invoice.customer) ?? '')
    await stripeJson(input, 'POST', `/v1/invoices/${invoice.id}/pay`, card ? { payment_method: card } : {})
  }
}

async function customerCard(input: { fetchImpl: typeof fetch; secretKey: string; runId?: string }, customerId: string): Promise<string | null> {
  if (!customerId) return null
  const listed = await stripeJson(input, 'GET', `/v1/payment_methods?customer=${customerId}&type=card&limit=1`)
  const existing = Array.isArray(listed.data) ? listed.data[0] : undefined
  if (typeof existing?.id === 'string') return existing.id
  if (!input.runId) return null
  const created = await paymentMethodFromToken(input as { fetchImpl: typeof fetch; secretKey: string; runId: string }, cardToken(cards.success), customerId, `renew:${customerId}`)
  return created
}

async function latestSubscriptionInvoice(input: { fetchImpl: typeof fetch; secretKey: string }, subscriptionId: string): Promise<Record<string, any> | null> {
  const subscription = await stripeJson(input, 'GET', `/v1/subscriptions/${subscriptionId}`)
  const latest = subscription.latest_invoice
  const invoiceId = typeof latest === 'string' ? latest : latest?.id
  if (!invoiceId) return null
  return stripeJson(input, 'GET', `/v1/invoices/${invoiceId}`)
}

async function completeHostedAuthentication(url: string): Promise<void> {
  const { chromium } = await import('playwright')
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const page = await browser.newPage()
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 })
    let challenge: Awaited<ReturnType<typeof page.frames>>[number] | undefined
    for (let attempt = 0; attempt < 20 && !challenge; attempt += 1) {
      challenge = page.frames().find((frame) => frame.url().includes('testmode-acs.stripe.com'))
      if (!challenge) await page.waitForTimeout(500)
    }
    if (!challenge) {
      throw new Error('Stripe test authentication did not open')
    }
    await challenge.locator('#test-source-authorize-3ds').click({ timeout: 10000 })
    await page.waitForTimeout(2000)
  } finally {
    await browser.close()
  }
}

async function stripeJson(input: { fetchImpl: typeof fetch; secretKey: string }, method: string, path: string, body?: Record<string, unknown>, idempotencyKey?: string): Promise<Record<string, any>> {
  const result = await stripeCall(input.fetchImpl, input.secretKey, STRIPE_API_VERSION, method, path, body, idempotencyKey)
  if (!result.ok) {
    const message = typeof result.json?.error?.message === 'string' ? result.json.error.message : `Stripe request failed (${result.status})`
    throw new Error(message)
  }
  return result.json ?? {}
}

function trialDaysFor(bodies: string[], metadata: Record<string, string>): number | null {
  const account = metadata.accountId
  if (!account) {
    return null
  }
  for (const body of [...bodies].reverse()) {
    const params = new URLSearchParams(body)
    if (params.get('metadata[accountId]') !== account) {
      continue
    }
    const trial = params.get('subscription_data[trial_period_days]')
    if (trial) {
      return Number(trial)
    }
  }
  return null
}

async function setupPaymentMethod(input: { fetchImpl: typeof fetch; secretKey: string; runId: string }, setupIntentId: string, funding: 'credit' | 'prepaid' | 'insufficient' | 'hard'): Promise<string> {
  const card = funding === 'prepaid' ? cards.prepaid : funding === 'insufficient' ? cards.insufficientFunds : funding === 'hard' ? cards.genericDecline : cards.success
  return paymentMethodFromToken(input, cardToken(card), undefined, `${setupIntentId}:${funding}`)
}

function cardToken(card: { token?: string }): string {
  if (!card.token) {
    throw new Error('The test card has no token')
  }
  return card.token
}

async function subscriptionCustomer(input: { fetchImpl: typeof fetch; secretKey: string }, subscriptionId: string): Promise<string> {
  const subscription = await stripeJson(input, 'GET', `/v1/subscriptions/${subscriptionId}`)
  const customerId = stringField(subscription.customer)
  if (!customerId) {
    throw new Error('The subscription has no customer')
  }
  return customerId
}

async function paymentMethodFromToken(input: { fetchImpl: typeof fetch; secretKey: string; runId: string }, token: string, customerId?: string, scope = ''): Promise<string> {
  const method = await stripeJson(input, 'POST', '/v1/payment_methods', {
    type: 'card',
    card: { token },
  }, `${input.runId}:pm:${token}:${customerId ?? 'detached'}:${scope}`)
  const id = String(method.id)
  if (customerId) {
    await stripeJson(input, 'POST', `/v1/payment_methods/${id}/attach`, { customer: customerId }, `${input.runId}:attach:${id}`)
  }
  return id
}

async function mcpCheckoutUrl(input: { payvora: Payvora; fake?: unknown; secretKey: string; webhookSecret: string; runId: string }, databaseUrl: string, features: string, serviceId: string): Promise<string> {
  const register = join(dirname(databaseUrl.startsWith('sqlite:') ? databaseUrl.slice('sqlite:'.length) : databaseUrl), 'mcp-register.mjs')
  writeFileSync(register, `export async function registerServices(payvora) {
  await payvora.registerService({
    id: ${JSON.stringify(serviceId)},
    version: '1.0',
    description: 'Document',
    inputSchema: { type: 'object', additionalProperties: true },
    pricing: { type: 'fixed', amountMinor: 500, currency: 'usd' },
    fulfillment: { mode: 'sync', handler: async () => ({ ok: true }) },
  })
}
`)
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PAYVORA_DATABASE_URL: databaseUrl,
    PAYVORA_FEATURES: features,
    PAYVORA_STRIPE_MODE: input.fake ? 'fake' : 'test',
    PAYVORA_STRIPE_WEBHOOK_SECRET: input.webhookSecret,
    PAYVORA_STRIPE_BUSINESS_PROFILE_ID: 'profile_test',
    PAYVORA_CHANNELS: 'checkout',
    PAYVORA_LIVE_AUTHORIZED: 'false',
  }
  if (input.fake) {
    delete env.PAYVORA_STRIPE_SECRET_KEY
  } else {
    env.PAYVORA_STRIPE_SECRET_KEY = input.secretKey
  }
  const child = spawn(process.execPath, ['dist/cli/main.js', 'mcp', '--register', register], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  let stderr = ''
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk) => {
    stderr += chunk
  })
  let buffer = ''
  const waiters = new Map<number, (message: McpMessage) => void>()
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk) => {
    buffer += chunk
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      if (!line.trim()) {
        continue
      }
      const message = JSON.parse(line) as McpMessage
      const resolve = waiters.get(Number(message.id))
      if (resolve) {
        waiters.delete(Number(message.id))
        resolve(message)
      }
    }
  })
  const request = (id: number, method: string, params?: unknown) => new Promise<McpMessage>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(redact(`MCP ${method} timed out. ${stderr}`, input.secretKey))), 20000)
    waiters.set(id, (message) => {
      clearTimeout(timer)
      resolve(message)
    })
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
  })
  try {
    const started = await request(1, 'initialize')
    if (started.error) {
      throw new Error(redact(started.error.message ?? 'MCP initialize failed', input.secretKey))
    }
    const quoteMessage = await request(2, 'tools/call', { name: 'create_quote', arguments: { serviceId, input: { name: 'mcp' } } })
    const quote = toolPayload(quoteMessage, stderr, input.secretKey)
    if (quote.amountTotalMinor !== 500 || quote.currency !== 'usd') {
      throw new Error('MCP quote did not use the catalog price')
    }
    const orderMessage = await request(3, 'tools/call', { name: 'create_order', arguments: { quoteId: String(quote.id ?? ''), idempotencyKey: `${input.runId}:mcp-order` } })
    const order = toolPayload(orderMessage, stderr, input.secretKey)
    const rejected = await request(4, 'tools/call', { name: 'pay_order', arguments: { orderId: String(order.orderId ?? ''), accessToken: String(order.accessToken ?? ''), successUrl: 'https://app.test/success', cancelUrl: 'https://app.test/cancel', idempotencyKey: `${input.runId}:mcp-token`, sharedPaymentToken: 'spt_rejected' } })
    if (rejected.error?.data?.code !== 'INVALID_INPUT' || JSON.stringify(rejected).includes('spt_rejected')) {
      throw new Error('MCP pay_order accepted a shared payment token')
    }
    const payMessage = await request(5, 'tools/call', { name: 'pay_order', arguments: { orderId: String(order.orderId ?? ''), accessToken: String(order.accessToken ?? ''), successUrl: 'https://app.test/success', cancelUrl: 'https://app.test/cancel', idempotencyKey: `${input.runId}:mcp-pay` } })
    const pay = toolPayload(payMessage, stderr, input.secretKey)
    if (typeof pay.url !== 'string' || !pay.url) {
      throw new Error('MCP pay_order did not return a Checkout URL')
    }
    return pay.url
  } finally {
    child.stdin.end()
    child.kill()
  }
}

async function taxCheckoutSession(input: { fetchImpl: typeof fetch; secretKey: string; runId: string }, session: Record<string, any>, customer: string | null, taxedSessions: Map<string, TaxAmounts>, sessionId: string): Promise<Record<string, any>> {
  if (session.automatic_tax?.enabled !== true || !customer) {
    return session
  }
  const current = amountsFromSession(session)
  if (current.tax > 0) {
    taxedSessions.set(sessionId, current)
    return session
  }
  const buyer = await stripeJson(input, 'GET', `/v1/customers/${customer}`)
  const address = buyer.address
  if (!address?.country) {
    return session
  }
  const subtotal = Number(session.amount_subtotal ?? session.amount_total ?? 0)
  const discount = Number(session.total_details?.amount_discount ?? 0)
  const calculated = await stripeJson(input, 'POST', '/v1/tax/calculations', {
    currency: session.currency,
    customer_details: {
      address: {
        line1: address.line1,
        city: address.city,
        state: address.state,
        postal_code: address.postal_code,
        country: address.country,
      },
      address_source: 'billing',
    },
    line_items: [{ amount: Math.max(0, subtotal - discount), reference: 'item', tax_behavior: 'exclusive' }],
  }, `${input.runId}:tax:${sessionId}`)
  const amounts = amountsFromCalculation(calculated, subtotal, discount)
  if (!amounts) {
    return session
  }
  taxedSessions.set(sessionId, amounts)
  return withAmounts(session, amounts)
}

async function taxSubscriptionSession(input: { fetchImpl: typeof fetch; secretKey: string }, session: Record<string, any>, subscription: Record<string, any>, taxedSessions: Map<string, TaxAmounts>, sessionId: string): Promise<Record<string, any>> {
  const invoiceId = stringField(subscription.latest_invoice)
  if (!invoiceId) {
    return session
  }
  const invoice = await stripeJson(input, 'GET', `/v1/invoices/${invoiceId}`)
  const amounts = amountsFromInvoice(invoice)
  if (amounts.tax <= 0) {
    return session
  }
  taxedSessions.set(sessionId, amounts)
  return withAmounts(session, amounts)
}

function amountsFromSession(session: Record<string, any>): TaxAmounts {
  return {
    subtotal: Number(session.amount_subtotal ?? 0),
    discount: Number(session.total_details?.amount_discount ?? 0),
    tax: Number(session.total_details?.amount_tax ?? 0),
    total: Number(session.amount_total ?? 0),
  }
}

function amountsFromInvoice(invoice: Record<string, any>): TaxAmounts {
  const rows = Array.isArray(invoice.total_taxes) ? invoice.total_taxes : []
  let tax = rows.reduce((sum: number, row: { amount?: number }) => sum + Number(row?.amount ?? 0), 0)
  if (!tax && invoice.tax != null) {
    tax = Number(invoice.tax)
  }
  const discounts = Array.isArray(invoice.total_discount_amounts) ? invoice.total_discount_amounts : []
  const discount = discounts.reduce((sum: number, row: { amount?: number }) => sum + Number(row?.amount ?? 0), 0)
  return {
    subtotal: Number(invoice.subtotal ?? 0),
    discount,
    tax,
    total: Number(invoice.total ?? 0),
  }
}

function amountsFromCalculation(calculated: Record<string, any>, subtotal: number, discount: number): TaxAmounts | null {
  const exclusive = Number(calculated.tax_amount_exclusive ?? 0)
  const inclusive = Number(calculated.tax_amount_inclusive ?? 0)
  const tax = exclusive > 0 ? exclusive : inclusive
  if (!Number.isFinite(tax) || tax <= 0) {
    return null
  }
  const total = Number(calculated.amount_total ?? (exclusive > 0 ? subtotal - discount + tax : subtotal))
  return { subtotal, discount, tax, total }
}

function withAmounts(session: Record<string, any>, amounts: TaxAmounts): Record<string, any> {
  return {
    ...session,
    amount_subtotal: amounts.subtotal,
    amount_total: amounts.total,
    total_details: { amount_discount: amounts.discount, amount_tax: amounts.tax },
  }
}

interface McpMessage {
  id?: unknown
  result?: { content?: Array<{ text?: string }> }
  error?: { message?: string; data?: { code?: string } }
}

function toolPayload(message: McpMessage, stderr: string, secretKey: string): Record<string, unknown> {
  if (message.error) {
    throw new Error(redact(`${message.error.message ?? 'MCP tool failed'} ${stderr}`.trim(), secretKey))
  }
  return JSON.parse(message.result?.content?.[0]?.text ?? '{}') as Record<string, unknown>
}
