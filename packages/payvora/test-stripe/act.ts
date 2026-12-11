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
import { redact, stripeCall } from './safety.js'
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
        const paymentMethod = options?.card === 'dispute' ? await disputePaymentMethod(input) : 'pm_card_visa'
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
      const trialDays = trialDaysFor(input.checkoutBodies(), metadata)
      const automaticTax = session.automatic_tax?.enabled === true
      const subscription = await stripeJson(input, 'POST', '/v1/subscriptions', {
        customer,
        items: [{ price }],
        default_payment_method: method.id,
        metadata,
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
      const next = new Date(input.now().getTime() + 32 * 24 * 60 * 60 * 1000)
      const declined = declinedRenewals.delete(subscriptionId)
      await input.advanceClock(next)
      if (!input.fake) {
        return
      }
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
      await stripeJson(input, 'POST', `/v1/customers/${customerId}`, {
        invoice_settings: { default_payment_method: 'pm_card_chargeCustomerFail' },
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
      await stripeJson(input, 'POST', `/v1/setup_intents/${setupIntentId}/confirm`, {
        payment_method: await setupPaymentMethod(input, setupIntentId, card?.funding ?? 'credit'),
      }, `${input.runId}:confirm:${setupIntentId}`)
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
      await stripeJson(input, 'POST', `/v1/subscriptions/${subscriptionId}`, {
        default_payment_method: on ? 'pm_card_authenticationRequired' : 'pm_card_visa',
      }, `${input.runId}:card:${subscriptionId}:${on ? '3ds' : 'visa'}`)
    },
    async armRenewalDecline(subscriptionId) {
      declinedRenewals.add(subscriptionId)
      if (input.fake) {
        return
      }
      await stripeJson(input, 'POST', `/v1/subscriptions/${subscriptionId}`, {
        default_payment_method: 'pm_card_chargeCustomerFail',
      }, `${input.runId}:decline:${subscriptionId}`)
    },
    async recoverPastDue(customerId, subscriptionId) {
      if (!input.fake) {
        await stripeJson(input, 'POST', `/v1/subscriptions/${subscriptionId}`, {
          default_payment_method: 'pm_card_visa',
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
  if (funding === 'credit') {
    return 'pm_card_visa'
  }
  const number = funding === 'prepaid' ? cards.prepaid.number : funding === 'insufficient' ? cards.insufficientFunds.number : cards.genericDecline.number
  if (!number) {
    throw new Error('The trial card has no number')
  }
  const method = await stripeJson(input, 'POST', '/v1/payment_methods', {
    type: 'card',
    card: { number, exp_month: 12, exp_year: 2034, cvc: '123' },
  }, `${input.runId}:trial-card:${setupIntentId}:${funding}`)
  return String(method.id)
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
