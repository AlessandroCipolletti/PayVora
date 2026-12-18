import { isPayvoraError, PayvoraError } from '../errors.js'
import type { RequestMetadataTag } from '../config.js'
import { subscriptionPeriodEndUnix } from '../server/modules/period.js'
import type { CheckoutSessionSnapshot, CreatedPrice, PaymentIntentResult, PortalFeatures, SetupIntentCreateInput, SptRecord, StripeInvoice, StripePort, StripeSubscription, StripeTaxId, UpdateSubscriptionInput, UpdateSubscriptionResult, WebhookEndpointList } from './types.js'
import { normalizeAllowedPaymentMethodTypes } from './setup-intent-methods.js'
import { stripeContracts } from '../validation/contracts.js'
import { installStripeChecks } from '../validation/guard.js'
import { isCustomerTaxStatus, metadataWithUntaxed, sumAmountList, untaxedRetryCode, withUntaxedRetry } from './tax.js'
import { isStripeApiVersion, STRIPE_API_VERSION } from './version.js'

export { STRIPE_API_VERSION } from './version.js'

/**
 * Stripe REST adapter. Every request sends Stripe-Version.
 * SPT reads GET /v1/shared_payment/granted_tokens/:id and confirms with payment_method_data[shared_payment_granted_token].
 */
export class RealStripe implements StripePort {
  private readonly options: { secretKey: string; fetchImpl?: typeof fetch; requestMetadataTag?: RequestMetadataTag; apiVersion: string; testMode?: { customerTestClock?: string } }
  private readonly checkoutSessions = new Map<string, { id: string; url: string }>()

  constructor(options: { secretKey: string; fetchImpl?: typeof fetch; requestMetadataTag?: RequestMetadataTag; apiVersion?: string; testMode?: { customerTestClock?: string } }) {
    const apiVersion = options.apiVersion ?? STRIPE_API_VERSION
    if (!isStripeApiVersion(apiVersion)) {
      throw new PayvoraError('INVALID_INPUT', { field: 'stripe.apiVersion' })
    }
    if (options.testMode !== undefined && !options.secretKey.startsWith('sk_test_') && !options.secretKey.startsWith('rk_test_')) {
      throw new PayvoraError('INVALID_INPUT', { field: 'testMode' })
    }
    this.options = { ...options, apiVersion }
    installStripeChecks(this, stripeContracts)
  }

  private tag(body?: Record<string, unknown>): Record<string, unknown> | undefined {
    if (!this.options.requestMetadataTag || !body) {
      return body
    }
    if (typeof body.metadata !== 'object' || body.metadata === null || Array.isArray(body.metadata)) {
      return body
    }
    const extra = typeof this.options.requestMetadataTag === 'function' ? this.options.requestMetadataTag() : this.options.requestMetadataTag
    if (!extra || !Object.keys(extra).length) {
      return body
    }
    return { ...body, metadata: { ...(body.metadata as Record<string, string>), ...extra } }
  }

  private async customerCard(customerId: string): Promise<string | null> {
    const customer = await this.request('GET', `/customers/${customerId}`)
    const configured = customer.invoice_settings?.default_payment_method
    if (typeof configured === 'string' && configured) return configured
    if (configured && typeof configured === 'object' && typeof configured.id === 'string') return configured.id
    const listed = await this.request('GET', `/customers/${customerId}/payment_methods?type=card&limit=1`)
    const id = listed.data?.[0]?.id
    return typeof id === 'string' ? id : null
  }

  private async request(method: string, path: string, body?: Record<string, unknown>, idempotencyKey?: string): Promise<any> {
    const tagged = method === 'GET' ? body : this.tag(body)
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.options.secretKey}`,
      'Stripe-Version': this.options.apiVersion,
    }
    let payload: string | undefined
    if (tagged) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded'
      const params = new URLSearchParams()
      appendForm(params, '', tagged)
      payload = params.toString().replace(/^&/, '')
    }
    if (idempotencyKey) {
      headers['Idempotency-Key'] = idempotencyKey
    }
    const retryable = method === 'GET' || Boolean(idempotencyKey)
    const url = `https://api.stripe.com/v1${path}`
    let lastError = new PayvoraError('STRIPE_ERROR', {}, 'Stripe request failed')
    for (let attempt = 1; attempt <= MAX_STRIPE_ATTEMPTS; attempt += 1) {
      let response: Response
      try {
        response = await (this.options.fetchImpl ?? fetch)(url, { method, headers, body: payload })
      } catch {
        lastError = new PayvoraError('STRIPE_ERROR', {}, 'Stripe request failed')
        if (!retryable || attempt === MAX_STRIPE_ATTEMPTS) {
          throw lastError
        }
        await sleep(backoffMs(attempt))
        continue
      }
      const json = await response.json().catch(() => ({}))
      if (response.ok) {
        return json
      }
      const error = new PayvoraError('STRIPE_ERROR', { status: response.status, type: json?.error?.type, code: json?.error?.code, declineCode: json?.error?.decline_code }, json?.error?.message ?? 'Stripe request failed')
      const retryStatus = response.status === 429 || response.status >= 500
      if (!retryable || !retryStatus || attempt === MAX_STRIPE_ATTEMPTS) {
        throw error
      }
      lastError = error
      await sleep(retryDelayMs(response, attempt))
    }
    throw lastError
  }

  async ensureProduct(input: { name: string; existingId?: string | null; metadata?: Record<string, string>; taxCode?: string }): Promise<{ id: string }> {
    const body = { name: input.name, metadata: input.metadata, ...(input.taxCode ? { tax_code: input.taxCode } : {}) }
    if (input.existingId) {
      const product = await this.request('POST', `/products/${input.existingId}`, body)
      return { id: product.id }
    }
    const product = await this.request('POST', '/products', body)
    return { id: product.id }
  }

  private async reusablePrice(lookupKey: string, productId: string, unitAmount: number, currency: string, interval?: 'day' | 'week' | 'month' | 'year', taxBehavior?: 'inclusive' | 'exclusive'): Promise<CreatedPrice | null> {
    const query = new URLSearchParams({ active: 'true', limit: '1' })
    query.append('lookup_keys[]', lookupKey)
    const listed = await this.request('GET', `/prices?${query.toString()}`)
    const price = listed.data?.[0]
    if (!price) return null
    const product = typeof price.product === 'string' ? price.product : price.product?.id
    const intervalMatches = interval ? price.recurring?.interval === interval : !price.recurring
    const samePrice = product === productId && Number(price.unit_amount) === unitAmount && String(price.currency).toLowerCase() === currency.toLowerCase() && intervalMatches
    if (samePrice && taxBehavior !== undefined && price.tax_behavior !== taxBehavior) {
      await this.deactivatePrice(price.id)
      return null
    }
    if (samePrice) {
      return { id: price.id, unitAmount }
    }
    return null
  }

  async ensureRecurringPrice(input: { productId: string; unitAmount: number; currency: string; interval: 'day' | 'week' | 'month' | 'year'; intervalCount?: number; lookupKey: string; taxBehavior?: 'inclusive' | 'exclusive' }): Promise<CreatedPrice> {
    const existing = await this.reusablePrice(input.lookupKey, input.productId, input.unitAmount, input.currency, input.interval, input.taxBehavior)
    if (existing) return existing
    const price = await this.request('POST', '/prices', {
      product: input.productId,
      unit_amount: input.unitAmount,
      currency: input.currency,
      lookup_key: input.lookupKey,
      transfer_lookup_key: true,
      ...(input.taxBehavior ? { tax_behavior: input.taxBehavior } : {}),
      recurring: { interval: input.interval, interval_count: input.intervalCount ?? 1 },
    })
    return { id: price.id, unitAmount: input.unitAmount }
  }

  async ensureOneTimePrice(input: { productId: string; unitAmount: number; currency: string; lookupKey: string; nickname?: string; taxBehavior?: 'inclusive' | 'exclusive' }): Promise<CreatedPrice> {
    const existing = await this.reusablePrice(input.lookupKey, input.productId, input.unitAmount, input.currency, undefined, input.taxBehavior)
    if (existing) return existing
    const price = await this.request('POST', '/prices', {
      product: input.productId,
      unit_amount: input.unitAmount,
      currency: input.currency,
      lookup_key: input.lookupKey,
      transfer_lookup_key: true,
      nickname: input.nickname,
      ...(input.taxBehavior ? { tax_behavior: input.taxBehavior } : {}),
    })
    return { id: price.id, unitAmount: input.unitAmount }
  }

  async ensureMeter(input: { displayName: string; eventName: string; existingId?: string | null }): Promise<{ id: string; eventName: string }> {
    if (input.existingId) {
      const current = await this.request('GET', `/billing/meters/${input.existingId}`)
      if (current?.id) return { id: current.id, eventName: current.event_name ?? input.eventName }
    }
    const listed = await this.request('GET', `/billing/meters?limit=100`)
    const found = (listed.data ?? []).find((meter: { event_name?: string }) => meter.event_name === input.eventName)
    if (found) return { id: found.id, eventName: input.eventName }
    const created = await this.request('POST', '/billing/meters', {
      display_name: input.displayName,
      event_name: input.eventName,
      default_aggregation: { formula: 'sum' },
      customer_mapping: { type: 'by_id', event_payload_key: 'stripe_customer_id' },
      value_settings: { event_payload_key: 'value' },
    })
    return { id: created.id, eventName: input.eventName }
  }

  async ensureMeteredRecurringPrice(input: { productId: string; unitAmount: number; currency: string; interval: 'day' | 'week' | 'month' | 'year'; intervalCount?: number; meterId: string; lookupKey: string; taxBehavior?: 'inclusive' | 'exclusive' }): Promise<CreatedPrice> {
    const existing = await this.reusablePrice(input.lookupKey, input.productId, input.unitAmount, input.currency, input.interval, input.taxBehavior)
    if (existing) return existing
    const price = await this.request('POST', '/prices', {
      product: input.productId,
      unit_amount: input.unitAmount,
      currency: input.currency,
      lookup_key: input.lookupKey,
      transfer_lookup_key: true,
      ...(input.taxBehavior ? { tax_behavior: input.taxBehavior } : {}),
      recurring: { interval: input.interval, interval_count: input.intervalCount ?? 1, usage_type: 'metered', meter: input.meterId },
    })
    return { id: price.id, unitAmount: input.unitAmount }
  }

  async createSendInvoiceSubscription(input: {
    customerId: string
    priceId: string
    meteredPriceId?: string
    daysUntilDue: number
    customFields?: Array<{ name: string; value: string }>
    cancelAt?: number
    metadata: Record<string, string>
    billingThresholdMinor?: number | null
    sendInvoiceEmail?: boolean
    automaticTax?: boolean
    automaticTaxFallback?: boolean
    idempotencyKey?: string
  }): Promise<{ subscriptionId: string; invoiceId: string; hostedInvoiceUrl: string; untaxedCode?: string }> {
    const items = input.meteredPriceId ? [{ price: input.priceId }, { price: input.meteredPriceId }] : [{ price: input.priceId }]
    const attempt = await withUntaxedRetry({ automaticTax: Boolean(input.automaticTax), fallback: Boolean(input.automaticTaxFallback), idempotencyKey: input.idempotencyKey ?? `send-invoice:${input.customerId}:${input.priceId}` }, async (automaticTax, key, untaxedCode) => {
      const subscriptionData: Record<string, unknown> = {
        customer: input.customerId,
        items,
        collection_method: 'send_invoice',
        days_until_due: input.daysUntilDue,
        payment_behavior: 'allow_incomplete',
        cancel_at: input.cancelAt,
        metadata: metadataWithUntaxed(input.metadata, untaxedCode),
        expand: ['latest_invoice'],
      }
      if (input.billingThresholdMinor && input.billingThresholdMinor > 0) subscriptionData.billing_thresholds = { amount_gte: input.billingThresholdMinor }
      if (automaticTax) {
        subscriptionData.automatic_tax = { enabled: true }
      }
      return this.request('POST', '/subscriptions', subscriptionData, input.idempotencyKey ? key : undefined)
    })
    const subscription = attempt.value
    const invoice = subscription.latest_invoice
    const invoiceId = typeof invoice === 'string' ? invoice : invoice?.id
    if (input.customFields?.length && invoiceId) await this.request('POST', `/invoices/${invoiceId}`, { custom_fields: input.customFields })
    if (input.sendInvoiceEmail && invoiceId) await this.request('POST', `/invoices/${invoiceId}/send`)
    const fresh = invoiceId ? await this.request('GET', `/invoices/${invoiceId}`) : {}
    return { subscriptionId: subscription.id, invoiceId: invoiceId ?? '', hostedInvoiceUrl: fresh.hosted_invoice_url ?? '', untaxedCode: attempt.untaxedCode }
  }

  async chargeSubscriptionAutomatically(input: { subscriptionId: string; paymentMethodId: string }): Promise<void> {
    const current = await this.retrieveSubscription(input.subscriptionId)
    const body: Record<string, unknown> = { collection_method: 'charge_automatically', default_payment_method: input.paymentMethodId }
    if (current.automaticTax) {
      body.automatic_tax = { enabled: true }
    }
    await this.request('POST', `/subscriptions/${input.subscriptionId}`, body)
  }

  async recordMeterEvent(input: { eventName: string; customerId: string; value: number; identifier: string; timestamp?: number }): Promise<{ identifier: string }> {
    try {
      await this.request('POST', '/billing/meter_events', {
        event_name: input.eventName,
        identifier: input.identifier,
        timestamp: input.timestamp,
        payload: { stripe_customer_id: input.customerId, value: String(input.value) },
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      if (!/already exists with identifier/i.test(message)) throw error
    }
    return { identifier: input.identifier }
  }

  async deactivatePrice(priceId: string): Promise<void> {
    await this.request('POST', `/prices/${priceId}`, { active: false })
  }

  async createCustomer(input: { accountId: string; email?: string; name?: string }): Promise<{ id: string }> {
    const customer = await this.request('POST', '/customers', {
      email: input.email,
      name: input.name,
      metadata: { account_id: input.accountId },
      ...(this.options.testMode?.customerTestClock ? { test_clock: this.options.testMode.customerTestClock } : {}),
    })
    return { id: customer.id }
  }

  async updateCustomer(input: { customerId: string; email?: string; name?: string }): Promise<{ id: string }> {
    const customer = await this.request('POST', `/customers/${input.customerId}`, { email: input.email, name: input.name })
    return { id: customer.id }
  }

  private async recoverCheckoutSession(customerId: string, metadata: Record<string, string>): Promise<{ id: string; url: string } | null> {
    const open = await this.listOpenCheckoutSessions(customerId)
    for (const item of open) {
      const session = await this.request('GET', `/checkout/sessions/${item.id}`)
      const orderId = session.metadata?.orderId ?? session.client_reference_id
      if (metadata.orderId && orderId === metadata.orderId && typeof session.id === 'string' && typeof session.url === 'string') {
        return { id: session.id, url: session.url }
      }
    }
    return null
  }

  async listOpenCheckoutSessions(customerId: string): Promise<Array<{ id: string; mode: string; status: string }>> {
    const query = new URLSearchParams({ customer: customerId, status: 'open', limit: '100' })
    const listed = await this.request('GET', `/checkout/sessions?${query.toString()}`)
    return (listed.data ?? []).map((session: { id: string; mode?: string; status?: string }) => ({ id: session.id, mode: session.mode ?? '', status: session.status ?? 'open' }))
  }

  async listActiveSubscriptions(customerId: string): Promise<Array<{ id: string }>> {
    const query = new URLSearchParams({ customer: customerId, status: 'active', limit: '100' })
    const listed = await this.request('GET', `/subscriptions?${query.toString()}`)
    return (listed.data ?? []).map((subscription: { id: string }) => ({ id: subscription.id }))
  }

  async createCheckoutSession(input: {
    mode: 'subscription' | 'payment'
    customerId?: string
    priceId: string
    quantity?: number
    successUrl: string
    cancelUrl: string
    metadata: Record<string, string>
    subscriptionMetadata?: Record<string, string>
    promotionCodeId?: string
    allowPromotionCodes?: boolean
    automaticTax?: boolean
    automaticTaxFallback?: boolean
    billingAddressCollection?: 'auto' | 'required'
    collectTaxIds?: boolean
    additionalPriceId?: string
    billingThresholdMinor?: number | null
    trialPeriodDays?: number
    additionalLineItems?: Array<{ priceId: string; quantity?: number }>
    idempotencyKey: string
  }): Promise<{ id: string; url: string; untaxedCode?: string }> {
    if (input.promotionCodeId && input.allowPromotionCodes) throw new PayvoraError('INVALID_INPUT', { field: 'allowPromotionCodes' })
    const cached = this.checkoutSessions.get(input.idempotencyKey)
    if (cached) return cached
    const attempt = await withUntaxedRetry({ automaticTax: Boolean(input.automaticTax), fallback: Boolean(input.automaticTaxFallback), idempotencyKey: input.idempotencyKey }, async (automaticTax, key, untaxedCode) => {
      const metadata = metadataWithUntaxed(input.metadata, untaxedCode)
      const body: Record<string, unknown> = {
        mode: input.mode,
        customer: input.customerId,
        success_url: input.successUrl,
        cancel_url: input.cancelUrl,
        client_reference_id: input.metadata.accountId ?? input.metadata.orderId,
        metadata,
        line_items: [
          { price: input.priceId, quantity: input.quantity ?? 1 },
          ...(input.additionalPriceId ? [{ price: input.additionalPriceId }] : []),
          ...(input.additionalLineItems ?? []).map((item) => ({ price: item.priceId, quantity: item.quantity ?? 1 })),
        ],
        billing_address_collection: input.billingAddressCollection ?? 'required',
        tax_id_collection: { enabled: input.collectTaxIds !== false, required: 'never' },
      }
      if (input.customerId) {
        body.customer_update = { name: 'auto', address: 'auto' }
      }
        if (input.mode === 'subscription') {
        body.payment_method_collection = 'always'
        const subscriptionData: Record<string, unknown> = { metadata: metadataWithUntaxed(input.subscriptionMetadata ?? input.metadata, untaxedCode) }
        // Checkout subscription_data does not accept billing_thresholds on this API version.
        // The threshold is applied on the subscription after checkout completes.
        if (input.trialPeriodDays) subscriptionData.trial_period_days = input.trialPeriodDays
        body.subscription_data = subscriptionData
      }
      if (input.promotionCodeId) body.discounts = [{ promotion_code: input.promotionCodeId }]
      if (input.allowPromotionCodes) body.allow_promotion_codes = true
      if (automaticTax) {
        body.automatic_tax = { enabled: true }
      }
            const session = await this.request('POST', '/checkout/sessions', body, key).catch(async (error: unknown) => {
              const message = error instanceof Error ? error.message : ''
              if (!input.customerId || !/same parameters they were first used with/i.test(message)) {
                throw error
              }
              const recovered = await this.recoverCheckoutSession(input.customerId, metadata)
              if (!recovered) {
                throw error
              }
              return recovered
            })
            return { id: session.id as string, url: session.url as string }
    })
    const session = { ...attempt.value, untaxedCode: attempt.untaxedCode }
    this.checkoutSessions.set(input.idempotencyKey, { id: session.id, url: session.url })
    return session
  }

  async expireCheckoutSession(sessionId: string): Promise<void> {
    await this.request('POST', `/checkout/sessions/${sessionId}/expire`)
  }

  async retrieveCheckoutSession(sessionId: string): Promise<CheckoutSessionSnapshot> {
    return this.request('GET', `/checkout/sessions/${sessionId}`)
  }

  async createPortalSession(input: { customerId: string; returnUrl: string; configurationId?: string; features?: PortalFeatures }): Promise<{ url: string; configurationId?: string }> {
    let configurationId = input.configurationId
    if (!configurationId && input.features) {
      const features = input.features
      const configuration = await this.request('POST', '/billing_portal/configurations', {
        features: {
          subscription_cancel: { enabled: features.allowCancel !== false },
          subscription_update: { enabled: features.allowPlanSwitch === true },
          payment_method_update: { enabled: features.allowPaymentMethodUpdate !== false },
          invoice_history: { enabled: features.allowInvoiceHistory !== false },
          customer_update: { enabled: features.allowCustomerUpdate === true, allowed_updates: features.allowCustomerUpdate ? ['email', 'address'] : [] },
        },
      })
      configurationId = configuration.id
    }
    const session = await this.request('POST', '/billing_portal/sessions', { customer: input.customerId, return_url: input.returnUrl, configuration: configurationId })
    return { url: session.url, configurationId }
  }

  async retrieveSubscription(subscriptionId: string): Promise<StripeSubscription> {
    return mapSubscription(await this.request('GET', `/subscriptions/${subscriptionId}`), '')
  }

  async retrievePrice(priceId: string): Promise<{ id: string; taxBehavior: string; lookupKey: string | null }> {
    const price = await this.request('GET', `/prices/${priceId}`)
    return { id: String(price.id), taxBehavior: String(price.tax_behavior ?? 'unspecified'), lookupKey: typeof price.lookup_key === 'string' ? price.lookup_key : null }
  }

  async enableSubscriptionAutomaticTax(subscriptionId: string): Promise<StripeSubscription> {
    const updated = await this.request('POST', `/subscriptions/${subscriptionId}`, { automatic_tax: { enabled: true } })
    const customer = typeof updated.customer === 'string' ? updated.customer : ''
    return mapSubscription(updated, customer)
  }

  async retrieveTaxSettings(): Promise<{ status: string; headOfficePresent: boolean }> {
    const settings = await this.request('GET', '/tax/settings')
    const address = settings.head_office?.address
    const headOfficePresent = Boolean(address && (address.country || address.line1 || address.postal_code))
    return { status: String(settings.status ?? 'pending'), headOfficePresent }
  }

  async listTaxRegistrations(): Promise<Array<{ id: string; status: string }>> {
    const listed = await this.request('GET', '/tax/registrations?limit=100')
    return (listed.data ?? []).map((row: { id?: string; status?: string }) => ({ id: String(row.id ?? ''), status: String(row.status ?? 'active') }))
  }

  async updateSubscription(input: UpdateSubscriptionInput): Promise<UpdateSubscriptionResult> {
    const current = await this.retrieveSubscription(input.subscriptionId)
    const body: Record<string, unknown> = {
      proration_behavior: input.prorationBehavior ?? 'none',
      metadata: input.metadata,
      cancel_at_period_end: input.cancelAtPeriodEnd,
    }
    if (current.automaticTax) {
      body.automatic_tax = { enabled: true }
    }
    if (input.billingCycleAnchor === 'now') body.billing_cycle_anchor = { type: 'now' }
    if (input.paymentBehavior) body.payment_behavior = input.paymentBehavior
    if (input.couponId) body.discounts = [{ coupon: input.couponId }]
    if (input.pauseCollection) body.pause_collection = { behavior: 'void', resumes_at: input.pauseCollection.resumesAt }
    if (input.pauseCollection === null) body.pause_collection = ''
    if (input.priceId || input.meteredPriceId || input.quantity) {
      const licensedId = input.priceId ?? current.items.data[0]?.price.id
      const licensedItem = current.items.data.find((item) => item.price.id === licensedId) ?? current.items.data[0]
      const items: Array<Record<string, unknown>> = []
      if (licensedId) items.push({ id: licensedItem?.id, price: input.priceId ? licensedId : undefined, quantity: input.quantity })
      if (input.meteredPriceId) {
        const existing = current.items.data.find((item) => item.price.id === input.meteredPriceId)
        items.push(existing?.id ? { id: existing.id, price: input.meteredPriceId } : { price: input.meteredPriceId })
      }
      if (input.priceId) {
        for (const item of current.items.data) {
          if (!item.id || item.id === licensedItem?.id || item.price.id === input.meteredPriceId) continue
          items.push({ id: item.id, deleted: true })
        }
      }
      body.items = items
    }
    if (input.billingThresholdMinor && input.billingThresholdMinor > 0) body.billing_thresholds = { amount_gte: input.billingThresholdMinor }
    let subscription: any
    try {
      subscription = await this.request('POST', `/subscriptions/${input.subscriptionId}`, { ...body, expand: ['latest_invoice'] })
    } catch (error) {
      if ((input.priceId || input.billingCycleAnchor === 'now') && input.paymentBehavior !== 'pending_if_incomplete' && isAuthenticationRequired(error)) {
        subscription = await this.request('POST', `/subscriptions/${input.subscriptionId}`, { ...body, payment_behavior: 'default_incomplete', expand: ['latest_invoice.confirmation_secret', 'latest_invoice.payments'] })
        const invoice = typeof subscription.latest_invoice === 'string' ? await this.request('GET', `/invoices/${subscription.latest_invoice}`) : subscription.latest_invoice
        const intent = paymentIntentFromInvoice(invoice)
        return {
          subscription: mapSubscription(subscription, ''),
          requiresAction: {
            clientSecret: intent?.clientSecret ?? '',
            paymentIntentId: intent?.id ?? '',
            invoiceId: invoice?.id ?? '',
          },
        }
      }
      throw error
    }
    if (subscription.status === 'past_due') {
      const method = mapPaymentMethodId(subscription.default_payment_method) ?? current.default_payment_method
      if (method) {
        try {
          const listed = await this.request('GET', `/invoices?${new URLSearchParams({ subscription: input.subscriptionId, status: 'open', limit: '1' }).toString()}`)
          const open = listed.data?.[0]
          if (open?.id) {
            await this.request('POST', `/invoices/${open.id}/pay`, { payment_method: method })
            subscription = await this.request('GET', `/subscriptions/${input.subscriptionId}?expand[]=latest_invoice`)
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : ''
          if (!isAuthenticationRequired(error) && !/declin|insufficient funds/i.test(message)) throw error
        }
      }
    }
    let invoice = subscription.latest_invoice
    if (typeof invoice === 'string') invoice = await this.request('GET', `/invoices/${invoice}`)
    if (input.metadata?.payvora_early_renewal === '1') {
      invoice = await this.payFullPeriod(current, input.subscriptionId)
    }
    const invoiceEvent = invoice && (input.priceId || input.billingCycleAnchor)
      ? {
          id: `evt_local_${invoice.id ?? invoice}`,
          type: 'invoice.paid',
          data: { object: { ...invoice, metadata: { ...(invoice.metadata ?? {}), payvora_credit_grant: input.creditGrant ?? 'none' } } },
        }
      : undefined
    return { subscription: mapSubscription(subscription, ''), invoiceEvent }
  }

  private async payFullPeriod(current: StripeSubscription, subscriptionId: string): Promise<Record<string, any>> {
    const item = current.items.data[0]
    let unit = Number(item?.price?.unit_amount ?? 0)
    let currency = item?.price?.currency ?? 'usd'
    if (item?.price?.id && (!unit || !item.price.currency)) {
      const price = await this.request('GET', `/prices/${item.price.id}`)
      unit = Number(price.unit_amount ?? unit)
      currency = String(price.currency ?? currency)
    }
    const amount = unit * Number(item?.quantity ?? 1)
    if (amount <= 0) {
      const latest = await this.request('GET', `/subscriptions/${subscriptionId}?expand[]=latest_invoice`)
      return typeof latest.latest_invoice === 'string' ? await this.request('GET', `/invoices/${latest.latest_invoice}`) : latest.latest_invoice
    }
    await this.request('POST', '/invoiceitems', {
      customer: current.customer,
      subscription: subscriptionId,
      amount,
      currency,
      description: 'Early renewal',
    })
    const created = await this.request('POST', '/invoices', {
      customer: current.customer,
      pending_invoice_items_behavior: 'include',
      auto_advance: true,
    })
    const paid = await this.request('POST', `/invoices/${created.id}/pay`, {})
    return {
      ...paid,
      subscription: subscriptionId,
      parent: { subscription_details: { subscription: subscriptionId, metadata: current.metadata } },
    }
  }

  async addSubscriptionItem(input: { subscriptionId: string; priceId: string; quantity: number; prorationBehavior?: 'none' | 'create_prorations' | 'always_invoice' }): Promise<{ id: string }> {
    const item = await this.request('POST', '/subscription_items', {
      subscription: input.subscriptionId,
      price: input.priceId,
      quantity: input.quantity,
      proration_behavior: input.prorationBehavior ?? 'none',
    })
    return { id: item.id }
  }

  async updateSubscriptionItem(input: { itemId: string; quantity: number; prorationBehavior?: 'none' | 'create_prorations' | 'always_invoice' }): Promise<{ id: string }> {
    const item = await this.request('POST', `/subscription_items/${input.itemId}`, {
      quantity: input.quantity,
      proration_behavior: input.prorationBehavior ?? 'none',
    })
    return { id: item.id }
  }

  async deleteSubscriptionItem(input: { itemId: string; prorationBehavior?: 'none' | 'create_prorations' | 'always_invoice' }): Promise<{ id: string }> {
    const item = await this.request('DELETE', `/subscription_items/${input.itemId}`, { proration_behavior: input.prorationBehavior ?? 'none' })
    return { id: item.id ?? input.itemId }
  }

  async cancelSubscription(input: { subscriptionId: string; invoiceNow?: boolean }): Promise<StripeSubscription> {
    const query = new URLSearchParams()
    query.set('invoice_now', input.invoiceNow ? 'true' : 'false')
    query.set('prorate', input.invoiceNow ? 'true' : 'false')
    return mapSubscription(await this.request('DELETE', `/subscriptions/${input.subscriptionId}?${query.toString()}`), '')
  }

  async previewUpcomingInvoice(input: { subscriptionId: string; priceId: string; prorationBehavior?: 'none' | 'create_prorations' | 'always_invoice'; billingCycleAnchor?: 'now' }): Promise<{ amountDue: number; currency: string; subtotal: number; discount: number; tax: number; total: number }> {
    const current = await this.retrieveSubscription(input.subscriptionId)
    const preview = await this.request('POST', '/invoices/create_preview', {
      subscription: input.subscriptionId,
      subscription_details: {
        proration_behavior: input.prorationBehavior ?? 'none',
        billing_cycle_anchor: input.billingCycleAnchor === 'now' ? { type: 'now' } : undefined,
        items: [{ id: current.items.data[0]?.id, price: input.priceId }],
      },
    })
    const amountDue = Number(preview.amount_due ?? 0)
    return {
      amountDue,
      currency: String(preview.currency ?? ''),
      subtotal: Number(preview.subtotal ?? 0),
      discount: sumAmountList(preview.total_discount_amounts),
      tax: sumAmountList(preview.total_taxes),
      total: Number(preview.total ?? amountDue),
    }
  }

  private async discardDraftInvoice(invoiceId: string): Promise<void> {
    try {
      await this.request('DELETE', `/invoices/${invoiceId}`)
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      if (!/cannot be deleted/i.test(message)) throw error
      await this.request('POST', `/invoices/${invoiceId}/finalize`, { auto_advance: false })
      await this.request('POST', `/invoices/${invoiceId}/void`, {})
    }
  }

  async voidOpenInvoices(subscriptionId: string): Promise<string[]> {
    const voided: string[] = []
    for (const status of ['open', 'draft']) {
      const listed = await this.request('GET', `/invoices?${new URLSearchParams({ subscription: subscriptionId, status, limit: '100' }).toString()}`)
      for (const invoice of listed.data ?? []) {
        if (status === 'open') await this.request('POST', `/invoices/${invoice.id}/void`, {})
        else await this.discardDraftInvoice(invoice.id)
        voided.push(invoice.id)
      }
    }
    return voided
  }

  async listPastDueSubscriptions(customerId: string): Promise<Array<{ id: string }>> {
    const query = new URLSearchParams({ customer: customerId, status: 'past_due', limit: '100' })
    const listed = await this.request('GET', `/subscriptions?${query.toString()}`)
    return (listed.data ?? []).map((subscription: { id: string }) => ({ id: subscription.id }))
  }

  async payLatestOpenInvoice(input: { customerId: string; subscriptionId: string }): Promise<{ invoiceId: string | null; paid: boolean }> {
    const query = new URLSearchParams({ customer: input.customerId, subscription: input.subscriptionId, status: 'open', limit: '1' })
    const listed = await this.request('GET', `/invoices?${query.toString()}`)
    const invoice = listed.data?.[0]
    if (!invoice?.id) return { invoiceId: null, paid: false }
    const paid = await this.request('POST', `/invoices/${invoice.id}/pay`, {})
    return { invoiceId: paid.id ?? invoice.id, paid: paid.status === 'paid' }
  }

  async payOffSession(input: { customerId: string; priceId: string; quantity: number; metadata: Record<string, string>; idempotencyKey: string; automaticTax?: boolean; automaticTaxFallback?: boolean }): Promise<{ status: 'paid' | 'failed'; invoiceId: string; amountCents: number; untaxedCode?: string }> {
    let invoiceItemId: string | null = null
    let invoiceId: string | null = null
    try {
      const item = await this.request('POST', '/invoiceitems', { customer: input.customerId, pricing: { price: input.priceId }, quantity: input.quantity, metadata: input.metadata }, `${input.idempotencyKey}:item`)
      invoiceItemId = item.id ?? null
      const invoice = await this.request('POST', '/invoices', {
        customer: input.customerId,
        collection_method: 'charge_automatically',
        pending_invoice_items_behavior: 'include',
        auto_advance: true,
        metadata: input.metadata,
        ...(input.automaticTax ? { automatic_tax: { enabled: true } } : {}),
      }, `${input.idempotencyKey}:invoice`)
      invoiceId = invoice.id
      const paymentMethod = await this.customerCard(input.customerId)
      const paid = await this.request('POST', `/invoices/${invoice.id}/pay`, paymentMethod ? { payment_method: paymentMethod } : {}, `${input.idempotencyKey}:pay`)
      const recorded = Number(paid.amount_paid ?? paid.total ?? 0)
      const amountCents = recorded > 0 ? recorded : Number((await this.request('GET', `/invoices/${paid.id ?? invoice.id}`)).amount_paid ?? 0)
      if (paid.status !== 'paid') {
        await this.cleanupOffSession(invoiceId, invoiceItemId)
        return { status: 'failed', invoiceId: paid.id, amountCents }
      }
      return { status: 'paid' as const, invoiceId: paid.id as string, amountCents }
    } catch (error) {
      await this.cleanupOffSession(invoiceId, invoiceItemId)
      const retry = untaxedRetryCode(error, Boolean(input.automaticTax && input.automaticTaxFallback))
      if (retry) {
        const paid = await this.payOffSession({ ...input, metadata: metadataWithUntaxed(input.metadata, retry), automaticTax: false, automaticTaxFallback: false, idempotencyKey: `${input.idempotencyKey}:notax` })
        return { ...paid, untaxedCode: paid.status === 'paid' ? retry : undefined }
      }
      const code = isPayvoraError(error) && error.code === 'STRIPE_ERROR' ? error.details.code : undefined
      if (input.automaticTax && (code === 'customer_tax_location_invalid' || code === 'invalid_tax_location' || code === 'stripe_tax_inactive')) {
        throw new PayvoraError('TAX_CALCULATION_FAILED', { type: isPayvoraError(error) ? error.details.type : undefined, code }, error instanceof Error ? error.message : 'Stripe could not calculate tax.')
      }
      if (typeof code === 'string' && code.includes('tax')) {
        throw error
      }
      if (invoiceId) return { status: 'failed', invoiceId, amountCents: 0 }
      throw error
    }
  }

  private async cleanupOffSession(invoiceId: string | null, invoiceItemId: string | null): Promise<void> {
    if (invoiceId) {
      try {
        await this.request('POST', `/invoices/${invoiceId}/void`, {})
      } catch {
        try {
          await this.request('DELETE', `/invoices/${invoiceId}`)
        } catch {
          // The invoice may already be void or paid.
        }
      }
      return
    }
    if (!invoiceItemId) return
    try {
      await this.request('DELETE', `/invoiceitems/${invoiceItemId}`)
    } catch {
      // The invoice item may already be attached or deleted.
    }
  }

  async createCoupon(input: { percentOff?: number; amountOffCents?: number; currency?: string; duration: 'once' | 'repeating' | 'forever'; durationInMonths?: number }): Promise<{ id: string }> {
    const coupon = await this.request('POST', '/coupons', {
      percent_off: input.percentOff,
      amount_off: input.amountOffCents,
      currency: input.currency,
      duration: input.duration,
      duration_in_months: input.duration === 'repeating' ? input.durationInMonths : undefined,
    })
    return { id: coupon.id }
  }

  async createPromotionCode(input: { couponId: string; code: string }): Promise<{ id: string; code: string }> {
    const promo = await this.request('POST', '/promotion_codes', { promotion: { type: 'coupon', coupon: input.couponId }, code: input.code })
    return { id: promo.id, code: promo.code }
  }

  async deactivatePromotionCode(promotionCodeId: string): Promise<void> {
    await this.request('POST', `/promotion_codes/${promotionCodeId}`, { active: false })
  }

  async createSubscriptionSchedule(input: { subscriptionId: string; currentPriceId: string; nextPriceId: string; currentPeriodEnd: number }): Promise<{ id: string }> {
    const current = await this.retrieveSubscription(input.subscriptionId)
    const created = await this.request('POST', '/subscription_schedules', { from_subscription: input.subscriptionId })
    const start = created.current_phase?.start_date ?? created.phases?.[0]?.start_date
    const tax = current.automaticTax ? { automatic_tax: { enabled: true } } : {}
    const updated = await this.request('POST', `/subscription_schedules/${created.id}`, {
      end_behavior: 'release',
      phases: [
        { items: [{ price: input.currentPriceId, quantity: 1 }], start_date: start, end_date: input.currentPeriodEnd, ...tax },
        { items: [{ price: input.nextPriceId, quantity: 1 }], ...tax },
      ],
    })
    return { id: updated.id }
  }

  async releaseSubscriptionSchedule(scheduleId: string): Promise<void> {
    await this.request('POST', `/subscription_schedules/${scheduleId}/release`, {})
  }

  async verifySpt(token: string): Promise<SptRecord> {
    const body = await this.request('GET', `/shared_payment/granted_tokens/${encodeURIComponent(token)}`)
    const limits = body.usage_limits ?? {}
    const amountCap = Number(limits.max_amount ?? body.max_amount ?? body.amount)
    const currencyValue = limits.currency ?? body.currency
    const currency = typeof currencyValue === 'string' ? currencyValue.toLowerCase() : ''
    if (!Number.isFinite(amountCap) || amountCap < 0 || !currency) {
      throw new PayvoraError('TOKEN_INVALID')
    }
    const expiresAtRaw = limits.expires_at ?? body.expires_at
    const expiresAt = expiresAtRaw == null ? null : new Date(Number(expiresAtRaw) * 1000).toISOString()
    const reason = typeof body.deactivated_reason === 'string' ? body.deactivated_reason : ''
    if (reason === 'expired' || (expiresAt && Date.parse(expiresAt) <= Date.now())) {
      throw new PayvoraError('TOKEN_EXPIRED')
    }
    const used = body.deactivated_at != null || reason === 'consumed' || reason === 'resolved' || reason === 'revoked' || Boolean(body.used) || body.status === 'used' || body.status === 'consumed'
    if (used) {
      throw new PayvoraError('TOKEN_INVALID', { reason: 'used' })
    }
    const profileId = String(body.agent_details?.network_business_profile ?? body.business_profile ?? body.profile ?? '')
    if (!profileId) {
      throw new PayvoraError('TOKEN_INVALID', { reason: 'profile' })
    }
    return { token, amountCap, currency, profileId, expiresAt, used: false }
  }

  async retrievePaymentIntent(paymentIntentId: string): Promise<PaymentIntentResult> {
    const intent = await this.request('GET', `/payment_intents/${encodeURIComponent(paymentIntentId)}`)
    const amount = Number(intent.amount)
    return { id: intent.id, status: mapIntentStatus(intent.status), amount: Number.isFinite(amount) ? amount : 0, currency: String(intent.currency ?? '') }
  }

  async confirmSptPayment(input: { token: string; amount: number; currency: string; idempotencyKey: string; metadata: Record<string, string> }): Promise<PaymentIntentResult> {
    const record = await this.verifySpt(input.token)
    if (record.currency !== input.currency.toLowerCase()) throw new PayvoraError('TOKEN_INVALID', { reason: 'currency' })
    if (record.amountCap < input.amount) throw new PayvoraError('SPT_AMOUNT_EXCEEDED')
    if (input.metadata.profileId && record.profileId !== input.metadata.profileId) throw new PayvoraError('TOKEN_INVALID', { reason: 'profile' })
    const intent = await this.request('POST', '/payment_intents', {
      amount: input.amount,
      currency: input.currency,
      confirm: true,
      metadata: input.metadata,
      payment_method_data: { shared_payment_granted_token: input.token },
    }, input.idempotencyKey)
    return { id: intent.id, status: mapIntentStatus(intent.status), amount: intent.amount, currency: intent.currency }
  }

  async createSubscriptionFromCharge(input: { customerId: string; priceId: string; metadata: Record<string, string>; trialEnd?: number; automaticTax?: boolean; automaticTaxFallback?: boolean; idempotencyKey?: string }): Promise<StripeSubscription & { untaxedCode?: string }> {
    const attempt = await withUntaxedRetry({ automaticTax: Boolean(input.automaticTax), fallback: Boolean(input.automaticTaxFallback), idempotencyKey: input.idempotencyKey ?? `subscription-from-charge:${input.customerId}:${input.priceId}` }, async (automaticTax, key, untaxedCode) => {
      const body: Record<string, unknown> = {
        customer: input.customerId,
        items: [{ price: input.priceId }],
        metadata: metadataWithUntaxed(input.metadata, untaxedCode),
        proration_behavior: 'none',
      }
      if (input.trialEnd) body.trial_end = input.trialEnd
      if (automaticTax) {
        body.automatic_tax = { enabled: true }
      }
      return this.request('POST', '/subscriptions', body, input.idempotencyKey ? key : undefined)
    })
    return { ...mapSubscription(attempt.value, input.customerId), untaxedCode: attempt.untaxedCode }
  }

  async refundPayment(input: { paymentIntentId?: string; chargeId?: string; amount?: number; reason?: string; idempotencyKey: string }): Promise<{ id: string; status: string; amount: number; taxMinor?: number | null }> {
    const reason = input.reason === 'duplicate' || input.reason === 'fraudulent' || input.reason === 'requested_by_customer' ? input.reason : undefined
    const refund = await this.request('POST', '/refunds', {
      ...(input.paymentIntentId ? { payment_intent: input.paymentIntentId } : { charge: input.chargeId }),
      amount: input.amount,
      ...(reason ? { reason } : {}),
    }, input.idempotencyKey)
    return { id: refund.id, status: refund.status, amount: refund.amount, taxMinor: stripeTaxMinor(refund) }
  }

  async createCreditNote(input: { invoiceId: string; refundId: string; amount: number }): Promise<{ id: string; taxMinor: number | null }> {
    const note = await this.request('POST', '/credit_notes', {
      invoice: input.invoiceId,
      refunds: [{ refund: input.refundId }],
      lines: [{ type: 'custom_line_item', description: 'Refund', quantity: 1, unit_amount: input.amount }],
    })
    return { id: note.id, taxMinor: stripeTaxMinor(note) }
  }

  async listInvoices(input: { customerId: string; status?: string; limit?: number }): Promise<StripeInvoice[]> {
    const query = new URLSearchParams({ customer: input.customerId, limit: String(input.limit ?? 10) })
    if (input.status) query.set('status', input.status)
    const listed = await this.request('GET', `/invoices?${query.toString()}`)
    return (listed.data ?? []).map((invoice: Record<string, any>) => mapInvoice(invoice))
  }

  async retrieveInvoice(invoiceId: string): Promise<StripeInvoice> {
    const query = new URLSearchParams()
    query.append('expand[]', 'payments.data.payment.payment_intent')
    const invoice = mapInvoice(await this.request('GET', `/invoices/${invoiceId}?${query.toString()}`))
    if (invoice.paymentMethodId && !invoice.paymentMethodType) {
      const method = await this.request('GET', `/payment_methods/${invoice.paymentMethodId}`)
      invoice.paymentMethodType = typeof method.type === 'string' ? method.type : null
    }
    return invoice
  }

  async listTaxIds(customerId: string): Promise<StripeTaxId[]> {
    const listed = await this.request('GET', `/customers/${customerId}/tax_ids`)
    return (listed.data ?? []).map((taxId: Record<string, any>) => mapTaxId(taxId, customerId))
  }

  async createTaxId(input: { customerId: string; type: string; value: string }): Promise<StripeTaxId> {
    const created = await this.request('POST', `/customers/${input.customerId}/tax_ids`, { type: input.type, value: input.value })
    return mapTaxId(created, input.customerId)
  }

  async deleteTaxId(input: { customerId: string; taxId: string }): Promise<void> {
    await this.request('DELETE', `/customers/${input.customerId}/tax_ids/${input.taxId}`)
  }

  async createSetupIntent(input: SetupIntentCreateInput) {
    // Omit allowedPaymentMethodTypes to follow the Dashboard via automatic_payment_methods.
    // payment_method_types is rejected by the pinned Stripe API. A host list uses allowed_payment_method_types.
    const allowedPaymentMethodTypes = normalizeAllowedPaymentMethodTypes(input.allowedPaymentMethodTypes)
    const body: Record<string, unknown> = {
      customer: input.customerId,
      usage: 'off_session',
      metadata: input.metadata,
    }
    if (allowedPaymentMethodTypes) {
      body.allowed_payment_method_types = allowedPaymentMethodTypes
    } else {
      body.automatic_payment_methods = { enabled: true, allow_redirects: 'never' }
    }
    if (!allowedPaymentMethodTypes || allowedPaymentMethodTypes.includes('card')) {
      body.payment_method_options = { card: { request_three_d_secure: input.requestThreeDSecure ?? 'automatic' } }
    }
    return mapSetupIntent(await this.request('POST', '/setup_intents', body))
  }

  async retrieveSetupIntent(setupIntentId: string) {
    return mapSetupIntent(await this.request('GET', `/setup_intents/${setupIntentId}`))
  }

  async cancelSetupIntent(setupIntentId: string): Promise<void> {
    await this.request('POST', `/setup_intents/${setupIntentId}/cancel`)
  }

  async retrievePaymentMethod(paymentMethodId: string) {
    const method = await this.request('GET', `/payment_methods/${paymentMethodId}`)
    return {
      id: method.id as string,
      customerId: typeof method.customer === 'string' ? method.customer : method.customer?.id ?? null,
      fingerprint: method.card?.fingerprint ?? null,
      funding: method.card?.funding ?? null,
    }
  }

  async retrieveCustomerTax(customerId: string): Promise<{ status: 'supported' | 'unrecognized_location' | 'not_collecting' | 'failed' }> {
    const customer = await this.request('GET', `/customers/${encodeURIComponent(customerId)}?expand[]=tax`)
    if (isCustomerTaxStatus(customer.tax?.automatic_tax)) {
      return { status: customer.tax.automatic_tax }
    }
    return { status: 'supported' }
  }

  async createSubscriptionOffSession(input: { customerId: string; priceId: string; paymentMethodId: string; metadata: Record<string, string>; offSession: boolean; promotionCodeId?: string; idempotencyKey: string; automaticTax?: boolean; automaticTaxFallback?: boolean }) {
    try {
      const attempt = await withUntaxedRetry({ automaticTax: Boolean(input.automaticTax), fallback: Boolean(input.automaticTaxFallback), idempotencyKey: input.idempotencyKey }, async (automaticTax, key, untaxedCode) => {
        const body: Record<string, unknown> = {
          customer: input.customerId,
          items: [{ price: input.priceId }],
          default_payment_method: input.paymentMethodId,
          metadata: metadataWithUntaxed(input.metadata, untaxedCode),
          payment_behavior: input.offSession ? 'error_if_incomplete' : 'allow_incomplete',
          expand: ['latest_invoice.confirmation_secret', 'latest_invoice.payments'],
        }
        if (input.offSession) body.off_session = true
        if (input.promotionCodeId) body.discounts = [{ promotion_code: input.promotionCodeId }]
        if (automaticTax) {
          body.automatic_tax = { enabled: true }
        }
        const subscription = await this.request('POST', '/subscriptions', body, key)
        const intent = paymentIntentFromInvoice(subscription.latest_invoice)
        const intentStatus = intent?.status
        const clientSecret = intent?.clientSecret ?? null
        if (subscription.status === 'incomplete' || intentStatus === 'requires_action') {
          return { status: 'requires_action' as const, subscriptionId: subscription.id as string, clientSecret }
        }
        return { status: 'active' as const, subscriptionId: subscription.id as string, clientSecret }
      })
      return { ...attempt.value, untaxedCode: attempt.untaxedCode }
    } catch (error) {
      if (isPayvoraError(error) && error.code === 'TAX_CALCULATION_FAILED') {
        throw error
      }
      if (isPayvoraError(error) && (error.details.declineCode || /declin|insufficient funds/i.test(error.message))) {
        const declineCode = typeof error.details.declineCode === 'string' && error.details.declineCode
          ? error.details.declineCode
          : /insufficient funds/i.test(error.message) ? 'insufficient_funds' : 'card_declined'
        throw new PayvoraError('CARD_DECLINED', { declineCode }, error.message)
      }
      throw error
    }
  }

  async listWebhookEndpoints(): Promise<WebhookEndpointList> {
    const data: unknown[] = []
    let startingAfter = ''
    for (let page = 0; page < 10; page += 1) {
      const query = new URLSearchParams({ limit: '100' })
      if (startingAfter) {
        query.set('starting_after', startingAfter)
      }
      const listed = await this.request('GET', `/webhook_endpoints?${query.toString()}`)
      if (!listed || listed.object !== 'list' || !Array.isArray(listed.data)) {
        return listed
      }
      data.push(...listed.data)
      if (!listed.has_more) {
        return { object: 'list', data }
      }
      const last = listed.data.at(-1) as { id?: unknown } | undefined
      if (!last || typeof last.id !== 'string' || last.id.length === 0) {
        return listed
      }
      startingAfter = last.id
    }
    return { object: 'list', data }
  }
}

function paymentIntentFromInvoice(invoice: Record<string, any> | null | undefined): { id: string; status?: string; clientSecret?: string | null } | null {
  if (!invoice || typeof invoice !== 'object') return null
  const legacy = invoice.payment_intent
  if (typeof legacy === 'string') return { id: legacy }
  if (legacy && typeof legacy === 'object' && legacy.id) {
    return { id: String(legacy.id), status: legacy.status, clientSecret: legacy.client_secret ?? null }
  }
  const secret = invoice.confirmation_secret?.client_secret ?? null
  for (const row of invoice.payments?.data ?? []) {
    const intent = row?.payment?.payment_intent
    if (typeof intent === 'string') return { id: intent, clientSecret: secret }
    if (intent?.id) return { id: String(intent.id), status: intent.status, clientSecret: intent.client_secret ?? secret }
  }
  if (secret) return { id: '', clientSecret: secret }
  return null
}

function mapSetupIntent(intent: Record<string, any>) {
  const paymentMethod = intent.payment_method
  return {
    id: String(intent.id),
    clientSecret: intent.client_secret ?? null,
    status: String(intent.status ?? 'requires_payment_method'),
    customerId: typeof intent.customer === 'string' ? intent.customer : intent.customer?.id ?? null,
    paymentMethodId: typeof paymentMethod === 'string' ? paymentMethod : paymentMethod?.id ?? null,
    metadata: intent.metadata ?? {},
  }
}

function chargeIdFromInvoice(invoice: Record<string, any>): string | null {
  if (typeof invoice.charge === 'string' && invoice.charge) {
    return invoice.charge
  }
  if (invoice.charge && typeof invoice.charge === 'object' && invoice.charge.id) {
    return String(invoice.charge.id)
  }
  for (const row of invoice.payments?.data ?? []) {
    const payment = row?.payment
    if (!payment || typeof payment !== 'object') {
      continue
    }
    if (typeof payment.charge === 'string' && payment.charge) {
      return payment.charge
    }
    if (payment.charge && typeof payment.charge === 'object' && payment.charge.id) {
      return String(payment.charge.id)
    }
    const intent = payment.payment_intent
    if (!intent || typeof intent !== 'object') {
      continue
    }
    if (typeof intent.latest_charge === 'string' && intent.latest_charge) {
      return intent.latest_charge
    }
    if (intent.latest_charge && typeof intent.latest_charge === 'object' && intent.latest_charge.id) {
      return String(intent.latest_charge.id)
    }
  }
  return null
}

function paymentMethodFromInvoice(invoice: Record<string, any>): { id: string; type: string } | null {
  for (const row of invoice.payments?.data ?? []) {
    const payment = row?.payment
    if (!payment || typeof payment !== 'object') {
      continue
    }
    const intent = payment.payment_intent
    if (!intent || typeof intent !== 'object') {
      continue
    }
    const method = intent.payment_method
    const id = typeof method === 'string' ? method : method?.id
    const type = typeof method === 'object' && method?.type ? String(method.type) : ''
    const chargeType = intent.latest_charge?.payment_method_details?.type
    const types = Array.isArray(intent.payment_method_types) ? intent.payment_method_types.map(String) : []
    const resolved = type || (typeof chargeType === 'string' ? chargeType : '') || (types.length === 1 ? types[0] ?? '' : '')
    if (id) {
      return { id: String(id), type: resolved }
    }
  }
  return null
}

function mapInvoice(invoice: Record<string, any>): StripeInvoice {
  const start = invoice.period_start ? new Date(Number(invoice.period_start) * 1000).toISOString() : null
  const end = invoice.period_end ? new Date(Number(invoice.period_end) * 1000).toISOString() : null
  return {
    id: invoice.id,
    customerId: typeof invoice.customer === 'string' ? invoice.customer : invoice.customer?.id ?? null,
    status: invoice.status ?? 'open',
    amountPaid: Number(invoice.amount_paid ?? 0),
    currency: invoice.currency ?? 'usd',
    hostedInvoiceUrl: invoice.hosted_invoice_url ?? null,
    invoicePdf: invoice.invoice_pdf ?? null,
    periodStart: start,
    periodEnd: end,
    paymentIntentId: paymentIntentFromInvoice(invoice)?.id || null,
    chargeId: chargeIdFromInvoice(invoice),
    paymentMethodId: paymentMethodFromInvoice(invoice)?.id ?? null,
    paymentMethodType: paymentMethodFromInvoice(invoice)?.type ?? null,
    subtotal: Number(invoice.subtotal ?? 0),
    discount: sumAmountList(invoice.total_discount_amounts),
    tax: sumAmountList(invoice.total_taxes),
    total: Number(invoice.total ?? invoice.amount_paid ?? 0),
    automaticTaxEnabled: invoice.automatic_tax?.enabled === true,
    automaticTaxDisabledReason: invoice.automatic_tax?.disabled_reason ?? null,
  }
}

function stripeTaxMinor(object: Record<string, any>): number | null {
  if (typeof object.tax === 'number') {
    return object.tax
  }
  if (Array.isArray(object.tax_amounts) || Array.isArray(object.total_taxes)) {
    return sumAmountList(object.tax_amounts ?? object.total_taxes)
  }
  return null
}

function mapTaxId(taxId: Record<string, any>, customerId: string): StripeTaxId {
  return { id: taxId.id, customerId, type: taxId.type, value: taxId.value }
}

function mapSubscription(subscription: Record<string, any>, fallbackCustomer: string): StripeSubscription {
  return {
    id: subscription.id,
    customer: typeof subscription.customer === 'string' ? subscription.customer : fallbackCustomer,
    status: subscription.status ?? 'active',
    cancel_at_period_end: Boolean(subscription.cancel_at_period_end),
    current_period_end: subscriptionPeriodEndUnix(subscription),
    metadata: subscription.metadata ?? {},
    items: subscription.items ?? { data: [] },
    pause_collection: mapPauseCollection(subscription.pause_collection),
    default_payment_method: mapPaymentMethodId(subscription.default_payment_method),
    collection_method: typeof subscription.collection_method === 'string' ? subscription.collection_method : undefined,
    cancel_at: typeof subscription.cancel_at === 'number' ? subscription.cancel_at : null,
    automaticTax: subscription.automatic_tax?.enabled === true,
  }
}

function mapPaymentMethodId(value: unknown): string | null {
  if (typeof value === 'string' && value) {
    return value
  }
  if (value && typeof value === 'object' && 'id' in value && typeof value.id === 'string') {
    return value.id
  }
  return null
}

function mapPauseCollection(value: unknown): StripeSubscription['pause_collection'] {
  if (!value || typeof value !== 'object') {
    return null
  }
  const resumesAt = Number((value as { resumes_at?: unknown }).resumes_at)
  if (!Number.isFinite(resumesAt)) {
    return null
  }
  return { behavior: 'void', resumes_at: resumesAt }
}

function isAuthenticationRequired(error: unknown): boolean {
  if (!isPayvoraError(error)) return false
  const code = String(error.details.code ?? '')
  const message = error.message
  return code === 'authentication_required' || code === 'invoice_payment_intent_requires_action' || /requires additional user action/i.test(message)
}

function mapIntentStatus(status: string): PaymentIntentResult['status'] {
  if (status === 'succeeded' || status === 'requires_action' || status === 'processing') return status
  return 'failed'
}

const MAX_STRIPE_ATTEMPTS = 4
const BACKOFF_CAP_MS = 2_000
const RETRY_AFTER_CAP_MS = 30_000

function sleep(ms: number): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve()
  }
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function backoffMs(attempt: number): number {
  const exp = Math.min(BACKOFF_CAP_MS, 100 * 2 ** (attempt - 1))
  return Math.random() * exp
}

function retryDelayMs(response: Response, attempt: number): number {
  const header = response.headers.get('retry-after')
  if (header) {
    const seconds = Number(header)
    if (header.trim() !== '' && Number.isFinite(seconds)) {
      return Math.min(Math.max(0, seconds * 1000), RETRY_AFTER_CAP_MS)
    }
    const when = Date.parse(header)
    if (Number.isFinite(when)) {
      return Math.min(Math.max(0, when - Date.now()), RETRY_AFTER_CAP_MS)
    }
  }
  return backoffMs(attempt)
}

function appendForm(params: URLSearchParams, prefix: string, value: unknown): void {
  if (value === undefined || value === null) return
  if (Array.isArray(value)) {
    value.forEach((item, index) => appendForm(params, `${prefix}[${index}]`, item))
    return
  }
  if (typeof value === 'object') {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      appendForm(params, prefix ? `${prefix}[${key}]` : key, nested)
    }
    return
  }
  params.append(prefix, String(value))
}
