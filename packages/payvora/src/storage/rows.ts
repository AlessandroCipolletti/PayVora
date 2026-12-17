export interface PlanRow {
  id: string
  name: string
  slug: string
  creditsPerPeriod: number
  displayOrder: number
  isActive: boolean
  currency: string
  fullMonthlyListAmountCents: number
  discountedMonthlyAmountCents: number
  annualDisplayMonthlyAmountCents: number
  stripeProductId: string | null
  topUpPackCredits: number
  topUpPackAmountCents: number | null
  stripeTopUpPriceId: string | null
  topUpSyncedAmountCents: number | null
  rolloverPolicy: { enabled: boolean; maxRolloverCredits?: number | null; expiresAfterPeriods?: number | null } | null
  overageMode: 'none' | 'auto_top_up' | 'metered'
  stripeMeterId: string | null
  stripeMeterEventName: string | null
  billingThresholdMinor: number | null
  visibility: 'public' | 'private'
  annualCreditReleaseMode: 'upfront' | 'monthly_drip'
  creditsScaleWithSeats: boolean
  taxCode: string | null
  createdAt: string
  updatedAt: string
}

export interface OveragePriceRow {
  id: string
  planId: string
  currency: string
  interval: string
  unitAmountMinor: number
  stripePriceId: string | null
  syncedAmountMinor: number | null
  taxBehavior: string | null
  active: boolean
}

export interface PriceRow {
  id: string
  planId: string
  currency: string
  interval: string
  intervalCount: number
  promotionalAmountCents: number
  listAmountCents: number
  stripePriceId: string | null
  syncedAmountCents: number | null
  taxBehavior: string | null
  active: boolean
}

export interface PackageRow {
  id: string
  name: string
  slug: string
  creditsAmount: number
  amountCents: number
  currency: string
  isActive: boolean
  displayOrder: number
  stripeProductId: string | null
  stripePriceId: string | null
  syncedAmountCents: number | null
  taxCode: string | null
  taxBehavior: string | null
}

export interface OneTimeRow {
  id: string
  name: string
  slug: string
  amountCents: number
  currency: string
  creditsGranted: number
  isActive: boolean
  stripeProductId: string | null
  stripePriceId: string | null
  syncedAmountCents: number | null
  taxCode: string | null
  taxBehavior: string | null
}

export interface AccountRow {
  accountId: string
  stripeCustomerId: string | null
  stripeSubscriptionId: string | null
  planId: string | null
  status: string
  billingInterval: string | null
  currentPeriodEnd: string | null
  cancelAtPeriodEnd: boolean
  creditsBalance: number
  autoPurchaseExtraCredits: boolean
  pendingDowngradePlanId: string | null
  pendingDowngradeInterval: string | null
  stripeScheduleId: string | null
  userId: string | null
  email: string | null
  name: string | null
  metadata: Record<string, string> | null
  canceledReasonCode: string | null
  canceledCustomReason: string | null
  canceledAt: string | null
  pausedAt: string | null
  pauseStartsAt: string | null
  pauseEndsAt: string | null
  lastPauseUsedAt: string | null
  lastSaveOfferAt: string | null
  spendingLimitCredits: number | null
  spendingLimitPeriod: string | null
  overageEnabled: boolean
  meteredOverageCredits: number
  manualPlanLabel: string | null
  manualPlanExpiresAt: string | null
  blockedAt: string | null
  catalogId: string | null
  catalogEntryId: string | null
  creditDebt: number
  seatQuantity: number
}

export type CreditBucket = 'rollover' | 'plan' | 'promo' | 'topup' | 'trial'

export interface CreditLotRow {
  id: string
  accountId: string
  bucket: CreditBucket
  initialAmount: number
  remainingAmount: number
  expiresAt: string | null
  frozen: boolean
  sourceType: string | null
  sourceId: string | null
  createdAt: string
  updatedAt: string
}

export type CreditDripStatus = 'active' | 'completed' | 'canceled'

export interface CreditDripRow {
  id: string
  accountId: string
  stripeSubscriptionId: string | null
  planId: string
  catalogEntryId: string | null
  creditsPerDrip: number
  totalDrips: number
  dripsIssued: number
  periodStart: string
  periodEnd: string | null
  nextDripAt: string
  status: CreditDripStatus
  createdAt: string
  updatedAt: string
}

export type AccountAddonStatus = 'active' | 'removed'

export interface AddonRow {
  id: string
  slug: string
  name: string
  description: string | null
  creditsPerPeriod: number
  currency: string
  amountCents: number
  interval: string
  intervalCount: number
  visibility: 'public' | 'private'
  stripeProductId: string | null
  stripePriceId: string | null
  syncedAmountCents: number | null
  taxCode: string | null
  taxBehavior: string | null
  isActive: boolean
  createdAt: string
  updatedAt: string
}

export interface AccountAddonRow {
  id: string
  accountId: string
  addonId: string
  stripeSubscriptionItemId: string | null
  quantity: number
  status: AccountAddonStatus
  createdAt: string
  updatedAt: string
}

export interface CreditReservationAllocation {
  lotId: string
  bucket: CreditBucket
  amount: number
}

export type CreditReservationStatus = 'held' | 'captured' | 'released' | 'expired'

export interface CreditReservationRow {
  id: string
  accountId: string
  amount: number
  capturedAmount: number
  status: CreditReservationStatus
  reason: string | null
  idempotencyKey: string
  allocations: CreditReservationAllocation[]
  expiresAt: string | null
  settledAt: string | null
  metadata: Record<string, unknown> | null
  createdAt: string
  updatedAt: string
}

export type VoucherKind = 'shared' | 'personal'
export type VoucherGrantMode = 'credits_only' | 'standalone_access_or_credits'

export interface VoucherBatchRow {
  id: string
  name: string
  kind: VoucherKind
  creditsAmount: number
  grantMode: VoucherGrantMode
  expiresAt: string | null
  disabledAt: string | null
  revokedAt: string | null
  metadata: Record<string, unknown> | null
  createdAt: string
  updatedAt: string
}

export interface VoucherRow {
  id: string
  batchId: string
  code: string
  maxRedemptions: number
  redemptionCount: number
  recipientHint: string | null
  disabledAt: string | null
  revokedAt: string | null
  createdAt: string
}

export interface VoucherRedemptionRow {
  id: string
  voucherId: string
  batchId: string
  accountId: string
  lotId: string | null
  creditsGranted: number
  endedAt: string | null
  revokedAt: string | null
  createdAt: string
}

export type TrialStatus = 'pending_card' | 'active' | 'converting' | 'converted' | 'failed' | 'canceled'

export interface TrialRow {
  id: string
  accountId: string
  status: TrialStatus
  setupIntentId: string | null
  paymentMethodId: string | null
  cardFingerprint: string | null
  cardFunding: string | null
  targetPlanId: string | null
  targetInterval: string | null
  currency: string | null
  trialCredits: number
  startsAt: string | null
  endsAt: string | null
  reminderSentAt: string | null
  chargeAttempts: number
  nextChargeAt: string | null
  lastDeclineCode: string | null
  stepDownPlanId: string | null
  autoChargeDiscountCode: string | null
  cancelReason: string | null
  createdAt: string
  updatedAt: string
}

export type CatalogStatus = 'draft' | 'published' | 'archived'

export interface CatalogPrice {
  currency: string
  interval: string
  intervalCount: number
  promotionalAmountCents: number
  listAmountCents: number
  taxBehavior?: string | null
  stripePriceId?: string | null
}

export interface CatalogOverage {
  mode: 'none' | 'auto_top_up' | 'metered'
  billingThresholdMinor?: number | null
  prices?: { currency: string; interval: string; unitAmountMinor: number; taxBehavior?: string | null; stripePriceId?: string | null }[]
}

export interface CatalogTopUp {
  currency: string
  amountCents: number
  credits: number
  taxBehavior?: string | null
  stripePriceId?: string | null
}

export interface CatalogRow {
  id: string
  version: number
  name: string
  status: CatalogStatus
  parentCatalogId: string | null
  isOverlay: boolean
  overlayStartsAt: string | null
  overlayEndsAt: string | null
  configHash: string | null
  metadata: Record<string, unknown> | null
  createdAt: string
  publishedAt: string | null
}

export interface CatalogEntryRow {
  id: string
  catalogId: string
  planId: string
  displayOrder: number
  visibility: 'public' | 'private'
  creditsPerPeriod: number
  prices: CatalogPrice[]
  overage: CatalogOverage | null
  topup: CatalogTopUp | null
  rolloverPolicy: { enabled: boolean; maxRolloverCredits?: number | null; expiresAfterPeriods?: number | null } | null
  discountRules: { codes: string[] } | null
  trialConfig: { trialPeriodDays?: number } | null
  annualCreditReleaseMode: 'upfront' | 'monthly_drip'
  taxCode: string | null
  configHash: string | null
  createdAt: string
}

export interface ListQuery {
  q?: string
  cursor?: string
  limit?: number
  accountId?: string
  planId?: string
  packageId?: string
  oneTimePriceId?: string
  type?: string
  from?: string
  to?: string
}

export interface CurrencyPriceRow {
  id: string
  parentId: string
  currency: string
  amountCents: number
  creditsGranted: number
  stripePriceId: string | null
  syncedAmountCents: number | null
  taxBehavior: string | null
  active: boolean
}

export interface Page<T> {
  items: T[]
  nextCursor: string | null
}

export interface LedgerRow {
  id: string
  accountId: string
  kind: string
  amount: number
  balanceAfter: number
  idempotencyKey: string
  reason: string | null
  metadata: Record<string, unknown> | null
  createdAt: string
}

export type TaxStatus = 'taxed' | 'untaxed' | 'not_applicable' | 'unknown'

export interface PaymentRow {
  id: string
  accountId: string | null
  orderId: string | null
  type: string
  amountCents: number
  currency: string
  providerObjectId: string | null
  planId: string | null
  packageId: string | null
  oneTimePriceId: string | null
  channel: string | null
  metadata: Record<string, unknown> | null
  refundedAmountCents: number
  disputedAmountCents: number
  disputeStatus: string | null
  reportingCurrency: string | null
  reportingAmountCents: number | null
  reportingRefundedCents: number | null
  reportingDisputedCents: number | null
  subtotalMinor: number | null
  discountMinor: number | null
  taxMinor: number | null
  totalMinor: number | null
  taxBehavior: string | null
  taxStatus: TaxStatus
  taxEstimated: boolean
  reportingTotalCents: number | null
  reportingTaxCents: number | null
  createdAt: string
}

export interface AuditRow {
  id: string
  accountId: string | null
  actorType: string
  action: string
  payload: unknown
  createdAt: string
}

export interface DiscountRow {
  id: string
  code: string
  kind: string
  usageMode: string
  percentOff: number | null
  amountOffCents: number | null
  currency: string | null
  stripeCouponId: string | null
  stripePromotionCodeId: string | null
  isActive: boolean
  expiresAt: string | null
  maxRedemptions: number | null
  appliesToSubscription: boolean
  appliesToCreditPackage: boolean
  restrictedPlanId: string | null
  duration: string
  durationInMonths: number | null
  restrictedPlanIds: string[]
  policy: string
  appliesToOneTime: boolean
}

export interface DiscountRedemptionRow {
  id: string
  discountCodeId: string
  accountId: string
  userId: string | null
  context: string
  stripeCheckoutSessionId: string | null
  subtotalCents: number
  discountAmountCents: number
  amountPaidCents: number
  currency: string
  createdAt: string
}

export interface PurchaseRow {
  id: string
  kind: string
  orderId: string | null
  accountId: string | null
  targetId: string
  billingInterval: string | null
  amountMinor: number
  currency: string
  state: string
  channel: string | null
  paymentIntentId: string | null
  checkoutSessionId: string | null
  checkoutUrl: string | null
  idempotencyKey: string | null
  promotionCode: string | null
  metadata: unknown
  refundedMinor: number
  disputeStatus: string | null
  subtotalMinor: number | null
  discountMinor: number | null
  taxMinor: number | null
  totalMinor: number | null
  taxBehavior: string | null
  taxStatus: TaxStatus
  reportingTotalMinor: number | null
  reportingTaxMinor: number | null
  createdAt: string
  updatedAt: string
}

export interface OrderCreateResult {
  orderId: string
  paymentStatus: string
  fulfillmentStatus: string
  totalMinor: number
  currency: string
  accessTokenReturned: boolean
  accessToken?: string
}

export interface PublicOrder {
  orderId: string
  paymentStatus: string
  fulfillmentStatus: string
  orderStatus: string
  totalMinor: number
  subtotalMinor: number | null
  discountMinor: number | null
  taxMinor: number | null
  taxBehavior: string | null
  taxStatus: string
  currency: string
  result: unknown
}

export interface OrderRow {
  id: string
  quoteId: string | null
  accessTokenHash: string
  idempotencyKey: string | null
  paymentStatus: string
  fulfillmentStatus: string
  orderStatus: string
  totalMinor: number
  currency: string
  result: unknown
  refundedMinor: number
  disputeStatus: string | null
  subtotalMinor: number | null
  discountMinor: number | null
  taxMinor: number | null
  taxBehavior: string | null
  taxStatus: TaxStatus
  reportingTotalMinor: number | null
  reportingTaxMinor: number | null
  createdAt: string
  updatedAt: string
}

export interface AttemptRow {
  id: string
  orderId: string
  channel: string
  state: string
  amount: number
  currency: string
  paymentIntentId: string | null
  checkoutSessionId: string | null
  checkoutUrl: string | null
  idempotencyKey: string | null
  updatedAt: string
  createdAt: string
}

export interface ServiceRow {
  id: string
  version: string
  description: string
  inputSchema: Record<string, unknown>
  pricing: { taxBehavior?: string | null; taxCode?: string | null }
  fulfillmentMode: string
  active: boolean
}

export interface OutboxRow {
  id: string
  aggregateId: string
  kind: string
  payload: unknown
  createdAt: string
  accountId: string | null
  status: string
  attempts: number
  maxAttempts: number
  nextAttemptAt: string | null
  lastError: string | null
  correlationId: string | null
  publishedAt: string | null
}

export interface ClaimedOutboxRow extends OutboxRow {
  leaseOwner: string
  event: unknown
}

export interface QuoteRow {
  id: string
  serviceId: string | null
  serviceVersion: string
  input: Record<string, unknown>
  inputDigest: string
  subtotal: number
  tax: number
  total: number
  currency: string
  expiresAt: string
  consumedByOrderId: string | null
  oneTimePriceId: string | null
  accountId: string | null
  quoteKind: string
}

export interface ChallengeRow {
  id: string
  orderId: string
  attemptId: string
  purchaseId: string | null
  bindingDigest: string
  amount: number
  currency: string
  expiresAt: string
  state: string
  receipt: unknown
}

export interface JobRow {
  id: string
  orderId: string
  status: string
  attempts: number
  attemptToken: number
}

export interface IdempotencyRecord {
  digest: string
  status: number
  response: unknown
}

export interface UpgradeAttemptRow {
  id: string
  account_id: string
  from_plan_id: string | null
  to_plan_id: string
  to_interval: string
  stripe_invoice_id: string | null
  failure_code: string
  created_at: string
  resolved_at: string | null
}

export interface StaleAttemptRow {
  id: string
  order_id: string
  channel: string
  state: string
  updated_at: string
  checkout_session_id: string | null
}

export interface DiscountWrite {
  code: string
  kind: string
  usageMode: string
  percentOff?: number | null
  amountOffCents?: number | null
  currency?: string | null
  isActive?: boolean
  expiresAt?: string | null
  maxRedemptions?: number | null
  appliesToSubscription?: boolean
  appliesToCreditPackage?: boolean
  restrictedPlanId?: string | null
  duration?: string | null
  durationInMonths?: number | null
  restrictedPlanIds?: string[] | null
  policy?: string | null
  appliesToOneTime?: boolean
}

export interface RedemptionWrite {
  discountCodeId: string
  accountId: string
  userId?: string | null
  context: string
  sessionId: string
  subtotalCents: number
  discountAmountCents: number
  amountPaidCents: number
  currency: string
}

export interface QuoteWrite {
  id: string
  serviceId: string | null
  serviceVersion: string
  input: unknown
  inputDigest: string
  subtotal: number
  tax: number
  total: number
  currency: string
  expiresAt: string
  oneTimePriceId?: string | null
  accountId?: string | null
  quoteKind?: string | null
}

export interface OrderWrite {
  id: string
  quoteId: string | null
  accessTokenHash: string
  idempotencyKey?: string | null
  total: number
  currency: string
}

export interface AttemptWrite {
  id: string
  orderId: string
  channel: string
  state: string
  amount: number
  currency: string
  paymentIntentId?: string | null
  checkoutSessionId?: string | null
  idempotencyKey?: string | null
}

export interface ChallengeWrite {
  id: string
  orderId: string
  attemptId: string
  purchaseId?: string | null
  bindingDigest: string
  amount: number
  currency: string
  expiresAt: string
  state: string
}
