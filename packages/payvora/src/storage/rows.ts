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
