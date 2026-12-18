import { createId } from '../ids.js'
import { normalizeAllowedPaymentMethodTypes } from './setup-intent-methods.js'
import { STRIPE_API_VERSION } from './version.js'
import { PayvoraError } from '../errors.js'
import { metadataWithUntaxed, rethrowTaxFailure, taxMinor, untaxedRetryCode, type CustomerTaxStatus } from './tax.js'
import { stripeContracts } from '../validation/contracts.js'
import { installStripeChecks } from '../validation/guard.js'
import type {
  CheckoutSessionResult,
  CheckoutSessionSnapshot,
  WebhookEndpointList,
  CreatedPrice,
  PaymentIntentResult,
  SptRecord,
  StripeEvent,
  StripeInvoice,
  SetupIntentCreateInput,
  StripePort,
  StripeSubscription,
  StripeTaxId,
  UpdateSubscriptionInput,
  PortalFeatures,
} from './types.js'

interface FakeSession {
  id: string
  mode: 'subscription' | 'payment'
  url: string
  customerId?: string
  priceId: string
  quantity: number
  metadata: Record<string, string>
  subscriptionMetadata: Record<string, string>
  promotionCodeId?: string
  allowPromotionCodes?: boolean
  automaticTaxApplied?: boolean
  paymentMethodCollection?: 'always'
  amountSubtotal: number
  amountDiscount: number
  amountTax: number
  amountTotal: number
  billingAddressCollection?: 'auto' | 'required'
  collectTaxIds?: boolean
  currency: string
  status: 'open' | 'complete' | 'expired'
  subscriptionId?: string
  paymentIntentId?: string
  additionalPriceId?: string
  additionalLineItems?: Array<{ priceId: string; quantity: number }>
  billingThresholdMinor?: number | null
  trialPeriodDays?: number
}

interface FakePrice {
  id: string
  productId: string
  unitAmount: number
  currency: string
  interval?: 'day' | 'week' | 'month' | 'year'
  intervalCount?: number
  active: boolean
  lookupKey: string
  nickname?: string
  metered?: boolean
  meterId?: string
  taxBehavior?: 'inclusive' | 'exclusive'
}

export class FakeStripe implements StripePort {
  private readonly clockNow: () => Date

  constructor(options?: { testMode?: { customerTestClock?: string }; now?: () => Date }) {
    installStripeChecks(this, stripeContracts)
    void options?.testMode
    this.clockNow = options?.now ?? (() => new Date())
  }

  private periodEnd(days: number): number {
    return Math.floor(this.clockNow().getTime() / 1000) + days * 24 * 60 * 60
  }

  readonly stripeEvents: StripeEvent[] = []
  lastSetupIntentAllowedPaymentMethodTypes: string[] | undefined = undefined

  takeStripeEvents(): StripeEvent[] {
    return this.stripeEvents.splice(0, this.stripeEvents.length)
  }

  private rememberStripeEvent(type: string, object: Record<string, unknown>): void {
    this.stripeEvents.push({
      id: createId('evt'),
      type,
      api_version: STRIPE_API_VERSION,
      data: { object },
    })
  }

  readonly products = new Map<string, { id: string; name: string; taxCode?: string }>()
  readonly prices = new Map<string, FakePrice>()
  readonly customers = new Map<string, { id: string; accountId: string; email?: string; name?: string; country?: string; line1?: string; city?: string; state?: string; postalCode?: string }>()
  readonly sessions = new Map<string, FakeSession>()
  readonly subscriptions = new Map<string, StripeSubscription>()
  readonly promotionCodes = new Map<string, { id: string; code: string; couponId: string; percentOff?: number; amountOffCents?: number; active: boolean }>()
  readonly coupons = new Map<string, { id: string; percentOff?: number; amountOffCents?: number; duration?: string; durationInMonths?: number }>()
  readonly spt = new Map<string, SptRecord>()
  readonly paymentIntents = new Map<string, PaymentIntentResult & { metadata: Record<string, string>; idempotencyKey: string }>()
  readonly refunds: Array<{ id: string; paymentIntentId: string; amount: number }> = []
  readonly schedules = new Map<string, { id: string; subscriptionId: string; currentPriceId: string; nextPriceId: string; currentPeriodEnd: number; status: 'active' | 'released'; automaticTax?: boolean; phases?: Array<{ automaticTax: boolean }> }>()
  offSessionResult: 'paid' | 'failed' = 'paid'
  taxOutcome: 'ok' | 'fail' | 'inactive' = 'ok'
  taxErrorCode: string | null = null
  taxRateBps = 0
  taxSettingsStatus = 'active'
  taxHeadOfficePresent = true
  taxRegistrations: Array<{ id: string; status: string }> = [{ id: 'taxreg_1', status: 'active' }]
  renewalTaxDisabledReason: string | null = null
  readonly countryRates = new Map<string, number>()
  readonly customerTax = new Map<string, CustomerTaxStatus>()
  upgradeOutcome: 'paid' | 'requires_action' = 'paid'
  readonly openInvoices: Array<{ id: string; subscriptionId: string; customerId: string; status: 'open' | 'draft' | 'paid' }> = []
  readonly portalConfigurations: Array<{ id: string; features?: PortalFeatures }> = []
  readonly voidedInvoiceIds: string[] = []
  readonly chargeTrialEnds: number[] = []
  readonly creditNotes: Array<{ id: string; invoiceId: string; refundId: string; amount: number; taxMinor: number | null }> = []
  readonly meterEvents: Array<{ eventName: string; customerId: string; value: number; identifier: string; timestamp: number }> = []
  private readonly meters = new Map<string, { eventName: string }>()
  private readonly billedMeterEventIds = new Set<string>()
  private readonly subscriptionCoupons = new Map<string, { percentOff?: number; amountOffCents?: number; duration: 'once' | 'repeating' | 'forever'; renewalsLeft: number }>()
  readonly contractInvoices = new Map<string, { subscriptionId: string; customFields: Array<{ name: string; value: string }>; daysUntilDue: number; sent: boolean }>()
  readonly offSessionScript: Array<'paid' | 'requires_action' | { declineCode: string }> = []
  lastOffSessionPriceId: string | null = null
  lastOffSessionPromotionCodeId: string | null = null
  private readonly setupIntents = new Map<string, { id: string; clientSecret: string; customerId: string; status: string; paymentMethodId: string | null; metadata: Record<string, string> }>()
  private readonly paymentMethods = new Map<string, { id: string; customerId: string | null; fingerprint: string | null; funding: string | null }>()
  private readonly offSessionResults = new Map<string, { status: 'active' | 'requires_action'; subscriptionId: string; clientSecret?: string | null; untaxedCode?: string } | { error: PayvoraError }>()
  private readonly thresholdInvoiced = new Set<string>()
  readonly invoiceRecords = new Map<string, StripeInvoice>()
  readonly taxIds = new Map<string, StripeTaxId>()
  private renewalCount = 0
  private readonly pendingOnceKeys = new Set<string>()
  private readonly failOnceKeys = new Set<string>()

  armSptPending(idempotencyKey: string): void {
    this.pendingOnceKeys.add(idempotencyKey)
  }

  armSptFailure(idempotencyKey: string): void {
    this.failOnceKeys.add(idempotencyKey)
  }

  async listWebhookEndpoints(): Promise<WebhookEndpointList> {
    throw new Error('Fake mode does not call Stripe')
  }

  async ensureProduct(input: { name: string; existingId?: string | null; taxCode?: string }): Promise<{ id: string }> {
    if (input.existingId && this.products.has(input.existingId)) {
      const product = this.products.get(input.existingId)!
      product.name = input.name
      if (input.taxCode) product.taxCode = input.taxCode
      return { id: product.id }
    }
    const id = createId('prod')
    this.products.set(id, { id, name: input.name, ...(input.taxCode ? { taxCode: input.taxCode } : {}) })
    return { id }
  }

  async ensureRecurringPrice(input: { productId: string; unitAmount: number; currency: string; interval: 'day' | 'week' | 'month' | 'year'; intervalCount?: number; lookupKey: string; taxBehavior?: 'inclusive' | 'exclusive' }): Promise<CreatedPrice> {
    const created = this.ensurePrice({ ...input, interval: input.interval })
    const price = this.prices.get(created.id)
    if (price) price.intervalCount = input.intervalCount ?? 1
    return created
  }

  async ensureOneTimePrice(input: { productId: string; unitAmount: number; currency: string; lookupKey: string; nickname?: string; taxBehavior?: 'inclusive' | 'exclusive' }): Promise<CreatedPrice> {
    return this.ensurePrice(input)
  }

  async ensureMeter(input: { displayName: string; eventName: string; existingId?: string | null }): Promise<{ id: string; eventName: string }> {
    const id = input.existingId ?? `mtr_${input.eventName}`
    this.meters.set(id, { eventName: input.eventName })
    return { id, eventName: input.eventName }
  }

  async ensureMeteredRecurringPrice(input: { productId: string; unitAmount: number; currency: string; interval: 'day' | 'week' | 'month' | 'year'; intervalCount?: number; meterId: string; lookupKey: string; taxBehavior?: 'inclusive' | 'exclusive' }): Promise<CreatedPrice> {
    const created = this.ensurePrice({ ...input, interval: input.interval })
    const price = this.prices.get(created.id)
    if (price) {
      price.metered = true
      price.meterId = input.meterId
      price.intervalCount = input.intervalCount ?? 1
    }
    return created
  }

  async recordMeterEvent(input: { eventName: string; customerId: string; value: number; identifier: string; timestamp?: number }): Promise<{ identifier: string }> {
    if (this.meterEvents.some((event) => event.identifier === input.identifier)) return { identifier: input.identifier }
    this.meterEvents.push({ eventName: input.eventName, customerId: input.customerId, value: input.value, identifier: input.identifier, timestamp: input.timestamp ?? Math.floor(Date.now() / 1000) })
    const usage = this.meterEvents.filter((event) => event.customerId === input.customerId && event.eventName === input.eventName).reduce((sum, event) => sum + event.value, 0)
    for (const subscription of this.subscriptions.values()) {
      if (subscription.customer !== input.customerId || !subscription.billingThresholdMinor || this.thresholdInvoiced.has(subscription.id)) continue
      const metered = subscription.items.data.map((item) => this.prices.get(item.price.id)).find((price) => price?.metered)
      const amount = usage * (metered?.unitAmount ?? 0)
      if (amount < subscription.billingThresholdMinor) continue
      this.thresholdInvoiced.add(subscription.id)
      const invoiceId = createId('in')
      this.invoiceRecords.set(invoiceId, {
        id: invoiceId,
        customerId: input.customerId,
        status: 'open',
        amountPaid: amount,
        currency: metered?.currency ?? 'usd',
        hostedInvoiceUrl: `https://invoice.stripe.test/${invoiceId}`,
        invoicePdf: null,
        periodStart: null,
        periodEnd: null,
        paymentIntentId: null,
        chargeId: null,
      })
    }
    return { identifier: input.identifier }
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
    const price = this.prices.get(input.priceId)
    if (!price) throw new PayvoraError('PRICE_NOT_FOUND')
    const metered = input.meteredPriceId ? this.prices.get(input.meteredPriceId) : undefined
    if (input.meteredPriceId && !metered) throw new PayvoraError('PRICE_NOT_FOUND')
    const untaxedCode = this.prepareTax(input.automaticTax, input.automaticTaxFallback)
    const id = createId('sub')
    const invoiceId = createId('in')
    const hostedInvoiceUrl = `https://invoice.stripe.test/${invoiceId}`
    this.subscriptions.set(id, {
      id,
      customer: input.customerId,
      status: 'active',
      cancel_at_period_end: false,
      current_period_end: this.periodEnd(30),
      metadata: metadataWithUntaxed(input.metadata, untaxedCode),
      billingThresholdMinor: input.billingThresholdMinor,
      collection_method: 'send_invoice',
      cancel_at: input.cancelAt ?? null,
      automaticTax: Boolean(input.automaticTax) && !untaxedCode,
      items: {
        data: [
          { price: { id: price.id, unit_amount: price.unitAmount, currency: price.currency, recurring: { interval: price.interval ?? 'month', interval_count: price.intervalCount ?? 1 } } },
          ...(metered ? [{ price: { id: metered.id, unit_amount: metered.unitAmount, currency: metered.currency, recurring: { interval: metered.interval ?? 'month', interval_count: metered.intervalCount ?? 1 } } }] : []),
        ],
      },
    })
    this.invoiceRecords.set(invoiceId, {
      id: invoiceId,
      customerId: input.customerId,
      status: 'open',
      amountPaid: 0,
      currency: price.currency,
      hostedInvoiceUrl,
      invoicePdf: null,
      periodStart: null,
      periodEnd: null,
      paymentIntentId: null,
      chargeId: null,
    })
    this.contractInvoices.set(invoiceId, { subscriptionId: id, customFields: input.customFields ?? [], daysUntilDue: input.daysUntilDue, sent: Boolean(input.sendInvoiceEmail) })
    return { subscriptionId: id, invoiceId, hostedInvoiceUrl, untaxedCode }
  }

  fundCashBalance(customerId: string, amount: number, currency: string): StripeEvent {
    const invoice = [...this.invoiceRecords.values()].find((item) => item.customerId === customerId && item.status === 'open' && this.contractInvoices.has(item.id))
    if (!invoice) {
      throw new PayvoraError('STRIPE_ERROR', { customerId }, 'No open contract invoice')
    }
    const open = this.contractInvoices.get(invoice.id)
    const subscription = open ? this.subscriptions.get(open.subscriptionId) : undefined
    const price = subscription?.items.data[0]?.price
    if (!price || price.unit_amount !== amount || price.currency !== currency) {
      throw new PayvoraError('STRIPE_ERROR', { customerId, amount, currency }, 'Cash balance amount does not match the open invoice')
    }
    return this.payContractInvoice(invoice.id, { type: 'bank_transfer' })
  }

  fundOpenContractInvoice(invoiceId: string): StripeEvent {
    const invoice = this.invoiceRecords.get(invoiceId)
    const open = this.contractInvoices.get(invoiceId)
    if (!invoice?.customerId || !open || invoice.status !== 'open') {
      throw new PayvoraError('STRIPE_ERROR', { invoiceId }, 'Invoice not found')
    }
    const subscription = this.subscriptions.get(open.subscriptionId)
    const price = subscription?.items.data[0]?.price
    if (!price?.unit_amount || !price.currency) {
      throw new PayvoraError('STRIPE_ERROR', { invoiceId }, 'Invoice has no amount')
    }
    return this.fundCashBalance(invoice.customerId, price.unit_amount, price.currency)
  }

  async chargeSubscriptionAutomatically(input: { subscriptionId: string; paymentMethodId: string }): Promise<void> {
    const subscription = this.subscriptions.get(input.subscriptionId)
    if (!subscription) throw new PayvoraError('STRIPE_ERROR', { subscriptionId: input.subscriptionId }, 'Subscription not found')
    subscription.collection_method = 'charge_automatically'
    subscription.default_payment_method = input.paymentMethodId
  }

  payContractInvoice(invoiceId: string, payment: { type: 'card' | 'bank_transfer'; paymentMethodId?: string }): StripeEvent {
    const open = this.contractInvoices.get(invoiceId)
    if (!open) throw new PayvoraError('STRIPE_ERROR', { invoiceId }, 'Invoice not found')
    const invoice = this.invoiceRecords.get(invoiceId)
    const subscription = this.subscriptions.get(open.subscriptionId)
    const price = subscription?.items.data[0]?.price
    const amount = price?.unit_amount ?? 0
    const storedPrice = price?.id ? this.prices.get(price.id) : undefined
    const rated = subscription?.automaticTax ? taxMinor(amount, this.rateFor(subscription.customer), storedPrice?.taxBehavior === 'inclusive' ? 'inclusive' : 'exclusive') : { tax: 0, total: amount }
    if (invoice) {
      invoice.status = 'paid'
      invoice.amountPaid = rated.total
      invoice.subtotal = amount
      invoice.discount = 0
      invoice.tax = rated.tax
      invoice.total = rated.total
      invoice.automaticTaxEnabled = subscription?.automaticTax === true
      invoice.automaticTaxDisabledReason = null
      if (payment.type === 'card') {
        invoice.chargeId = `ch_${invoiceId}`
        invoice.paymentIntentId = `pi_${invoiceId}`
        invoice.paymentMethodId = payment.paymentMethodId ?? 'pm_card'
        invoice.paymentMethodType = 'card'
      }
    }
    return {
      id: createId('evt'),
      type: 'invoice.paid',
      data: {
        object: {
          id: invoiceId,
          object: 'invoice',
          billing_reason: 'subscription_create',
          subscription: open.subscriptionId,
          amount_paid: rated.total,
          subtotal: amount,
          total_discount_amounts: [{ amount: 0 }],
          total_taxes: [{ amount: rated.tax }],
          total: rated.total,
          currency: price?.currency ?? 'usd',
          metadata: {},
          ...(subscription?.automaticTax ? { automatic_tax: { enabled: true, disabled_reason: null } } : {}),
          payment_method_type: payment.type,
          payment_method: payment.paymentMethodId ?? (payment.type === 'card' ? 'pm_card' : ''),
        },
      },
    }
  }

  private ensurePrice(input: { productId: string; unitAmount: number; currency: string; lookupKey: string; interval?: 'day' | 'week' | 'month' | 'year'; nickname?: string; taxBehavior?: 'inclusive' | 'exclusive' }): CreatedPrice {
    for (const price of this.prices.values()) {
      if (price.lookupKey !== input.lookupKey) {
        continue
      }
      const behaviorMatches = input.taxBehavior === undefined || price.taxBehavior === input.taxBehavior
      const sameTerms = behaviorMatches && price.unitAmount === input.unitAmount && price.currency === input.currency && price.productId === input.productId
      if (price.active && sameTerms) {
        return { id: price.id, unitAmount: price.unitAmount }
      }
      price.active = false
      price.lookupKey = `${input.lookupKey}:moved:${price.id}`
    }
    const id = createId('price')
    this.prices.set(id, { id, productId: input.productId, unitAmount: input.unitAmount, currency: input.currency, interval: input.interval, active: true, lookupKey: input.lookupKey, nickname: input.nickname, ...(input.taxBehavior ? { taxBehavior: input.taxBehavior } : {}) })
    return { id, unitAmount: input.unitAmount }
  }

  async deactivatePrice(priceId: string): Promise<void> {
    const price = this.prices.get(priceId)
    if (price) price.active = false
  }

  async createCustomer(input: { accountId: string; email?: string; name?: string }): Promise<{ id: string }> {
    const id = createId('cus')
    this.customers.set(id, { id, accountId: input.accountId, email: input.email, name: input.name })
    this.rememberStripeEvent('customer.created', { id, object: 'customer', email: input.email ?? null, name: input.name ?? null, metadata: { account_id: input.accountId } })
    return { id }
  }

  async updateCustomer(input: { customerId: string; email?: string; name?: string }): Promise<{ id: string }> {
    const customer = this.customers.get(input.customerId)
    if (!customer) {
      throw new PayvoraError('ACCOUNT_NOT_FOUND', { customerId: input.customerId })
    }
    if (input.email !== undefined) {
      customer.email = input.email
    }
    if (input.name !== undefined) {
      customer.name = input.name
    }
    this.rememberStripeEvent('customer.updated', { id: customer.id, object: 'customer', email: customer.email ?? null, name: customer.name ?? null, metadata: { account_id: customer.accountId } })
    return { id: customer.id }
  }

  async listOpenCheckoutSessions(customerId: string): Promise<Array<{ id: string; mode: string; status: string }>> {
    return [...this.sessions.values()]
      .filter((session) => session.customerId === customerId && session.status === 'open')
      .map((session) => ({ id: session.id, mode: session.mode, status: session.status }))
  }

  async listActiveSubscriptions(customerId: string): Promise<Array<{ id: string }>> {
    return [...this.subscriptions.values()]
      .filter((subscription) => subscription.customer === customerId && subscription.status === 'active')
      .map((subscription) => ({ id: subscription.id }))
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
  }): Promise<CheckoutSessionResult> {
    if (input.promotionCodeId && input.allowPromotionCodes) throw new PayvoraError('INVALID_INPUT', { field: 'allowPromotionCodes' })
    for (const session of this.sessions.values()) {
      const storedKey = session.metadata.idempotencyKey
      if (storedKey !== input.idempotencyKey && storedKey !== `${input.idempotencyKey}:notax`) {
        continue
      }
      return { id: session.id, url: session.url, untaxedCode: storedKey.endsWith(':notax') ? session.metadata.untaxedCode : undefined }
    }
    const price = this.prices.get(input.priceId)
    if (!price) throw new PayvoraError('PRICE_NOT_FOUND', { priceId: input.priceId })
    const untaxedCode = this.prepareTax(input.automaticTax, input.automaticTaxFallback)
    const automaticTaxApplied = Boolean(input.automaticTax) && !untaxedCode
    const quantity = input.quantity ?? 1
    const extras = (input.additionalLineItems ?? []).map((item) => ({ priceId: item.priceId, quantity: item.quantity ?? 1 }))
    for (const extra of extras) {
      if (!this.prices.has(extra.priceId)) throw new PayvoraError('PRICE_NOT_FOUND', { priceId: extra.priceId })
    }
    const extraAmount = extras.reduce((total, item) => total + (this.prices.get(item.priceId)?.unitAmount ?? 0) * item.quantity, 0)
    const amountSubtotal = price.unitAmount * quantity + extraAmount
    const discount = this.discountFor(amountSubtotal, input.promotionCodeId)
    const taxable = Math.max(0, amountSubtotal - discount)
    const rated = automaticTaxApplied ? taxMinor(taxable, this.rateFor(input.customerId), price.taxBehavior === 'inclusive' ? 'inclusive' : 'exclusive') : { tax: 0, total: taxable }
    const id = createId('cs')
    const idempotencyKey = untaxedCode ? `${input.idempotencyKey}:notax` : input.idempotencyKey
    const session: FakeSession = {
      id,
      mode: input.mode,
      url: `https://checkout.stripe.test/c/${id}`,
      customerId: input.customerId,
      priceId: input.priceId,
      quantity,
      metadata: { ...input.metadata, idempotencyKey, ...(untaxedCode ? { untaxedCode } : {}) },
      subscriptionMetadata: input.subscriptionMetadata ?? input.metadata,
      promotionCodeId: input.promotionCodeId,
      allowPromotionCodes: input.allowPromotionCodes,
      automaticTaxApplied,
      paymentMethodCollection: input.mode === 'subscription' ? 'always' : undefined,
      additionalPriceId: input.additionalPriceId,
      additionalLineItems: extras,
      billingThresholdMinor: input.billingThresholdMinor,
      trialPeriodDays: input.trialPeriodDays,
      amountSubtotal,
      amountDiscount: discount,
      amountTax: rated.tax,
      amountTotal: rated.total,
      billingAddressCollection: input.billingAddressCollection ?? 'required',
      collectTaxIds: input.collectTaxIds !== false,
      currency: price.currency,
      status: 'open',
    }
    this.sessions.set(id, session)
    return { id, url: session.url, untaxedCode }
  }

  async retrieveCheckoutSession(sessionId: string): Promise<CheckoutSessionSnapshot> {
    const session = this.sessions.get(sessionId)
    if (!session) {
      throw new PayvoraError('STRIPE_ERROR', { sessionId }, 'Checkout session not found')
    }
    return {
      id: session.id,
      mode: session.mode,
      customer: session.customerId,
      subscription: session.subscriptionId ?? null,
      payment_intent: session.paymentIntentId ?? null,
      metadata: session.metadata,
      amount_subtotal: session.amountSubtotal,
      amount_total: session.trialPeriodDays ? 0 : session.amountTotal,
      total_details: { amount_discount: session.amountDiscount, amount_tax: session.trialPeriodDays ? 0 : session.amountTax },
      currency: session.currency,
      status: session.status,
    }
  }

  async expireCheckoutSession(sessionId: string): Promise<void> {
    const session = this.sessions.get(sessionId)
    if (!session) throw new PayvoraError('STRIPE_ERROR', { sessionId }, 'Checkout session not found')
    if (session.status === 'complete') throw new PayvoraError('STRIPE_ERROR', { sessionId }, 'Checkout session is complete')
    session.status = 'expired'
  }

  private discountFor(subtotal: number, promotionCodeId?: string): number {
    if (!promotionCodeId) return 0
    const promo = this.promotionCodes.get(promotionCodeId)
    if (!promo || !promo.active) return 0
    if (promo.percentOff) return Math.floor((subtotal * promo.percentOff) / 100)
    if (promo.amountOffCents) return Math.min(subtotal, promo.amountOffCents)
    return 0
  }

  async createPortalSession(input: { customerId: string; returnUrl: string; configurationId?: string; features?: PortalFeatures }): Promise<{ url: string; configurationId?: string }> {
    if (!this.customers.has(input.customerId)) throw new PayvoraError('ACCOUNT_NOT_FOUND', { customerId: input.customerId })
    let configurationId = input.configurationId
    if (!configurationId && input.features) {
      configurationId = createId('bpc')
      this.portalConfigurations.push({ id: configurationId, features: input.features })
    }
    const url = `https://billing.stripe.test/portal/${input.customerId}?return=${encodeURIComponent(input.returnUrl)}${configurationId ? `&config=${configurationId}` : ''}`
    return { url, configurationId }
  }

  async retrieveSubscription(subscriptionId: string): Promise<StripeSubscription> {
    const subscription = this.subscriptions.get(subscriptionId)
    if (!subscription) throw new PayvoraError('STRIPE_ERROR', { subscriptionId }, 'Subscription not found in fake Stripe')
    return structuredClone(subscription)
  }

  async retrievePrice(priceId: string): Promise<{ id: string; taxBehavior: string; lookupKey: string | null }> {
    const price = this.prices.get(priceId)
    if (!price) throw new PayvoraError('PRICE_NOT_FOUND', { priceId })
    return { id: price.id, taxBehavior: price.taxBehavior ?? 'unspecified', lookupKey: price.lookupKey ?? null }
  }

  async enableSubscriptionAutomaticTax(subscriptionId: string): Promise<StripeSubscription> {
    const subscription = this.subscriptions.get(subscriptionId)
    if (!subscription) throw new PayvoraError('STRIPE_ERROR', { subscriptionId }, 'Subscription not found in fake Stripe')
    subscription.automaticTax = true
    return structuredClone(subscription)
  }

  async retrieveTaxSettings(): Promise<{ status: string; headOfficePresent: boolean }> {
    return { status: this.taxSettingsStatus, headOfficePresent: this.taxHeadOfficePresent }
  }

  async listTaxRegistrations(): Promise<Array<{ id: string; status: string }>> {
    return this.taxRegistrations.map((row) => ({ ...row }))
  }

  async updateSubscription(input: UpdateSubscriptionInput): Promise<{ subscription: StripeSubscription; invoiceEvent?: StripeEvent; requiresAction?: { clientSecret: string; paymentIntentId: string; invoiceId: string } }> {
    const subscription = this.subscriptions.get(input.subscriptionId)
    if (!subscription) throw new PayvoraError('STRIPE_ERROR', { subscriptionId: input.subscriptionId }, 'Subscription not found')
    if (input.cancelAtPeriodEnd !== undefined) subscription.cancel_at_period_end = input.cancelAtPeriodEnd
    if (input.metadata) subscription.metadata = { ...subscription.metadata, ...input.metadata }
    if (input.pauseCollection) subscription.pause_collection = { behavior: 'void', resumes_at: input.pauseCollection.resumesAt }
    if (input.pauseCollection === null) subscription.pause_collection = null
    if ((input.priceId || input.billingCycleAnchor === 'now') && this.upgradeOutcome === 'requires_action') {
      const invoiceId = createId('in')
      const paymentIntentId = createId('pi')
      return {
        subscription: structuredClone(subscription),
        requiresAction: { clientSecret: `${paymentIntentId}_secret`, paymentIntentId, invoiceId },
      }
    }
    const currentAmount = subscription.items.data[0]?.price.unit_amount ?? 0
    let charged = currentAmount
    if (input.priceId) {
      const price = this.prices.get(input.priceId)
      if (!price) throw new PayvoraError('PRICE_NOT_FOUND')
      const prorated = input.prorationBehavior === 'always_invoice' || input.prorationBehavior === 'create_prorations'
      charged = prorated ? Math.max(0, price.unitAmount - currentAmount) : price.unitAmount
      const base = subscription.items.data[0]
      subscription.items.data = [{ id: base?.id ?? createId('si'), quantity: input.quantity ?? base?.quantity ?? 1, price: { id: price.id, unit_amount: price.unitAmount, currency: price.currency, recurring: price.interval ? { interval: price.interval } : undefined } }]
    }
    if (input.quantity && !input.priceId) {
      const base = subscription.items.data[0]
      if (!base) throw new PayvoraError('STRIPE_ERROR', { subscriptionId: input.subscriptionId }, 'Subscription has no items')
      const previous = base.quantity ?? 1
      base.quantity = input.quantity
      if (!base.id) base.id = createId('si')
      if (prorates(input.prorationBehavior)) {
        this.recordProration(subscription, Math.max(0, input.quantity - previous) * (base.price.unit_amount ?? 0))
      }
    }
    if (input.meteredPriceId) {
      const metered = this.prices.get(input.meteredPriceId)
      if (!metered) throw new PayvoraError('PRICE_NOT_FOUND')
      const licensed = subscription.items.data.filter((item) => item.price.id !== input.meteredPriceId)
      subscription.items.data = [...licensed, { price: { id: metered.id, unit_amount: metered.unitAmount, currency: metered.currency, recurring: metered.interval ? { interval: metered.interval } : undefined } }]
    }
    if (input.billingThresholdMinor && input.billingThresholdMinor > 0) subscription.billingThresholdMinor = input.billingThresholdMinor
    if (input.billingCycleAnchor === 'now') {
      subscription.current_period_end = this.periodEnd(30)
    }
    let invoiceEvent: StripeEvent | undefined
    if (input.priceId || input.billingCycleAnchor === 'now') {
      const price = subscription.items.data[0]?.price
      const early = input.metadata?.payvora_early_renewal === '1'
      const discount = input.couponId ? charged : 0
      const total = Math.max(0, charged - discount)
      invoiceEvent = {
        id: createId('evt'),
        type: 'invoice.paid',
        data: {
          object: {
            id: createId('in'),
            object: 'invoice',
            billing_reason: early ? 'subscription_cycle' : 'subscription_update',
            subscription: subscription.id,
            amount_paid: total,
            subtotal: charged,
            total_discount_amounts: [{ amount: discount }],
            total_taxes: [{ amount: 0 }],
            total,
            currency: price?.currency ?? 'usd',
            metadata: {
              payvora_credit_grant: input.creditGrant ?? 'none',
              payvora_resume: input.metadata?.payvora_resume ?? '',
              payvora_early_renewal: input.metadata?.payvora_early_renewal ?? '',
            },
          },
        },
      }
    }
    return { subscription: structuredClone(subscription), invoiceEvent }
  }

  async addSubscriptionItem(input: { subscriptionId: string; priceId: string; quantity: number; prorationBehavior?: 'none' | 'create_prorations' | 'always_invoice' }): Promise<{ id: string }> {
    const subscription = this.subscriptions.get(input.subscriptionId)
    if (!subscription) throw new PayvoraError('STRIPE_ERROR', { subscriptionId: input.subscriptionId }, 'Subscription not found')
    const price = this.prices.get(input.priceId)
    if (!price) throw new PayvoraError('PRICE_NOT_FOUND')
    const id = createId('si')
    subscription.items.data.push({ id, quantity: input.quantity, price: { id: price.id, unit_amount: price.unitAmount, currency: price.currency, recurring: price.interval ? { interval: price.interval } : undefined } })
    if (prorates(input.prorationBehavior)) {
      this.recordProration(subscription, price.unitAmount * input.quantity)
    }
    return { id }
  }

  async updateSubscriptionItem(input: { itemId: string; quantity: number; prorationBehavior?: 'none' | 'create_prorations' | 'always_invoice' }): Promise<{ id: string }> {
    for (const subscription of this.subscriptions.values()) {
      const item = subscription.items.data.find((entry) => entry.id === input.itemId)
      if (!item) continue
      const previous = item.quantity ?? 1
      item.quantity = input.quantity
      if (prorates(input.prorationBehavior)) {
        this.recordProration(subscription, Math.max(0, input.quantity - previous) * (item.price.unit_amount ?? 0))
      }
      return { id: input.itemId }
    }
    throw new PayvoraError('STRIPE_ERROR', { itemId: input.itemId }, 'Subscription item not found')
  }

  async deleteSubscriptionItem(input: { itemId: string; prorationBehavior?: 'none' | 'create_prorations' | 'always_invoice' }): Promise<{ id: string }> {
    for (const subscription of this.subscriptions.values()) {
      const index = subscription.items.data.findIndex((entry) => entry.id === input.itemId)
      if (index < 0) continue
      subscription.items.data.splice(index, 1)
      if (prorates(input.prorationBehavior)) {
        this.recordProration(subscription, 0)
      }
      return { id: input.itemId }
    }
    throw new PayvoraError('STRIPE_ERROR', { itemId: input.itemId }, 'Subscription item not found')
  }

  async cancelSubscription(input: { subscriptionId: string; invoiceNow?: boolean }): Promise<StripeSubscription> {
    const subscription = this.subscriptions.get(input.subscriptionId)
    if (!subscription) throw new PayvoraError('STRIPE_ERROR', { subscriptionId: input.subscriptionId }, 'Subscription not found')
    subscription.status = 'canceled'
    subscription.cancel_at_period_end = false
    if (input.invoiceNow) this.voidedInvoiceIds.push(createId('in'))
    return structuredClone(subscription)
  }

  async previewUpcomingInvoice(input: { subscriptionId: string; priceId: string; prorationBehavior?: 'none' | 'create_prorations' | 'always_invoice'; billingCycleAnchor?: 'now' }): Promise<{ amountDue: number; currency: string; subtotal: number; discount: number; tax: number; total: number }> {
    const subscription = this.subscriptions.get(input.subscriptionId)
    if (!subscription) throw new PayvoraError('STRIPE_ERROR', { subscriptionId: input.subscriptionId }, 'Subscription not found')
    const next = this.prices.get(input.priceId)
    if (!next) throw new PayvoraError('PRICE_NOT_FOUND')
    const current = subscription.items.data[0]?.price.unit_amount ?? 0
    const amountDue = input.prorationBehavior === 'always_invoice' || input.prorationBehavior === 'create_prorations' ? Math.max(0, next.unitAmount - current) : next.unitAmount
    const rated = subscription.automaticTax ? taxMinor(amountDue, this.rateFor(subscription.customer), next.taxBehavior === 'inclusive' ? 'inclusive' : 'exclusive') : { tax: 0, total: amountDue }
    return { amountDue: rated.total, currency: next.currency, subtotal: amountDue, discount: 0, tax: rated.tax, total: rated.total }
  }

  async voidOpenInvoices(subscriptionId: string): Promise<string[]> {
    const ids: string[] = []
    for (const invoice of this.openInvoices) {
      if (invoice.subscriptionId !== subscriptionId) continue
      if (invoice.status !== 'open' && invoice.status !== 'draft') continue
      if (this.voidedInvoiceIds.includes(invoice.id)) continue
      ids.push(invoice.id)
      this.voidedInvoiceIds.push(invoice.id)
    }
    return ids
  }

  async listPastDueSubscriptions(customerId: string): Promise<Array<{ id: string }>> {
    return [...this.subscriptions.values()]
      .filter((subscription) => subscription.customer === customerId && subscription.status === 'past_due')
      .map((subscription) => ({ id: subscription.id }))
  }

  async payLatestOpenInvoice(input: { customerId: string; subscriptionId: string }): Promise<{ invoiceId: string | null; paid: boolean }> {
    const invoice = this.openInvoices.find((item) => item.subscriptionId === input.subscriptionId && item.customerId === input.customerId && item.status === 'open')
    if (!invoice) return { invoiceId: null, paid: false }
    invoice.status = 'paid'
    const subscription = this.subscriptions.get(input.subscriptionId)
    if (subscription) subscription.status = 'active'
    return { invoiceId: invoice.id, paid: true }
  }

  async payOffSession(input: { customerId: string; priceId: string; quantity: number; metadata?: Record<string, string>; idempotencyKey: string; automaticTax?: boolean; automaticTaxFallback?: boolean }): Promise<{ status: 'paid' | 'failed'; invoiceId: string; amountCents: number; untaxedCode?: string }> {
    const price = this.prices.get(input.priceId)
    if (!price) throw new PayvoraError('PRICE_NOT_FOUND')
    const untaxedCode = this.prepareTax(input.automaticTax, input.automaticTaxFallback)
    const invoiceKey = untaxedCode ? `${input.idempotencyKey}:notax` : input.idempotencyKey
    const invoiceId = `in_${invoiceKey}`
    if (this.offSessionResult !== 'paid') {
      const amountCents = price.unitAmount * input.quantity
      this.voidedInvoiceIds.push(invoiceId)
      this.rememberInvoice({ id: invoiceId, customerId: input.customerId, status: 'void', amountPaid: 0, currency: price.currency, hostedInvoiceUrl: null, invoicePdf: null, periodStart: null, periodEnd: null, paymentIntentId: null, chargeId: null, subtotal: amountCents, discount: 0, tax: 0, total: amountCents, automaticTaxEnabled: false, automaticTaxDisabledReason: null })
      return { status: 'failed', invoiceId, amountCents: 0, untaxedCode }
    }
    const base = price.unitAmount * input.quantity
    const rated = input.automaticTax && !untaxedCode ? taxMinor(base, this.rateFor(input.customerId), price.taxBehavior === 'inclusive' ? 'inclusive' : 'exclusive') : { tax: 0, total: base }
    const amountCents = rated.total
    const paymentIntentId = createId('pi')
    this.paymentIntents.set(paymentIntentId, { id: paymentIntentId, status: 'succeeded', amount: amountCents, currency: price.currency, metadata: {}, idempotencyKey: input.idempotencyKey })
    this.rememberInvoice({ id: invoiceId, customerId: input.customerId, status: 'paid', amountPaid: amountCents, currency: price.currency, hostedInvoiceUrl: `https://invoice.stripe.test/${invoiceId}`, invoicePdf: `https://invoice.stripe.test/${invoiceId}.pdf`, periodStart: null, periodEnd: null, paymentIntentId, chargeId: null, subtotal: base, discount: 0, tax: rated.tax, total: amountCents, automaticTaxEnabled: Boolean(input.automaticTax) && !untaxedCode, automaticTaxDisabledReason: null })
    return { status: 'paid', invoiceId, amountCents, untaxedCode }
  }

  async createCoupon(input: { percentOff?: number; amountOffCents?: number; duration?: string; durationInMonths?: number }): Promise<{ id: string }> {
    const id = createId('coupon')
    this.coupons.set(id, { id, percentOff: input.percentOff, amountOffCents: input.amountOffCents, duration: input.duration, durationInMonths: input.durationInMonths })
    return { id }
  }

  async createPromotionCode(input: { couponId: string; code: string }): Promise<{ id: string; code: string }> {
    const coupon = this.coupons.get(input.couponId)
    if (!coupon) throw new PayvoraError('STRIPE_ERROR', {}, 'Coupon missing')
    const id = createId('promo')
    this.promotionCodes.set(id, { id, code: input.code, couponId: input.couponId, percentOff: coupon.percentOff, amountOffCents: coupon.amountOffCents, active: true })
    return { id, code: input.code }
  }

  async deactivatePromotionCode(promotionCodeId: string): Promise<void> {
    const promo = this.promotionCodes.get(promotionCodeId)
    if (promo) promo.active = false
  }

  async createSubscriptionSchedule(input: { subscriptionId: string; currentPriceId: string; nextPriceId: string; currentPeriodEnd: number }): Promise<{ id: string }> {
    if (!this.subscriptions.has(input.subscriptionId)) throw new PayvoraError('STRIPE_ERROR', { subscriptionId: input.subscriptionId }, 'Subscription not found')
    for (const schedule of this.schedules.values()) {
      if (schedule.subscriptionId === input.subscriptionId && schedule.status === 'active') schedule.status = 'released'
    }
    const id = createId('sched')
    const subscription = this.subscriptions.get(input.subscriptionId)
    const automaticTax = subscription?.automaticTax === true
    this.schedules.set(id, { id, ...input, status: 'active', automaticTax, phases: [{ automaticTax }, { automaticTax }] })
    return { id }
  }

  repriceOpenSessions(customerId: string): void {
    for (const session of this.sessions.values()) {
      if (session.customerId !== customerId || session.status !== 'open' || session.automaticTaxApplied !== true) {
        continue
      }
      const price = this.prices.get(session.priceId)
      if (!price) {
        continue
      }
      const taxable = Math.max(0, session.amountSubtotal - session.amountDiscount)
      const rated = taxMinor(taxable, this.rateFor(customerId), price.taxBehavior === 'inclusive' ? 'inclusive' : 'exclusive')
      session.amountTax = rated.tax
      session.amountTotal = rated.total
    }
  }

  async releaseSubscriptionSchedule(scheduleId: string): Promise<void> {
    const schedule = this.schedules.get(scheduleId)
    if (!schedule || schedule.status !== 'active') throw new PayvoraError('STRIPE_ERROR', { scheduleId }, 'Subscription schedule is not active')
    schedule.status = 'released'
  }

  async retrievePaymentIntent(paymentIntentId: string): Promise<PaymentIntentResult> {
    const intent = this.paymentIntents.get(paymentIntentId)
    if (!intent) throw new PayvoraError('STRIPE_ERROR', { paymentIntentId }, 'PaymentIntent not found')
    return { id: intent.id, status: intent.status, amount: intent.amount, currency: intent.currency }
  }

  async verifySpt(token: string): Promise<SptRecord> {
    const record = this.spt.get(token)
    if (!record) throw new PayvoraError('TOKEN_INVALID')
    if (record.expiresAt && Date.parse(record.expiresAt) < Date.now()) throw new PayvoraError('TOKEN_EXPIRED')
    return { ...record }
  }

  async confirmSptPayment(input: { token: string; amount: number; currency: string; idempotencyKey: string; metadata: Record<string, string> }): Promise<PaymentIntentResult> {
    const existing = [...this.paymentIntents.values()].find((item) => item.idempotencyKey === input.idempotencyKey)
    if (existing) {
      if (existing.status === 'processing') existing.status = 'succeeded'
      return existing
    }
    const record = await this.verifySpt(input.token)
    const bound = Boolean(input.metadata.challengeId || record.challengeId)
    if (record.currency !== input.currency) throw new PayvoraError('TOKEN_INVALID', { reason: 'currency' })
    if (record.amountCap < input.amount || (bound && record.amountCap !== input.amount)) throw new PayvoraError('SPT_AMOUNT_EXCEEDED')
    if (record.used) throw new PayvoraError('TOKEN_INVALID', { reason: 'used' })
    if (bound && record.challengeId !== input.metadata.challengeId) throw new PayvoraError('TOKEN_INVALID', { reason: 'challenge' })
    if (input.metadata.profileId && record.profileId !== input.metadata.profileId) throw new PayvoraError('TOKEN_INVALID', { reason: 'profile' })
    const fail = this.failOnceKeys.delete(input.idempotencyKey)
    const pending = this.pendingOnceKeys.delete(input.idempotencyKey)
    if (!fail) {
      record.used = true
      this.spt.set(input.token, record)
    }
    const intent: PaymentIntentResult & { metadata: Record<string, string>; idempotencyKey: string } = {
      id: createId('pi'),
      status: fail ? 'failed' : pending ? 'processing' : 'succeeded',
      amount: input.amount,
      currency: input.currency,
      metadata: input.metadata,
      idempotencyKey: input.idempotencyKey,
    }
    this.paymentIntents.set(intent.id, intent)
    return intent
  }

  async createSubscriptionFromCharge(input: { customerId: string; priceId: string; metadata: Record<string, string>; trialEnd?: number; automaticTax?: boolean; automaticTaxFallback?: boolean; idempotencyKey?: string }): Promise<StripeSubscription & { untaxedCode?: string }> {
    const price = this.prices.get(input.priceId)
    if (!price) throw new PayvoraError('PRICE_NOT_FOUND')
    const untaxedCode = this.prepareTax(input.automaticTax, input.automaticTaxFallback)
    if (input.trialEnd) this.chargeTrialEnds.push(input.trialEnd)
    const id = createId('sub')
    const subscription: StripeSubscription = {
      id,
      customer: input.customerId,
      status: 'active',
      cancel_at_period_end: false,
      current_period_end: input.trialEnd ?? this.periodEnd(30),
      metadata: metadataWithUntaxed(input.metadata, untaxedCode),
      automaticTax: Boolean(input.automaticTax) && !untaxedCode,
      items: { data: [{ price: { id: price.id, unit_amount: price.unitAmount, recurring: { interval: price.interval ?? 'month' } }, current_period_end: input.trialEnd }] },
    }
    this.subscriptions.set(id, subscription)
    return { ...structuredClone(subscription), untaxedCode }
  }

  async refundPayment(input: { paymentIntentId?: string; chargeId?: string; amount?: number; idempotencyKey: string }): Promise<{ id: string; status: string; amount: number; taxMinor?: number | null }> {
    const intent = input.paymentIntentId ? this.paymentIntents.get(input.paymentIntentId) : undefined
    const amount = input.amount ?? intent?.amount ?? 0
    const id = createId('re')
    this.refunds.push({ id, paymentIntentId: input.paymentIntentId ?? input.chargeId ?? '', amount })
    return { id, status: 'succeeded', amount, taxMinor: null }
  }

  async createCreditNote(input: { invoiceId: string; refundId: string; amount: number }): Promise<{ id: string; taxMinor: number | null }> {
    const invoice = this.invoiceRecords.get(input.invoiceId)
    const taxMinor = invoice?.tax == null || !invoice.total ? invoice?.tax ?? null : Math.round((invoice.tax * input.amount) / invoice.total)
    const id = createId('cn')
    this.creditNotes.push({ id, invoiceId: input.invoiceId, refundId: input.refundId, amount: input.amount, taxMinor })
    return { id, taxMinor }
  }

  completeCheckout(sessionId: string): StripeEvent {
    const session = this.sessions.get(sessionId)
    if (!session) throw new PayvoraError('STRIPE_ERROR', { sessionId }, 'Checkout session not found')
    if (session.status === 'expired') throw new PayvoraError('STRIPE_ERROR', { sessionId }, 'Checkout session expired')
    session.status = 'complete'
    if (session.mode === 'subscription' && !session.subscriptionId) {
      const price = this.prices.get(session.priceId)!
      const extra = session.additionalPriceId ? this.prices.get(session.additionalPriceId) : undefined
      const subscriptionId = createId('sub')
      session.subscriptionId = subscriptionId
      this.subscriptions.set(subscriptionId, {
        id: subscriptionId,
        customer: session.customerId ?? '',
        status: session.trialPeriodDays ? 'trialing' : 'active',
        cancel_at_period_end: false,
        current_period_end: this.periodEnd(session.trialPeriodDays ? session.trialPeriodDays : 30),
        metadata: session.subscriptionMetadata,
        billingThresholdMinor: session.billingThresholdMinor,
        automaticTax: session.automaticTaxApplied === true,
        items: {
          data: [
            { id: createId('si'), quantity: session.quantity, price: { id: price.id, unit_amount: price.unitAmount, recurring: { interval: price.interval ?? 'month' } } },
            ...(extra ? [{ id: createId('si'), quantity: 1, price: { id: extra.id, unit_amount: extra.unitAmount, recurring: { interval: extra.interval ?? 'month' } } }] : []),
            ...(session.additionalLineItems ?? []).flatMap((item) => {
              const addonPrice = this.prices.get(item.priceId)
              if (!addonPrice) return []
              return [{ id: createId('si'), quantity: item.quantity, price: { id: addonPrice.id, unit_amount: addonPrice.unitAmount, currency: addonPrice.currency, recurring: { interval: addonPrice.interval ?? 'month' } } }]
            }),
          ],
        },
      })
      if (session.promotionCodeId) {
        this.attachSubscriptionCoupon(subscriptionId, session.promotionCodeId)
      }
    }
    if (session.mode === 'payment' && !session.paymentIntentId) {
      const intentId = createId('pi')
      session.paymentIntentId = intentId
      this.paymentIntents.set(intentId, {
        id: intentId,
        status: 'succeeded',
        amount: session.amountTotal,
        currency: session.currency,
        metadata: session.metadata,
        idempotencyKey: `checkout:${session.id}`,
      })
    }
    return {
      id: `evt_${session.id}_completed`,
      type: 'checkout.session.completed',
      data: {
        object: {
          id: session.id,
          object: 'checkout.session',
          mode: session.mode,
          customer: session.customerId,
          subscription: session.subscriptionId ?? null,
          payment_intent: session.paymentIntentId ?? null,
          metadata: session.metadata,
          amount_subtotal: session.amountSubtotal,
          amount_total: session.trialPeriodDays ? 0 : session.amountTotal,
          total_details: { amount_discount: session.amountDiscount, amount_tax: session.trialPeriodDays ? 0 : session.amountTax },
          currency: session.currency,
          status: 'complete',
        },
      },
    }
  }

  emitRenewal(subscriptionId: string): StripeEvent {
    const subscription = this.subscriptions.get(subscriptionId)
    if (!subscription) throw new PayvoraError('STRIPE_ERROR', { subscriptionId }, 'Subscription not found')
    this.renewalCount += 1
    const price = subscription.items.data[0]?.price
    const intervalDays = price?.recurring?.interval === 'year' ? 365 : price?.recurring?.interval === 'week' ? 7 : price?.recurring?.interval === 'day' ? 1 : 30
    subscription.current_period_end += intervalDays * 24 * 60 * 60
    const invoiceId = createId('in')
    const parts = this.renewalAmounts(subscription)
    const discount = this.renewalDiscount(subscription.id, parts.licensed)
    const amount = parts.licensed + parts.usage
    const storedPrice = price?.id ? this.prices.get(price.id) : undefined
    const disabledReason = this.renewalTaxDisabledReason
    const net = Math.max(0, amount - discount)
    const rated = !disabledReason && subscription.automaticTax ? taxMinor(net, this.rateFor(subscription.customer), storedPrice?.taxBehavior === 'inclusive' ? 'inclusive' : 'exclusive') : { tax: 0, total: net }
    const paymentIntentId = createId('pi')
    this.paymentIntents.set(paymentIntentId, { id: paymentIntentId, status: 'succeeded', amount: rated.total, currency: 'usd', metadata: {}, idempotencyKey: invoiceId })
    const periodEnd = new Date(subscription.current_period_end * 1000).toISOString()
    this.rememberInvoice({
      id: invoiceId,
      customerId: subscription.customer,
      status: 'paid',
      amountPaid: rated.total,
      currency: price?.currency ?? 'usd',
      hostedInvoiceUrl: `https://invoice.stripe.test/${invoiceId}`,
      invoicePdf: `https://invoice.stripe.test/${invoiceId}.pdf`,
      periodStart: null,
      periodEnd,
      paymentIntentId,
      chargeId: `ch_${invoiceId}`,
      subtotal: amount,
      discount,
      tax: rated.tax,
      total: rated.total,
      automaticTaxEnabled: disabledReason ? false : subscription.automaticTax === true,
      automaticTaxDisabledReason: disabledReason,
    })
    return {
      id: `evt_renew_${subscriptionId}_${this.renewalCount}`,
      type: 'invoice.paid',
      data: {
        object: {
          id: invoiceId,
          billing_reason: 'subscription_cycle',
          subscription: subscriptionId,
          amount_paid: rated.total,
          subtotal: amount,
          total_discount_amounts: [{ amount: discount }],
          total_taxes: [{ amount: rated.tax }],
          total: rated.total,
          currency: price?.currency ?? 'usd',
          metadata: {},
          ...(disabledReason ? { automatic_tax: { enabled: false, disabled_reason: disabledReason } } : subscription.automaticTax ? { automatic_tax: { enabled: true, disabled_reason: null } } : {}),
        },
      },
    }
  }

  emitSubscriptionUpdated(subscriptionId: string, patch: { cancel_at_period_end?: boolean; status?: string; current_period_end?: number }): StripeEvent {
    const subscription = this.subscriptions.get(subscriptionId)
    if (!subscription) throw new PayvoraError('STRIPE_ERROR', { subscriptionId }, 'Subscription not found')
    if (patch.cancel_at_period_end !== undefined) subscription.cancel_at_period_end = patch.cancel_at_period_end
    if (patch.status) subscription.status = patch.status
    if (patch.current_period_end !== undefined) subscription.current_period_end = patch.current_period_end
    return {
      id: createId('evt'),
      type: 'customer.subscription.updated',
      data: { object: { ...subscription, object: 'subscription' } },
    }
  }

  emitSubscriptionDeleted(subscriptionId: string): StripeEvent {
    const subscription = this.subscriptions.get(subscriptionId)
    if (!subscription) throw new PayvoraError('STRIPE_ERROR', { subscriptionId }, 'Subscription not found')
    subscription.status = 'canceled'
    return {
      id: createId('evt'),
      type: 'customer.subscription.deleted',
      data: { object: { ...subscription, object: 'subscription', status: 'canceled' } },
    }
  }

  grantSpt(input: { amountCap: number; currency: string; profileId: string; expiresAt?: string }): string {
    const token = createId('spt')
    this.spt.set(token, { token, amountCap: input.amountCap, currency: input.currency, profileId: input.profileId, expiresAt: input.expiresAt ?? null, used: false })
    return token
  }

  issueMppCredential(challengeId: string, amount: number, currency: string, profileId: string): string {
    const token = createId('spt')
    this.spt.set(token, { token, amountCap: amount, currency, profileId, expiresAt: null, used: false, challengeId })
    return token
  }

  async listInvoices(input: { customerId: string; status?: string; limit?: number }): Promise<StripeInvoice[]> {
    const rows = [...this.invoiceRecords.values()].filter((invoice) => invoice.customerId === input.customerId && (!input.status || invoice.status === input.status))
    return rows.slice(0, input.limit ?? rows.length)
  }

  async retrieveInvoice(invoiceId: string): Promise<StripeInvoice> {
    const invoice = this.invoiceRecords.get(invoiceId)
    if (!invoice) throw new PayvoraError('STRIPE_ERROR', { invoiceId }, 'Invoice not found')
    return invoice
  }

  async listTaxIds(customerId: string): Promise<StripeTaxId[]> {
    return [...this.taxIds.values()].filter((taxId) => taxId.customerId === customerId)
  }

  async createTaxId(input: { customerId: string; type: string; value: string }): Promise<StripeTaxId> {
    const taxId = { id: createId('txi'), customerId: input.customerId, type: input.type, value: input.value }
    this.taxIds.set(taxId.id, taxId)
    return taxId
  }

  async deleteTaxId(input: { customerId: string; taxId: string }): Promise<void> {
    const current = this.taxIds.get(input.taxId)
    if (!current || current.customerId !== input.customerId) throw new PayvoraError('STRIPE_ERROR', { taxId: input.taxId }, 'Tax ID not found')
    this.taxIds.delete(input.taxId)
  }

  async createSetupIntent(input: SetupIntentCreateInput) {
    this.lastSetupIntentAllowedPaymentMethodTypes = normalizeAllowedPaymentMethodTypes(input.allowedPaymentMethodTypes)
    const id = createId('seti')
    const intent = { id, clientSecret: `${id}_secret`, customerId: input.customerId, status: 'requires_payment_method', paymentMethodId: null as string | null, metadata: input.metadata }
    this.setupIntents.set(id, intent)
    return { id, clientSecret: intent.clientSecret, status: intent.status, customerId: input.customerId, paymentMethodId: null, metadata: input.metadata }
  }

  async retrieveSetupIntent(setupIntentId: string) {
    const intent = this.setupIntents.get(setupIntentId)
    if (!intent) throw new PayvoraError('STRIPE_ERROR', { setupIntentId }, 'SetupIntent not found')
    return { id: intent.id, clientSecret: intent.clientSecret, status: intent.status, customerId: intent.customerId, paymentMethodId: intent.paymentMethodId, metadata: intent.metadata }
  }

  async cancelSetupIntent(setupIntentId: string): Promise<void> {
    const intent = this.setupIntents.get(setupIntentId)
    if (!intent) throw new PayvoraError('STRIPE_ERROR', { setupIntentId }, 'SetupIntent not found')
    intent.status = 'canceled'
  }

  async retrievePaymentMethod(paymentMethodId: string) {
    const method = this.paymentMethods.get(paymentMethodId)
    if (!method) throw new PayvoraError('STRIPE_ERROR', { paymentMethodId }, 'Payment method not found')
    return method
  }

  confirmSetupIntent(setupIntentId: string, card: { fingerprint: string; funding: string; paymentMethodId?: string }): { paymentMethodId: string } {
    const intent = this.setupIntents.get(setupIntentId)
    if (!intent) throw new PayvoraError('STRIPE_ERROR', { setupIntentId }, 'SetupIntent not found')
    const paymentMethodId = card.paymentMethodId ?? createId('pm')
    this.paymentMethods.set(paymentMethodId, { id: paymentMethodId, customerId: intent.customerId, fingerprint: card.fingerprint, funding: card.funding })
    intent.status = 'succeeded'
    intent.paymentMethodId = paymentMethodId
    return { paymentMethodId }
  }

  failSetupIntent(setupIntentId: string, failure: { declineCode: string; fingerprint?: string }): StripeEvent {
    const intent = this.setupIntents.get(setupIntentId)
    if (!intent) throw new PayvoraError('STRIPE_ERROR', { setupIntentId }, 'SetupIntent not found')
    intent.status = 'requires_payment_method'
    return {
      id: createId('evt'),
      type: 'setup_intent.setup_failed',
      data: {
        object: {
          id: intent.id,
          object: 'setup_intent',
          status: intent.status,
          customer: intent.customerId,
          metadata: intent.metadata,
          last_setup_error: {
            code: 'card_declined',
            decline_code: failure.declineCode,
            payment_method: { card: { fingerprint: failure.fingerprint ?? null } },
          },
        },
      },
    }
  }

  emitTrialWillEnd(subscriptionId: string): StripeEvent {
    const subscription = this.subscriptions.get(subscriptionId)
    if (!subscription) throw new PayvoraError('STRIPE_ERROR', { subscriptionId }, 'Subscription not found')
    return { id: createId('evt'), type: 'customer.subscription.trial_will_end', data: { object: subscription } }
  }

  completeAuthentication(subscriptionId: string): StripeEvent {
    const subscription = this.subscriptions.get(subscriptionId)
    if (!subscription) throw new PayvoraError('STRIPE_ERROR', { subscriptionId }, 'Subscription not found')
    subscription.status = 'active'
    return {
      id: createId('evt'),
      type: 'invoice.paid',
      data: { object: { id: createId('in'), object: 'invoice', billing_reason: 'subscription_create', subscription: subscriptionId, amount_paid: 0, currency: 'usd', metadata: subscription.metadata } },
    }
  }

  async createSubscriptionOffSession(input: { customerId: string; priceId: string; paymentMethodId: string; metadata: Record<string, string>; offSession: boolean; promotionCodeId?: string; idempotencyKey: string; automaticTax?: boolean; automaticTaxFallback?: boolean }) {
    const untaxedCode = this.prepareTax(input.automaticTax, input.automaticTaxFallback)
    const key = untaxedCode ? `${input.idempotencyKey}:notax` : input.idempotencyKey
    const cached = this.offSessionResults.get(key)
    if (cached && 'error' in cached) throw cached.error
    if (cached && 'status' in cached) return cached
    this.lastOffSessionPriceId = input.priceId
    this.lastOffSessionPromotionCodeId = input.promotionCodeId ?? null
    const next = this.offSessionScript.shift() ?? 'paid'
    if (next !== 'paid' && next !== 'requires_action') {
      const error = new PayvoraError('CARD_DECLINED', { declineCode: next.declineCode })
      this.offSessionResults.set(key, { error })
      throw error
    }
    const price = this.prices.get(input.priceId)
    if (!price) throw new PayvoraError('PRICE_NOT_FOUND', { priceId: input.priceId })
    const subscriptionId = createId('sub')
    const status = next === 'requires_action' ? 'incomplete' : 'active'
    this.subscriptions.set(subscriptionId, {
      id: subscriptionId,
      customer: input.customerId,
      status,
      cancel_at_period_end: false,
      current_period_end: this.periodEnd(30),
      metadata: metadataWithUntaxed(input.metadata, untaxedCode),
      default_payment_method: input.paymentMethodId,
      automaticTax: Boolean(input.automaticTax) && !untaxedCode,
      items: { data: [{ price: { id: price.id, unit_amount: price.unitAmount, currency: price.currency, recurring: { interval: price.interval ?? 'month' } } }] },
    })
    const result = { status: next === 'requires_action' ? 'requires_action' as const : 'active' as const, subscriptionId, clientSecret: next === 'requires_action' ? `${subscriptionId}_secret` : null, untaxedCode }
    this.offSessionResults.set(key, result)
    return result
  }

  async retrieveCustomerTax(customerId: string): Promise<{ status: CustomerTaxStatus }> {
    return { status: this.customerTax.get(customerId) ?? 'supported' }
  }

  private prepareTax(automaticTax?: boolean, fallback?: boolean): string | undefined {
    if (!automaticTax || this.taxOutcome === 'ok') {
      return undefined
    }
    const code = this.taxErrorCode ?? (this.taxOutcome === 'inactive' ? 'stripe_tax_inactive' : 'customer_tax_location_invalid')
    const error = new PayvoraError('STRIPE_ERROR', { type: 'invalid_request_error', code }, 'Tax calculation failed')
    const retry = untaxedRetryCode(error, Boolean(fallback))
    if (retry) {
      return retry
    }
    rethrowTaxFailure(error, true)
  }

  private rateFor(customerId?: string): number {
    if (customerId && this.customerTax.get(customerId) === 'not_collecting') {
      return 0
    }
    if (customerId) {
      const country = this.customers.get(customerId)?.country
      if (country && this.countryRates.has(country)) {
        return this.countryRates.get(country) ?? 0
      }
    }
    return this.taxRateBps
  }

  private rememberInvoice(invoice: StripeInvoice): void {
    this.invoiceRecords.set(invoice.id, invoice)
  }

  private recordProration(subscription: StripeSubscription, subtotal: number): void {
    const total = Math.max(0, subtotal)
    const invoiceId = createId('in')
    this.rememberInvoice({
      id: invoiceId,
      customerId: subscription.customer,
      status: 'paid',
      amountPaid: total,
      currency: subscription.items.data[0]?.price.currency ?? 'usd',
      hostedInvoiceUrl: `https://invoice.stripe.test/${invoiceId}`,
      invoicePdf: null,
      periodStart: null,
      periodEnd: null,
      paymentIntentId: null,
      chargeId: null,
      subtotal: total,
      discount: 0,
      tax: 0,
      total,
    })
  }

  private renewalAmounts(subscription: StripeSubscription): { licensed: number; usage: number } {
    let licensed = 0
    let usage = 0
    for (const item of subscription.items.data) {
      const unit = item.price?.unit_amount ?? 0
      const stored = item.price?.id ? this.prices.get(item.price.id) : undefined
      if (stored?.metered && stored.meterId) {
        const meter = this.meters.get(stored.meterId)
        const pending = meter
          ? this.meterEvents.filter((event) => event.eventName === meter.eventName && event.customerId === subscription.customer && !this.billedMeterEventIds.has(event.identifier))
          : []
        const units = pending.reduce((total, event) => total + event.value, 0)
        for (const event of pending) {
          this.billedMeterEventIds.add(event.identifier)
        }
        usage += Math.max(0, units) * unit
      } else {
        licensed += unit * (item.quantity ?? 1)
      }
    }
    return { licensed, usage }
  }

  private renewalDiscount(subscriptionId: string, subtotal: number): number {
    const coupon = this.subscriptionCoupons.get(subscriptionId)
    if (!coupon || coupon.renewalsLeft <= 0) {
      return 0
    }
    const discount = coupon.percentOff ? Math.floor((subtotal * coupon.percentOff) / 100) : Math.min(subtotal, coupon.amountOffCents ?? 0)
    if (coupon.duration !== 'forever') {
      coupon.renewalsLeft -= 1
    }
    return discount
  }

  private attachSubscriptionCoupon(subscriptionId: string, promotionCodeId: string): void {
    if (this.subscriptionCoupons.has(subscriptionId)) {
      return
    }
    const promo = this.promotionCodes.get(promotionCodeId)
    if (!promo) {
      return
    }
    const coupon = this.coupons.get(promo.couponId)
    const duration = coupon?.duration === 'forever' || coupon?.duration === 'repeating' || coupon?.duration === 'once' ? coupon.duration : 'once'
    const months = coupon?.durationInMonths ?? 1
    const renewalsLeft = duration === 'forever' ? Number.POSITIVE_INFINITY : duration === 'repeating' ? Math.max(0, months - 1) : 0
    this.subscriptionCoupons.set(subscriptionId, {
      percentOff: promo.percentOff,
      amountOffCents: promo.amountOffCents,
      duration,
      renewalsLeft,
    })
  }
}

function prorates(behavior?: string): boolean {
  return behavior === 'always_invoice' || behavior === 'create_prorations'
}
