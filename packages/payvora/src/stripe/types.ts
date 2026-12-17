export interface StripeEvent {
  id: string
  type: string
  api_version?: string
  data: { object: Record<string, any> }
}

export interface StripeSubscription {
  id: string
  customer: string
  status: string
  cancel_at_period_end: boolean
  current_period_end: number
  metadata: Record<string, string>
  items: { data: Array<{ id?: string; quantity?: number; price: { id: string; unit_amount: number; currency?: string; recurring?: { interval: string; interval_count?: number } }; current_period_end?: number }> }
  pause_collection?: { behavior: 'void'; resumes_at: number } | null
  billingThresholdMinor?: number | null
  collection_method?: string
  default_payment_method?: string | null
  cancel_at?: number | null
  automaticTax?: boolean
}

/**
 * Input for a trial or saved-card SetupIntent.
 * Omit `allowedPaymentMethodTypes` to offer the payment methods enabled in the Stripe Dashboard.
 * Pass Stripe type ids such as `card` or `sepa_debit` to allow only that list.
 * The pinned Stripe API rejects `payment_method_types`, so an explicit list is sent as `allowed_payment_method_types`.
 */
export interface SetupIntentCreateInput {
  customerId: string
  metadata: Record<string, string>
  requestThreeDSecure?: 'automatic' | 'challenge'
  mandateOptions?: Record<string, unknown>
  allowedPaymentMethodTypes?: string[]
}

export interface StripeSetupIntent {
  id: string
  clientSecret: string | null
  status: string
  customerId: string | null
  paymentMethodId: string | null
  metadata: Record<string, string>
}

export interface StripePaymentMethod {
  id: string
  customerId: string | null
  fingerprint: string | null
  funding: string | null
}

export interface OffSessionSubscriptionResult {
  status: 'active' | 'requires_action'
  subscriptionId: string
  clientSecret?: string | null
  untaxedCode?: string
}

export interface StripeInvoice {
  id: string
  customerId: string | null
  status: string
  amountPaid: number
  currency: string
  hostedInvoiceUrl: string | null
  invoicePdf: string | null
  periodStart: string | null
  periodEnd: string | null
  paymentIntentId: string | null
  chargeId: string | null
  paymentMethodId?: string | null
  paymentMethodType?: string | null
  subtotal?: number
  discount?: number
  tax?: number
  total?: number
  automaticTaxEnabled?: boolean
  automaticTaxDisabledReason?: string | null
}

export interface StripeTaxId {
  id: string
  customerId: string
  type: string
  value: string
}

export interface PortalFeatures {
  allowCancel?: boolean
  allowPlanSwitch?: boolean
  allowPaymentMethodUpdate?: boolean
  allowInvoiceHistory?: boolean
  allowCustomerUpdate?: boolean
}

export interface UpdateSubscriptionInput {
  subscriptionId: string
  priceId?: string
  cancelAtPeriodEnd?: boolean
  billingCycleAnchor?: 'now'
  prorationBehavior?: 'none' | 'create_prorations' | 'always_invoice'
  metadata?: Record<string, string>
  creditGrant?: 'full' | 'none'
  paymentBehavior?: 'error_if_incomplete' | 'pending_if_incomplete'
  pauseCollection?: { behavior: 'void'; resumesAt: number } | null
  couponId?: string
  meteredPriceId?: string
  billingThresholdMinor?: number | null
  quantity?: number
}

export interface UpdateSubscriptionResult {
  subscription: StripeSubscription
  invoiceEvent?: StripeEvent
  requiresAction?: { clientSecret: string; paymentIntentId: string; invoiceId: string }
}

export interface CheckoutSessionResult {
  id: string
  url: string
  untaxedCode?: string
}

export interface CheckoutSessionSnapshot {
  id: string
  mode?: string
  customer?: string | null
  subscription?: string | null
  payment_intent?: string | null
  metadata?: Record<string, string>
  amount_subtotal?: number | null
  amount_total?: number | null
  total_details?: { amount_discount?: number | null; amount_tax?: number | null } | null
  currency?: string | null
  status?: string
}

export interface WebhookEndpointList {
  object?: string
  data?: unknown[]
  has_more?: boolean
  url?: string
}

export interface InvoicePreview {
  amountDue: number
  currency: string
  subtotal: number
  discount: number
  tax: number
  total: number
}

export interface CreatedPrice {
  id: string
  unitAmount: number
}

export interface SptRecord {
  token: string
  amountCap: number
  currency: string
  profileId: string
  expiresAt: string | null
  used: boolean
  challengeId?: string
}

export interface PaymentIntentResult {
  id: string
  status: 'succeeded' | 'failed' | 'requires_action' | 'processing'
  amount: number
  currency: string
}

export interface StripePort {
  ensureProduct(input: { name: string; existingId?: string | null; metadata?: Record<string, string>; taxCode?: string }): Promise<{ id: string }>
  ensureRecurringPrice(input: {
    productId: string
    unitAmount: number
    currency: string
    interval: 'day' | 'week' | 'month' | 'year'
    intervalCount?: number
    lookupKey: string
    taxBehavior?: 'inclusive' | 'exclusive'
  }): Promise<CreatedPrice>
  ensureOneTimePrice(input: { productId: string; unitAmount: number; currency: string; lookupKey: string; nickname?: string; taxBehavior?: 'inclusive' | 'exclusive' }): Promise<CreatedPrice>
  ensureMeter(input: { displayName: string; eventName: string; existingId?: string | null }): Promise<{ id: string; eventName: string }>
  ensureMeteredRecurringPrice(input: {
    productId: string
    unitAmount: number
    currency: string
    interval: 'day' | 'week' | 'month' | 'year'
    intervalCount?: number
    meterId: string
    lookupKey: string
    taxBehavior?: 'inclusive' | 'exclusive'
  }): Promise<CreatedPrice>
  recordMeterEvent(input: { eventName: string; customerId: string; value: number; identifier: string; timestamp?: number }): Promise<{ identifier: string }>
  createSendInvoiceSubscription(input: {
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
  }): Promise<{ subscriptionId: string; invoiceId: string; hostedInvoiceUrl: string; untaxedCode?: string }>
  chargeSubscriptionAutomatically(input: { subscriptionId: string; paymentMethodId: string }): Promise<void>
  deactivatePrice(priceId: string): Promise<void>
  createCustomer(input: { accountId: string; email?: string; name?: string }): Promise<{ id: string }>
  updateCustomer(input: { customerId: string; email?: string; name?: string }): Promise<{ id: string }>
  listOpenCheckoutSessions(customerId: string): Promise<Array<{ id: string; mode: string; status: string }>>
  listActiveSubscriptions(customerId: string): Promise<Array<{ id: string }>>
  createCheckoutSession(input: {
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
  }): Promise<CheckoutSessionResult>
  expireCheckoutSession(sessionId: string): Promise<void>
  retrieveCheckoutSession(sessionId: string): Promise<CheckoutSessionSnapshot>
  createPortalSession(input: { customerId: string; returnUrl: string; configurationId?: string; features?: PortalFeatures }): Promise<{ url: string; configurationId?: string }>
  retrieveSubscription(subscriptionId: string): Promise<StripeSubscription>
  retrievePrice(priceId: string): Promise<{ id: string; taxBehavior: string; lookupKey: string | null }>
  enableSubscriptionAutomaticTax(subscriptionId: string): Promise<StripeSubscription>
  retrieveTaxSettings(): Promise<{ status: string; headOfficePresent: boolean }>
  listTaxRegistrations(): Promise<Array<{ id: string; status: string }>>
  retrieveCustomerTax(customerId: string): Promise<{ status: 'supported' | 'unrecognized_location' | 'not_collecting' | 'failed' }>
  updateSubscription(input: UpdateSubscriptionInput): Promise<UpdateSubscriptionResult>
  addSubscriptionItem(input: { subscriptionId: string; priceId: string; quantity: number; prorationBehavior?: 'none' | 'create_prorations' | 'always_invoice' }): Promise<{ id: string }>
  updateSubscriptionItem(input: { itemId: string; quantity: number; prorationBehavior?: 'none' | 'create_prorations' | 'always_invoice' }): Promise<{ id: string }>
  deleteSubscriptionItem(input: { itemId: string; prorationBehavior?: 'none' | 'create_prorations' | 'always_invoice' }): Promise<{ id: string }>
  cancelSubscription(input: { subscriptionId: string; invoiceNow?: boolean }): Promise<StripeSubscription>
  previewUpcomingInvoice(input: { subscriptionId: string; priceId: string; prorationBehavior?: 'none' | 'create_prorations' | 'always_invoice'; billingCycleAnchor?: 'now' }): Promise<InvoicePreview>
  voidOpenInvoices(subscriptionId: string): Promise<string[]>
  listPastDueSubscriptions(customerId: string): Promise<Array<{ id: string }>>
  payLatestOpenInvoice(input: { customerId: string; subscriptionId: string }): Promise<{ invoiceId: string | null; paid: boolean }>
  payOffSession(input: { customerId: string; priceId: string; quantity: number; metadata: Record<string, string>; idempotencyKey: string; automaticTax?: boolean; automaticTaxFallback?: boolean }): Promise<{ status: 'paid' | 'failed'; invoiceId: string; amountCents: number; untaxedCode?: string }>
  createCoupon(input: { percentOff?: number; amountOffCents?: number; currency?: string; duration: 'once' | 'repeating' | 'forever'; durationInMonths?: number }): Promise<{ id: string }>
  createPromotionCode(input: { couponId: string; code: string }): Promise<{ id: string; code: string }>
  deactivatePromotionCode(promotionCodeId: string): Promise<void>
  createSubscriptionSchedule(input: { subscriptionId: string; currentPriceId: string; nextPriceId: string; currentPeriodEnd: number }): Promise<{ id: string }>
  releaseSubscriptionSchedule(scheduleId: string): Promise<void>
  verifySpt(token: string): Promise<SptRecord>
  retrievePaymentIntent(paymentIntentId: string): Promise<PaymentIntentResult>
  confirmSptPayment(input: { token: string; amount: number; currency: string; idempotencyKey: string; metadata: Record<string, string> }): Promise<PaymentIntentResult>
  refundPayment(input: { paymentIntentId?: string; chargeId?: string; amount?: number; reason?: string; idempotencyKey: string }): Promise<{ id: string; status: string; amount: number; taxMinor?: number | null }>
  createCreditNote(input: { invoiceId: string; refundId: string; amount: number }): Promise<{ id: string; taxMinor: number | null }>
  createSubscriptionFromCharge(input: { customerId: string; priceId: string; metadata: Record<string, string>; trialEnd?: number; automaticTax?: boolean; automaticTaxFallback?: boolean; idempotencyKey?: string }): Promise<StripeSubscription & { untaxedCode?: string }>
  listInvoices(input: { customerId: string; status?: string; limit?: number }): Promise<StripeInvoice[]>
  retrieveInvoice(invoiceId: string): Promise<StripeInvoice>
  listTaxIds(customerId: string): Promise<StripeTaxId[]>
  createTaxId(input: { customerId: string; type: string; value: string }): Promise<StripeTaxId>
  deleteTaxId(input: { customerId: string; taxId: string }): Promise<void>
  createSetupIntent(input: SetupIntentCreateInput): Promise<StripeSetupIntent>
  retrieveSetupIntent(setupIntentId: string): Promise<StripeSetupIntent>
  cancelSetupIntent(setupIntentId: string): Promise<void>
  retrievePaymentMethod(paymentMethodId: string): Promise<StripePaymentMethod>
  createSubscriptionOffSession(input: {
    customerId: string
    priceId: string
    paymentMethodId: string
    metadata: Record<string, string>
    offSession: boolean
    promotionCodeId?: string
    idempotencyKey: string
    automaticTax?: boolean
    automaticTaxFallback?: boolean
  }): Promise<OffSessionSubscriptionResult>
  listWebhookEndpoints(): Promise<WebhookEndpointList>
}
