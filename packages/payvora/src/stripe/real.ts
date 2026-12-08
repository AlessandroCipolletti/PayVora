import { PayvoraError } from '../errors.js'
import type { CreatedPrice, PaymentIntentResult, SptRecord, StripeEvent, StripePort, StripeSubscription } from './types.js'

/**
 * Stripe REST adapter. SPT confirmation uses payment_method_data[shared_payment_granted_token].
 * Revalidate that field against the current Stripe API before a live release.
 */
export class RealStripe implements StripePort {
  private readonly options: { secretKey: string; fetchImpl?: typeof fetch }

  constructor(options: { secretKey: string; fetchImpl?: typeof fetch }) {
    this.options = options
  }

  private async request(method: string, path: string, body?: Record<string, unknown>, idempotencyKey?: string): Promise<any> {
    const headers: Record<string, string> = { Authorization: `Bearer ${this.options.secretKey}` }
    let payload: string | undefined
    if (body) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded'
      const params = new URLSearchParams()
      appendForm(params, '', body)
      payload = params.toString().replace(/^&/, '')
    }
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey
    const response = await (this.options.fetchImpl ?? fetch)(`https://api.stripe.com/v1${path}`, { method, headers, body: payload })
    const json = await response.json().catch(() => ({}))
    if (!response.ok) {
      throw new PayvoraError('STRIPE_ERROR', { status: response.status, type: json?.error?.type, code: json?.error?.code }, json?.error?.message ?? 'Stripe request failed')
    }
    return json
  }

  async ensureProduct(input: { name: string; existingId?: string | null; metadata?: Record<string, string> }): Promise<{ id: string }> {
    if (input.existingId) {
      const product = await this.request('POST', `/products/${input.existingId}`, { name: input.name, metadata: input.metadata })
      return { id: product.id }
    }
    const product = await this.request('POST', '/products', { name: input.name, metadata: input.metadata })
    return { id: product.id }
  }

  async ensureRecurringPrice(input: { productId: string; unitAmount: number; currency: string; interval: 'month' | 'year'; lookupKey: string }): Promise<CreatedPrice> {
    const price = await this.request('POST', '/prices', {
      product: input.productId,
      unit_amount: input.unitAmount,
      currency: input.currency,
      lookup_key: input.lookupKey,
      recurring: { interval: input.interval },
    })
    return { id: price.id, unitAmount: input.unitAmount }
  }

  async ensureOneTimePrice(input: { productId: string; unitAmount: number; currency: string; lookupKey: string; nickname?: string }): Promise<CreatedPrice> {
    const price = await this.request('POST', '/prices', {
      product: input.productId,
      unit_amount: input.unitAmount,
      currency: input.currency,
      lookup_key: input.lookupKey,
      nickname: input.nickname,
    })
    return { id: price.id, unitAmount: input.unitAmount }
  }

  async deactivatePrice(priceId: string): Promise<void> {
    await this.request('POST', `/prices/${priceId}`, { active: false })
  }

  async createCustomer(input: { accountId: string; email?: string }): Promise<{ id: string }> {
    const customer = await this.request('POST', '/customers', { email: input.email, metadata: { account_id: input.accountId } })
    return { id: customer.id }
  }

  async createCheckoutSession(input: {
    mode: 'subscription' | 'payment'
    customerId: string
    priceId: string
    quantity?: number
    successUrl: string
    cancelUrl: string
    metadata: Record<string, string>
    subscriptionMetadata?: Record<string, string>
    promotionCodeId?: string
    idempotencyKey: string
  }): Promise<{ id: string; url: string }> {
    const body: Record<string, unknown> = {
      mode: input.mode,
      customer: input.customerId,
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
      client_reference_id: input.metadata.accountId ?? input.metadata.orderId,
      metadata: input.metadata,
      line_items: [{ price: input.priceId, quantity: input.quantity ?? 1 }],
      billing_address_collection: 'required',
      tax_id_collection: { enabled: true, required: 'never' },
      customer_update: { name: 'auto', address: 'auto' },
    }
    if (input.mode === 'subscription') {
      body.payment_method_collection = 'always'
      body.subscription_data = { metadata: input.subscriptionMetadata ?? input.metadata }
    }
    if (input.promotionCodeId) body.discounts = [{ promotion_code: input.promotionCodeId }]
    const session = await this.request('POST', '/checkout/sessions', body, input.idempotencyKey)
    return { id: session.id, url: session.url }
  }

  async expireCheckoutSession(sessionId: string): Promise<void> {
    await this.request('POST', `/checkout/sessions/${sessionId}/expire`)
  }

  async createPortalSession(input: { customerId: string; returnUrl: string }): Promise<{ url: string }> {
    const session = await this.request('POST', '/billing_portal/sessions', { customer: input.customerId, return_url: input.returnUrl })
    return { url: session.url }
  }

  async retrieveSubscription(subscriptionId: string): Promise<StripeSubscription> {
    return this.request('GET', `/subscriptions/${subscriptionId}`)
  }

  async updateSubscription(input: {
    subscriptionId: string
    priceId?: string
    cancelAtPeriodEnd?: boolean
    billingCycleAnchor?: 'now'
    prorationBehavior?: 'none'
    metadata?: Record<string, string>
    creditGrant?: 'full' | 'none'
  }): Promise<{ subscription: StripeSubscription; invoiceEvent?: StripeEvent }> {
    const current = await this.retrieveSubscription(input.subscriptionId)
    const body: Record<string, unknown> = {
      proration_behavior: input.prorationBehavior ?? 'none',
      metadata: input.metadata,
      cancel_at_period_end: input.cancelAtPeriodEnd,
    }
    if (input.billingCycleAnchor) body.billing_cycle_anchor = input.billingCycleAnchor
    if (input.priceId) {
      body.items = [{ id: current.items.data[0] ? undefined : undefined, price: input.priceId }]
      const itemId = (current as unknown as { items: { data: Array<{ id?: string }> } }).items.data[0]?.id
      body.items = [{ id: itemId, price: input.priceId }]
    }
    const subscription = await this.request('POST', `/subscriptions/${input.subscriptionId}`, body)
    const invoice = subscription.latest_invoice
    const invoiceEvent = invoice && input.priceId
      ? {
          id: `evt_local_${invoice.id ?? invoice}`,
          type: 'invoice.paid',
          data: { object: typeof invoice === 'string' ? { id: invoice, billing_reason: 'subscription_update', subscription: subscription.id, metadata: { payvora_credit_grant: input.creditGrant ?? 'none' } } : { ...invoice, metadata: { ...(invoice.metadata ?? {}), payvora_credit_grant: input.creditGrant ?? 'none' } } },
        }
      : undefined
    return { subscription, invoiceEvent }
  }

  async payOffSession(input: { customerId: string; priceId: string; quantity: number; metadata: Record<string, string>; idempotencyKey: string }): Promise<{ status: 'paid' | 'failed'; invoiceId: string; amountCents: number }> {
    await this.request('POST', '/invoiceitems', { customer: input.customerId, price: input.priceId, quantity: input.quantity, metadata: input.metadata }, `${input.idempotencyKey}:item`)
    const invoice = await this.request('POST', '/invoices', { customer: input.customerId, collection_method: 'charge_automatically', auto_advance: true, metadata: input.metadata }, `${input.idempotencyKey}:invoice`)
    const paid = await this.request('POST', `/invoices/${invoice.id}/pay`, {}, `${input.idempotencyKey}:pay`)
    const status = paid.status === 'paid' ? 'paid' : 'failed'
    return { status, invoiceId: paid.id, amountCents: paid.amount_paid ?? 0 }
  }

  async createCoupon(input: { percentOff?: number; amountOffCents?: number; currency?: string; duration: 'once' }): Promise<{ id: string }> {
    const coupon = await this.request('POST', '/coupons', {
      percent_off: input.percentOff,
      amount_off: input.amountOffCents,
      currency: input.currency,
      duration: input.duration,
    })
    return { id: coupon.id }
  }

  async createPromotionCode(input: { couponId: string; code: string }): Promise<{ id: string; code: string }> {
    const promo = await this.request('POST', '/promotion_codes', { coupon: input.couponId, code: input.code })
    return { id: promo.id, code: promo.code }
  }

  async deactivatePromotionCode(promotionCodeId: string): Promise<void> {
    await this.request('POST', `/promotion_codes/${promotionCodeId}`, { active: false })
  }

  async createSubscriptionSchedule(input: { subscriptionId: string; currentPriceId: string; nextPriceId: string; currentPeriodEnd: number }): Promise<{ id: string }> {
    const created = await this.request('POST', '/subscription_schedules', { from_subscription: input.subscriptionId })
    const start = created.current_phase?.start_date ?? created.phases?.[0]?.start_date
    const updated = await this.request('POST', `/subscription_schedules/${created.id}`, {
      end_behavior: 'release',
      phases: [
        { items: [{ price: input.currentPriceId, quantity: 1 }], start_date: start, end_date: input.currentPeriodEnd },
        { items: [{ price: input.nextPriceId, quantity: 1 }] },
      ],
    })
    return { id: updated.id }
  }

  async releaseSubscriptionSchedule(scheduleId: string): Promise<void> {
    await this.request('POST', `/subscription_schedules/${scheduleId}/release`, {})
  }

  /**
   * Reads a Shared Payment Granted Token before confirm.
   * Path pinned to GET /v1/shared_payment_granted_tokens/:id. Revalidate before a live release.
   */
  async verifySpt(token: string): Promise<SptRecord> {
    const body = await this.request('GET', `/shared_payment_granted_tokens/${encodeURIComponent(token)}`)
    const amountCap = Number(body.amount ?? body.max_amount)
    const currency = typeof body.currency === 'string' ? body.currency.toLowerCase() : ''
    if (!Number.isFinite(amountCap) || amountCap < 0 || !currency) throw new PayvoraError('TOKEN_INVALID')
    const expiresAt = body.expires_at == null ? null : new Date(Number(body.expires_at) * 1000).toISOString()
    if (expiresAt && Date.parse(expiresAt) <= Date.now()) throw new PayvoraError('TOKEN_EXPIRED')
    const used = Boolean(body.used) || body.status === 'used' || body.status === 'consumed'
    if (used) throw new PayvoraError('TOKEN_INVALID', { reason: 'used' })
    const profileId = String(body.business_profile ?? body.profile ?? '')
    if (!profileId) throw new PayvoraError('TOKEN_INVALID', { reason: 'profile' })
    return { token, amountCap, currency, profileId, expiresAt, used: false }
  }

  async retrievePaymentIntent(paymentIntentId: string): Promise<PaymentIntentResult> {
    const intent = await this.request('GET', `/payment_intents/${encodeURIComponent(paymentIntentId)}`)
    return { id: intent.id, status: mapIntentStatus(intent.status), amount: Number(intent.amount), currency: String(intent.currency ?? '') }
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
      payment_method_data: { type: 'card', shared_payment_granted_token: input.token },
    }, input.idempotencyKey)
    return { id: intent.id, status: mapIntentStatus(intent.status), amount: intent.amount, currency: intent.currency }
  }

  async createSubscriptionFromCharge(input: { customerId: string; priceId: string; metadata: Record<string, string> }): Promise<StripeSubscription> {
    const subscription = await this.request('POST', '/subscriptions', {
      customer: input.customerId,
      items: [{ price: input.priceId }],
      metadata: input.metadata,
    })
    return {
      id: subscription.id,
      customer: typeof subscription.customer === 'string' ? subscription.customer : input.customerId,
      status: subscription.status ?? 'active',
      cancel_at_period_end: Boolean(subscription.cancel_at_period_end),
      current_period_end: Number(subscription.current_period_end ?? 0),
      metadata: subscription.metadata ?? input.metadata,
      items: subscription.items ?? { data: [] },
    }
  }

  async refundPayment(input: { paymentIntentId: string; amount?: number; reason?: string; idempotencyKey: string }): Promise<{ id: string; status: string; amount: number }> {
    const refund = await this.request('POST', '/refunds', { payment_intent: input.paymentIntentId, amount: input.amount, reason: input.reason }, input.idempotencyKey)
    return { id: refund.id, status: refund.status, amount: refund.amount }
  }
}

function mapIntentStatus(status: string): PaymentIntentResult['status'] {
  if (status === 'succeeded' || status === 'requires_action' || status === 'processing') return status
  return 'failed'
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
