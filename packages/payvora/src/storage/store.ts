import { createId, nowIso } from '../ids.js'
import { schemaSql } from './schema.js'
import type { SqlDriver } from './driver.js'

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
  stripePriceId?: string | null
}

export interface CatalogOverage {
  mode: 'none' | 'auto_top_up' | 'metered'
  billingThresholdMinor?: number | null
  prices?: { currency: string; interval: string; unitAmountMinor: number; stripePriceId?: string | null }[]
}

export interface CatalogTopUp {
  currency: string
  amountCents: number
  credits: number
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

function readAggregate(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null
  const record = data as Record<string, unknown>
  if (typeof record.orderId === 'string') return record.orderId
  if (typeof record.purchaseId === 'string') return record.purchaseId
  return null
}

function mapOutboxSummary(row: any) {
  return {
    id: row.id,
    aggregateId: row.aggregate_id,
    kind: row.kind,
    payload: JSON.parse(row.payload_json),
    createdAt: row.created_at,
    accountId: row.account_id ?? null,
    status: row.status,
    attempts: Number(row.attempts ?? 0),
    maxAttempts: Number(row.max_attempts ?? 8),
    nextAttemptAt: row.next_attempt_at ?? null,
    lastError: row.last_error ?? null,
    correlationId: row.correlation_id ?? null,
    publishedAt: row.published_at ?? null,
  }
}

function page<T>(rows: any[], limit: number, map: (row: any) => T, idOf: (row: any) => string): Page<T> {
  const slice = rows.slice(0, limit)
  const last = slice.at(-1)
  const next = rows.length > limit && last ? encodeCursor(last.created_at, idOf(last)) : null
  return { items: slice.map(map), nextCursor: next }
}

function mapPayment(row: any) {
  return {
    id: row.id,
    accountId: row.account_id,
    orderId: row.order_id,
    type: row.type,
    amountCents: Number(row.amount_cents),
    currency: row.currency,
    providerObjectId: row.provider_object_id,
    planId: row.plan_id ?? null,
    packageId: row.package_id ?? null,
    oneTimePriceId: row.one_time_price_id ?? null,
    channel: row.channel ?? null,
    metadata: row.metadata_json ? JSON.parse(row.metadata_json) : null,
    refundedAmountCents: Number(row.refunded_amount_cents ?? 0),
    disputedAmountCents: Number(row.disputed_amount_cents ?? 0),
    disputeStatus: row.dispute_status ?? null,
    reportingCurrency: row.reporting_currency ?? null,
    reportingAmountCents: row.reporting_amount_cents == null ? null : Number(row.reporting_amount_cents),
    reportingRefundedCents: row.reporting_refunded_cents == null ? null : Number(row.reporting_refunded_cents),
    reportingDisputedCents: row.reporting_disputed_cents == null ? null : Number(row.reporting_disputed_cents),
    createdAt: row.created_at,
  }
}

function mapRedemption(row: any) {
  return {
    id: row.id,
    discountCodeId: row.discount_code_id,
    accountId: row.account_id,
    userId: row.user_id,
    context: row.context,
    stripeCheckoutSessionId: row.stripe_checkout_session_id,
    subtotalCents: Number(row.subtotal_cents),
    discountAmountCents: Number(row.discount_amount_cents),
    amountPaidCents: Number(row.amount_paid_cents),
    currency: row.currency,
    createdAt: row.created_at,
  }
}

function mapAudit(row: any) {
  return { id: row.id, accountId: row.account_id, actorType: row.actor_type, action: row.action, payload: JSON.parse(row.payload_json), createdAt: row.created_at }
}

function bit(value: unknown): boolean {
  return value === 1 || value === true || value === '1'
}

function mapPlan(row: any): PlanRow {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    creditsPerPeriod: Number(row.credits_per_period),
    displayOrder: Number(row.display_order),
    isActive: bit(row.is_active),
    currency: row.currency,
    fullMonthlyListAmountCents: Number(row.full_monthly_list_amount_cents),
    discountedMonthlyAmountCents: Number(row.discounted_monthly_amount_cents),
    annualDisplayMonthlyAmountCents: Number(row.annual_display_monthly_amount_cents),
    stripeProductId: row.stripe_product_id,
    topUpPackCredits: Number(row.top_up_pack_credits),
    topUpPackAmountCents: row.top_up_pack_amount_cents == null ? null : Number(row.top_up_pack_amount_cents),
    stripeTopUpPriceId: row.stripe_top_up_price_id,
    topUpSyncedAmountCents: row.top_up_synced_amount_cents == null ? null : Number(row.top_up_synced_amount_cents),
    rolloverPolicy: parseRollover(row.rollover_policy_json),
    overageMode: row.overage_mode === 'none' || row.overage_mode === 'metered' ? row.overage_mode : 'auto_top_up',
    stripeMeterId: row.stripe_meter_id ?? null,
    stripeMeterEventName: row.stripe_meter_event_name ?? null,
    billingThresholdMinor: row.billing_threshold_minor == null ? null : Number(row.billing_threshold_minor),
    visibility: row.visibility === 'private' ? 'private' : 'public',
    annualCreditReleaseMode: row.annual_credit_release_mode === 'monthly_drip' ? 'monthly_drip' : 'upfront',
    creditsScaleWithSeats: bit(row.credits_scale_with_seats),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function mapPrice(row: any): PriceRow {
  return {
    id: row.id,
    planId: row.plan_id,
    currency: row.currency,
    interval: row.interval,
    intervalCount: Number(row.interval_count ?? 1),
    promotionalAmountCents: Number(row.promotional_amount_cents),
    listAmountCents: Number(row.list_amount_cents),
    stripePriceId: row.stripe_price_id,
    syncedAmountCents: row.synced_amount_cents == null ? null : Number(row.synced_amount_cents),
    active: bit(row.active),
  }
}

function mapPackage(row: any): PackageRow {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    creditsAmount: Number(row.credits_amount),
    amountCents: Number(row.amount_cents),
    currency: row.currency,
    isActive: bit(row.is_active),
    displayOrder: Number(row.display_order),
    stripeProductId: row.stripe_product_id,
    stripePriceId: row.stripe_price_id,
    syncedAmountCents: row.synced_amount_cents == null ? null : Number(row.synced_amount_cents),
  }
}

function mapOneTime(row: any): OneTimeRow {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    amountCents: Number(row.amount_cents),
    currency: row.currency,
    creditsGranted: Number(row.credits_granted),
    isActive: bit(row.is_active),
    stripeProductId: row.stripe_product_id,
    stripePriceId: row.stripe_price_id,
    syncedAmountCents: row.synced_amount_cents == null ? null : Number(row.synced_amount_cents),
  }
}

function mapAccount(row: any): AccountRow {
  return {
    accountId: row.account_id,
    stripeCustomerId: row.stripe_customer_id,
    stripeSubscriptionId: row.stripe_subscription_id,
    planId: row.plan_id,
    status: row.status,
    billingInterval: row.billing_interval,
    currentPeriodEnd: row.current_period_end,
    cancelAtPeriodEnd: bit(row.cancel_at_period_end),
    creditsBalance: Number(row.credits_balance),
    autoPurchaseExtraCredits: bit(row.auto_purchase_extra_credits),
    pendingDowngradePlanId: row.pending_downgrade_plan_id,
    pendingDowngradeInterval: row.pending_downgrade_interval,
    stripeScheduleId: row.stripe_schedule_id ?? null,
    userId: row.user_id,
    email: row.email ?? null,
    name: row.name ?? null,
    metadata: parseMetadata(row.metadata_json),
    canceledReasonCode: row.canceled_reason_code ?? null,
    canceledCustomReason: row.canceled_custom_reason ?? null,
    canceledAt: row.canceled_at ?? null,
    pausedAt: row.paused_at ?? null,
    pauseStartsAt: row.pause_starts_at ?? null,
    pauseEndsAt: row.pause_ends_at ?? null,
    lastPauseUsedAt: row.last_pause_used_at ?? null,
    lastSaveOfferAt: row.last_save_offer_at ?? null,
    spendingLimitCredits: row.spending_limit_credits == null ? null : Number(row.spending_limit_credits),
    spendingLimitPeriod: row.spending_limit_period ?? null,
    overageEnabled: bit(row.overage_enabled),
    meteredOverageCredits: Number(row.metered_overage_credits ?? 0),
    manualPlanLabel: row.manual_plan_label ?? null,
    manualPlanExpiresAt: row.manual_plan_expires_at ?? null,
    blockedAt: row.blocked_at ?? null,
    catalogId: row.catalog_id ?? null,
    catalogEntryId: row.catalog_entry_id ?? null,
    creditDebt: Number(row.credit_debt ?? 0),
    seatQuantity: Math.max(1, Number(row.seat_quantity ?? 1)),
  }
}

function mapCatalog(row: any): CatalogRow {
  return {
    id: row.id,
    version: Number(row.version),
    name: row.name,
    status: row.status,
    parentCatalogId: row.parent_catalog_id ?? null,
    isOverlay: bit(row.is_overlay),
    overlayStartsAt: row.overlay_starts_at ?? null,
    overlayEndsAt: row.overlay_ends_at ?? null,
    configHash: row.config_hash ?? null,
    metadata: parseJson(row.metadata_json),
    createdAt: row.created_at,
    publishedAt: row.published_at ?? null,
  }
}

function mapCatalogEntry(row: any): CatalogEntryRow {
  return {
    id: row.id,
    catalogId: row.catalog_id,
    planId: row.plan_id,
    displayOrder: Number(row.display_order ?? 0),
    visibility: row.visibility === 'private' ? 'private' : 'public',
    creditsPerPeriod: Number(row.credits_per_period),
    prices: parseJson(row.prices_json) ?? [],
    overage: parseJson(row.overage_json),
    topup: parseJson(row.topup_json),
    rolloverPolicy: parseJson(row.rollover_policy_json),
    discountRules: parseJson(row.discount_rules_json),
    trialConfig: parseJson(row.trial_config_json),
    annualCreditReleaseMode: row.annual_credit_release_mode === 'monthly_drip' ? 'monthly_drip' : 'upfront',
    configHash: row.config_hash ?? null,
    createdAt: row.created_at,
  }
}

function parseJson<T>(value: unknown): T | null {
  if (!value || typeof value !== 'string') return null
  try {
    return JSON.parse(value) as T
  } catch {
    return null
  }
}

function parseRollover(value: unknown): PlanRow['rolloverPolicy'] {
  if (!value || typeof value !== 'string') return null
  try {
    const parsed = JSON.parse(value) as PlanRow['rolloverPolicy']
    if (!parsed || typeof parsed.enabled !== 'boolean') return null
    return parsed
  } catch {
    return null
  }
}

function mapLot(row: any): CreditLotRow {
  return {
    id: row.id,
    accountId: row.account_id,
    bucket: row.bucket,
    initialAmount: Number(row.initial_amount),
    remainingAmount: Number(row.remaining_amount),
    expiresAt: row.expires_at ?? null,
    frozen: bit(row.frozen),
    sourceType: row.source_type ?? null,
    sourceId: row.source_id ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function mapReservation(row: any): CreditReservationRow {
  const allocations = row.allocations_json ? JSON.parse(row.allocations_json) : []
  return {
    id: row.id,
    accountId: row.account_id,
    amount: Number(row.amount),
    capturedAmount: Number(row.captured_amount ?? 0),
    status: row.status,
    reason: row.reason ?? null,
    idempotencyKey: row.idempotency_key,
    allocations: Array.isArray(allocations) ? allocations : [],
    expiresAt: row.expires_at ?? null,
    settledAt: row.settled_at ?? null,
    metadata: row.metadata_json ? JSON.parse(row.metadata_json) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function mapVoucherBatch(row: any): VoucherBatchRow {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    creditsAmount: Number(row.credits_amount),
    grantMode: row.grant_mode,
    expiresAt: row.expires_at ?? null,
    disabledAt: row.disabled_at ?? null,
    revokedAt: row.revoked_at ?? null,
    metadata: row.metadata_json ? JSON.parse(row.metadata_json) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function mapVoucher(row: any): VoucherRow {
  return {
    id: row.id,
    batchId: row.batch_id,
    code: row.code,
    maxRedemptions: Number(row.max_redemptions),
    redemptionCount: Number(row.redemption_count),
    recipientHint: row.recipient_hint ?? null,
    disabledAt: row.disabled_at ?? null,
    revokedAt: row.revoked_at ?? null,
    createdAt: row.created_at,
  }
}

function mapVoucherRedemption(row: any): VoucherRedemptionRow {
  return {
    id: row.id,
    voucherId: row.voucher_id,
    batchId: row.batch_id,
    accountId: row.account_id,
    lotId: row.lot_id ?? null,
    creditsGranted: Number(row.credits_granted),
    endedAt: row.ended_at ?? null,
    revokedAt: row.revoked_at ?? null,
    createdAt: row.created_at,
  }
}

function mapTrial(row: any): TrialRow {
  return {
    id: row.id,
    accountId: row.account_id,
    status: row.status,
    setupIntentId: row.setup_intent_id ?? null,
    paymentMethodId: row.payment_method_id ?? null,
    cardFingerprint: row.card_fingerprint ?? null,
    cardFunding: row.card_funding ?? null,
    targetPlanId: row.target_plan_id ?? null,
    targetInterval: row.target_interval ?? null,
    currency: row.currency ?? null,
    trialCredits: Number(row.trial_credits ?? 0),
    startsAt: row.starts_at ?? null,
    endsAt: row.ends_at ?? null,
    reminderSentAt: row.reminder_sent_at ?? null,
    chargeAttempts: Number(row.charge_attempts ?? 0),
    nextChargeAt: row.next_charge_at ?? null,
    lastDeclineCode: row.last_decline_code ?? null,
    stepDownPlanId: row.step_down_plan_id ?? null,
    autoChargeDiscountCode: row.auto_charge_discount_code ?? null,
    cancelReason: row.cancel_reason ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function parseMetadata(value: unknown): Record<string, string> | null {
  if (!value || typeof value !== 'string') return null
  try {
    const parsed = JSON.parse(value) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object') return null
    const metadata: Record<string, string> = {}
    for (const [key, item] of Object.entries(parsed)) {
      if (typeof item === 'string') metadata[key] = item
    }
    return metadata
  } catch {
    return null
  }
}

function clampLimit(limit?: number): number {
  if (!Number.isInteger(limit) || !limit || limit < 1) return 50
  return Math.min(limit, 100)
}

function decodeCursor(cursor?: string): { createdAt: string; id: string } | null {
  if (!cursor) return null
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { createdAt?: string; id?: string }
    if (parsed.createdAt && parsed.id) return { createdAt: parsed.createdAt, id: parsed.id }
  } catch {
    return null
  }
  return null
}

function encodeCursor(createdAt: string, id: string): string {
  return Buffer.from(JSON.stringify({ createdAt, id })).toString('base64url')
}

function likeTerm(q?: string): string | null {
  const term = q?.trim()
  return term ? `%${term}%` : null
}

export class PayvoraStore {
  migrated = false
  reportAmount: ((currency: string, amountCents: number, at: string) => { currency: string; amountCents: number } | null) | null = null
  readonly db: SqlDriver
  private readonly clock: () => Date

  constructor(db: SqlDriver, clock: () => Date = () => new Date()) {
    this.db = db
    this.clock = clock
  }

  private iso(): string {
    return nowIso(this.clock())
  }

  transaction<T>(fn: () => Promise<T>): Promise<T> {
    return this.db.transaction(fn)
  }

  async schemaVersion(): Promise<number> {
    try {
      const row = await this.db.get<{ version: number }>('SELECT version FROM payvora_schema_migrations ORDER BY version DESC LIMIT 1')
      return row ? Number(row.version) : 0
    } catch {
      return 0
    }
  }

  private quoteIdent(name: string): string {
    if (name !== 'interval') return name
    if (this.db.dialect === 'mysql') return '`interval`'
    if (this.db.dialect === 'postgres') return '"interval"'
    return name
  }

  async migrate(): Promise<void> {
    await this.db.exec(schemaSql(this.db.dialect))
    let version = await this.schemaVersion()
    if (version < 1) {
      await this.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [1, this.iso()])
      version = 1
    }
    if (version < 2) {
      await this.addColumn('payvora_accounts', 'stripe_schedule_id', this.db.dialect === 'mysql' ? 'VARCHAR(64)' : 'TEXT')
      await this.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [2, this.iso()])
      version = 2
    }
    if (version < 3) {
      await this.addColumn('payvora_payment_attempts', 'checkout_url', 'TEXT')
      await this.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [3, this.iso()])
      version = 3
    }
    if (version < 4) {
      await this.addColumn('payvora_jobs', 'lease_until', 'TEXT')
      await this.addColumn('payvora_jobs', 'lease_owner', 'TEXT')
      await this.addColumn('payvora_jobs', 'attempt_token', 'INTEGER NOT NULL DEFAULT 0')
      await this.addColumn('payvora_orders', 'dispute_status', 'TEXT')
      await this.addColumn('payvora_payment_logs', 'plan_id', 'TEXT')
      await this.addColumn('payvora_payment_logs', 'package_id', 'TEXT')
      await this.addColumn('payvora_payment_logs', 'one_time_price_id', 'TEXT')
      await this.addColumn('payvora_payment_logs', 'channel', 'TEXT')
      await this.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [4, this.iso()])
      version = 4
    }
    if (version < 5) {
      await this.addColumn('payvora_quotes', 'one_time_price_id', 'TEXT')
      await this.addColumn('payvora_quotes', 'account_id', 'TEXT')
      await this.addColumn('payvora_quotes', 'quote_kind', 'TEXT')
      await this.addColumn('payvora_challenges', 'purchase_id', 'TEXT')
      await this.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [5, this.iso()])
      version = 5
    }
    if (version < 6) {
      await this.addColumn('payvora_webhook_inbox', 'status', "VARCHAR(32) NOT NULL DEFAULT 'received'")
      await this.addColumn('payvora_webhook_inbox', 'error_message', 'TEXT')
      await this.addColumn('payvora_accounts', 'email', 'TEXT')
      await this.addColumn('payvora_accounts', 'name', 'TEXT')
      await this.addColumn('payvora_accounts', 'metadata_json', 'TEXT')
      await this.db.run(`UPDATE payvora_webhook_inbox SET status = CASE WHEN handled_at IS NULL THEN 'received' ELSE 'handled' END WHERE status IS NULL OR status = ''`)
      await this.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [6, this.iso()])
      version = 6
    }
    if (version < 7) {
      await this.addColumn('payvora_outbox', 'account_id', 'TEXT')
      await this.addColumn('payvora_outbox', 'status', "VARCHAR(32) NOT NULL DEFAULT 'pending'")
      await this.addColumn('payvora_outbox', 'attempts', 'INTEGER NOT NULL DEFAULT 0')
      await this.addColumn('payvora_outbox', 'max_attempts', 'INTEGER NOT NULL DEFAULT 8')
      await this.addColumn('payvora_outbox', 'next_attempt_at', 'TEXT')
      await this.addColumn('payvora_outbox', 'last_error', 'TEXT')
      await this.addColumn('payvora_outbox', 'lease_until', 'TEXT')
      await this.addColumn('payvora_outbox', 'lease_owner', 'TEXT')
      await this.addColumn('payvora_outbox', 'correlation_id', 'TEXT')
      await this.db.run(`UPDATE payvora_outbox SET status='published' WHERE published_at IS NOT NULL AND (status IS NULL OR status='' OR status='pending')`)
      await this.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [7, this.iso()])
      version = 7
    }
    if (version < 8) {
      await this.addColumn('payvora_accounts', 'canceled_reason_code', 'TEXT')
      await this.addColumn('payvora_accounts', 'canceled_custom_reason', 'TEXT')
      await this.addColumn('payvora_accounts', 'canceled_at', 'TEXT')
      await this.addColumn('payvora_accounts', 'paused_at', 'TEXT')
      await this.addColumn('payvora_accounts', 'pause_starts_at', 'TEXT')
      await this.addColumn('payvora_accounts', 'pause_ends_at', 'TEXT')
      await this.addColumn('payvora_accounts', 'last_pause_used_at', 'TEXT')
      await this.addColumn('payvora_accounts', 'last_save_offer_at', 'TEXT')
      await this.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [8, this.iso()])
      version = 8
    }
    if (version < 9) {
      await this.addColumn('payvora_plans', 'rollover_policy_json', 'TEXT')
      await this.addColumn('payvora_accounts', 'spending_limit_credits', 'INTEGER')
      await this.addColumn('payvora_accounts', 'spending_limit_period', 'TEXT')
      const balances = await this.db.all<{ account_id: string; credits_balance: number }>('SELECT account_id, credits_balance FROM payvora_accounts WHERE credits_balance > 0')
      for (const row of balances) {
        const existing = await this.db.get('SELECT id FROM payvora_credit_lots WHERE account_id=? LIMIT 1', [row.account_id])
        if (existing) continue
        const ts = this.iso()
        await this.db.run(
          `INSERT INTO payvora_credit_lots (id, account_id, bucket, initial_amount, remaining_amount, frozen, source_type, created_at, updated_at) VALUES (?, ?, 'plan', ?, ?, 0, 'backfill', ?, ?)`,
          [createId('lot'), row.account_id, Number(row.credits_balance), Number(row.credits_balance), ts, ts],
        )
      }
      await this.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [9, this.iso()])
      version = 9
    }
    if (version < 10) {
      await this.addColumn('payvora_payment_logs', 'refunded_amount_cents', 'INTEGER NOT NULL DEFAULT 0')
      await this.addColumn('payvora_payment_logs', 'disputed_amount_cents', 'INTEGER NOT NULL DEFAULT 0')
      await this.addColumn('payvora_payment_logs', 'dispute_status', 'TEXT')
      await this.addColumn('payvora_payment_logs', 'reporting_currency', 'TEXT')
      await this.addColumn('payvora_payment_logs', 'reporting_amount_cents', 'INTEGER')
      await this.addColumn('payvora_payment_logs', 'reporting_refunded_cents', 'INTEGER')
      await this.addColumn('payvora_payment_logs', 'reporting_disputed_cents', 'INTEGER')
      await this.addColumn('payvora_purchases', 'dispute_status', 'TEXT')
      await this.addColumn('payvora_discount_codes', 'duration', "TEXT NOT NULL DEFAULT 'once'")
      await this.addColumn('payvora_discount_codes', 'duration_in_months', 'INTEGER')
      await this.addColumn('payvora_discount_codes', 'restricted_plan_ids_json', 'TEXT')
      await this.addColumn('payvora_discount_codes', 'policy', "TEXT NOT NULL DEFAULT 'always'")
      await this.addColumn('payvora_discount_codes', 'applies_to_one_time', 'INTEGER NOT NULL DEFAULT 0')
      await this.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [10, this.iso()])
      version = 10
    }
    if (version < 11) {
      await this.addColumn('payvora_plans', 'overage_mode', "TEXT NOT NULL DEFAULT 'auto_top_up'")
      await this.addColumn('payvora_plans', 'stripe_meter_id', 'TEXT')
      await this.addColumn('payvora_plans', 'stripe_meter_event_name', 'TEXT')
      await this.addColumn('payvora_plans', 'billing_threshold_minor', 'INTEGER')
      await this.addColumn('payvora_accounts', 'overage_enabled', 'INTEGER NOT NULL DEFAULT 0')
      await this.addColumn('payvora_accounts', 'metered_overage_credits', 'INTEGER NOT NULL DEFAULT 0')
      await this.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [11, this.iso()])
      version = 11
    }
    if (version < 12) {
      await this.addColumn('payvora_plans', 'visibility', "TEXT NOT NULL DEFAULT 'public'")
      await this.addColumn('payvora_plan_prices', 'interval_count', 'INTEGER NOT NULL DEFAULT 1')
      await this.addColumn('payvora_accounts', 'manual_plan_label', 'TEXT')
      await this.addColumn('payvora_accounts', 'manual_plan_expires_at', 'TEXT')
      await this.addColumn('payvora_accounts', 'blocked_at', 'TEXT')
      await this.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [12, this.iso()])
      version = 12
    }
    if (version < 13) {
      await this.db.exec(`CREATE TABLE IF NOT EXISTS payvora_trials (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        status TEXT NOT NULL,
        setup_intent_id TEXT,
        payment_method_id TEXT,
        card_fingerprint TEXT,
        card_funding TEXT,
        target_plan_id TEXT,
        target_interval TEXT,
        currency TEXT,
        trial_credits INTEGER NOT NULL DEFAULT 0,
        starts_at TEXT,
        ends_at TEXT,
        reminder_sent_at TEXT,
        charge_attempts INTEGER NOT NULL DEFAULT 0,
        next_charge_at TEXT,
        last_decline_code TEXT,
        step_down_plan_id TEXT,
        auto_charge_discount_code TEXT,
        cancel_reason TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`)
      await this.db.exec(`CREATE TABLE IF NOT EXISTS payvora_trial_signals (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        setup_intent_id TEXT,
        card_fingerprint TEXT,
        decline_code TEXT,
        created_at TEXT NOT NULL
      )`)
      await this.db.exec('CREATE INDEX IF NOT EXISTS idx_payvora_trials_account ON payvora_trials(account_id)')
      await this.db.exec('CREATE INDEX IF NOT EXISTS idx_payvora_trial_signals_account ON payvora_trial_signals(account_id)')
      await this.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [13, this.iso()])
      version = 13
    }
    if (version < 14) {
      await this.addColumn('payvora_accounts', 'catalog_id', 'TEXT')
      await this.addColumn('payvora_accounts', 'catalog_entry_id', 'TEXT')
      await this.db.exec(`CREATE TABLE IF NOT EXISTS payvora_catalogs (
        id TEXT PRIMARY KEY,
        version INTEGER NOT NULL UNIQUE,
        name TEXT NOT NULL,
        status TEXT NOT NULL,
        parent_catalog_id TEXT,
        is_overlay INTEGER NOT NULL DEFAULT 0,
        overlay_starts_at TEXT,
        overlay_ends_at TEXT,
        config_hash TEXT,
        metadata_json TEXT,
        created_at TEXT NOT NULL,
        published_at TEXT
      )`)
      await this.db.exec(`CREATE TABLE IF NOT EXISTS payvora_catalog_entries (
        id TEXT PRIMARY KEY,
        catalog_id TEXT NOT NULL,
        plan_id TEXT NOT NULL,
        display_order INTEGER NOT NULL DEFAULT 0,
        visibility TEXT NOT NULL DEFAULT 'public',
        credits_per_period INTEGER NOT NULL,
        prices_json TEXT NOT NULL,
        overage_json TEXT,
        topup_json TEXT,
        rollover_policy_json TEXT,
        discount_rules_json TEXT,
        trial_config_json TEXT,
        config_hash TEXT,
        created_at TEXT NOT NULL,
        UNIQUE(catalog_id, plan_id)
      )`)
      await this.db.exec('CREATE INDEX IF NOT EXISTS idx_payvora_catalog_entries_catalog ON payvora_catalog_entries(catalog_id)')
      await this.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [14, this.iso()])
      version = 14
    }
    if (version < 15) {
      await this.db.exec(`CREATE TABLE IF NOT EXISTS payvora_voucher_batches (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        credits_amount INTEGER NOT NULL,
        grant_mode TEXT NOT NULL,
        expires_at TEXT,
        disabled_at TEXT,
        revoked_at TEXT,
        metadata_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`)
      await this.db.exec(`CREATE TABLE IF NOT EXISTS payvora_vouchers (
        id TEXT PRIMARY KEY,
        batch_id TEXT NOT NULL,
        code TEXT NOT NULL UNIQUE,
        max_redemptions INTEGER NOT NULL,
        redemption_count INTEGER NOT NULL DEFAULT 0,
        recipient_hint TEXT,
        disabled_at TEXT,
        revoked_at TEXT,
        created_at TEXT NOT NULL
      )`)
      await this.db.exec(`CREATE TABLE IF NOT EXISTS payvora_voucher_redemptions (
        id TEXT PRIMARY KEY,
        voucher_id TEXT NOT NULL,
        batch_id TEXT NOT NULL,
        account_id TEXT NOT NULL,
        lot_id TEXT,
        credits_granted INTEGER NOT NULL,
        ended_at TEXT,
        revoked_at TEXT,
        created_at TEXT NOT NULL,
        UNIQUE(batch_id, account_id)
      )`)
      await this.db.exec('CREATE INDEX IF NOT EXISTS idx_payvora_vouchers_batch ON payvora_vouchers(batch_id)')
      await this.db.exec('CREATE INDEX IF NOT EXISTS idx_payvora_voucher_redemptions_batch ON payvora_voucher_redemptions(batch_id)')
      await this.db.exec('CREATE INDEX IF NOT EXISTS idx_payvora_voucher_redemptions_account ON payvora_voucher_redemptions(account_id)')
      await this.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [15, this.iso()])
      version = 15
    }
    if (version < 16) {
      await this.db.exec(`CREATE TABLE IF NOT EXISTS payvora_credit_reservations (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        amount INTEGER NOT NULL,
        captured_amount INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL,
        reason TEXT,
        idempotency_key TEXT NOT NULL UNIQUE,
        allocations_json TEXT NOT NULL,
        expires_at TEXT,
        settled_at TEXT,
        metadata_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`)
      await this.db.exec('CREATE INDEX IF NOT EXISTS idx_payvora_reservations_account_status ON payvora_credit_reservations(account_id, status)')
      await this.db.exec('CREATE INDEX IF NOT EXISTS idx_payvora_reservations_status_expires ON payvora_credit_reservations(status, expires_at)')
      await this.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [16, this.iso()])
      version = 16
    }
    if (version < 17) {
      await this.addColumn('payvora_accounts', 'credit_debt', 'INTEGER NOT NULL DEFAULT 0')
      await this.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [17, this.iso()])
      version = 17
    }
    if (version < 18) {
      await this.addColumn('payvora_plans', 'annual_credit_release_mode', "TEXT NOT NULL DEFAULT 'upfront'")
      await this.addColumn('payvora_catalog_entries', 'annual_credit_release_mode', "TEXT NOT NULL DEFAULT 'upfront'")
      await this.db.exec(`CREATE TABLE IF NOT EXISTS payvora_credit_drips (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        stripe_subscription_id TEXT,
        plan_id TEXT NOT NULL,
        catalog_entry_id TEXT,
        credits_per_drip INTEGER NOT NULL,
        total_drips INTEGER NOT NULL,
        drips_issued INTEGER NOT NULL DEFAULT 0,
        period_start TEXT NOT NULL,
        period_end TEXT,
        next_drip_at TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`)
      await this.db.exec('CREATE INDEX IF NOT EXISTS idx_payvora_drips_status_next ON payvora_credit_drips(status, next_drip_at)')
      await this.db.exec('CREATE INDEX IF NOT EXISTS idx_payvora_drips_account_status ON payvora_credit_drips(account_id, status)')
      await this.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [18, this.iso()])
      version = 18
    }
    if (version < 19) {
      await this.addColumn('payvora_accounts', 'seat_quantity', 'INTEGER NOT NULL DEFAULT 1')
      await this.addColumn('payvora_plans', 'credits_scale_with_seats', 'INTEGER NOT NULL DEFAULT 0')
      const intervalCol = this.quoteIdent('interval')
      await this.db.exec(`CREATE TABLE IF NOT EXISTS payvora_addons (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        description TEXT,
        credits_per_period INTEGER NOT NULL DEFAULT 0,
        currency TEXT NOT NULL DEFAULT 'usd',
        amount_cents INTEGER NOT NULL,
        ${intervalCol} TEXT NOT NULL,
        interval_count INTEGER NOT NULL DEFAULT 1,
        visibility TEXT NOT NULL DEFAULT 'public',
        stripe_product_id TEXT,
        stripe_price_id TEXT,
        synced_amount_cents INTEGER,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`)
      await this.db.exec(`CREATE TABLE IF NOT EXISTS payvora_account_addons (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        addon_id TEXT NOT NULL,
        stripe_subscription_item_id TEXT,
        quantity INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(account_id, addon_id)
      )`)
      await this.db.exec('CREATE INDEX IF NOT EXISTS idx_payvora_account_addons_account ON payvora_account_addons(account_id, status)')
      await this.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [19, this.iso()])
      version = 19
    }
    if (version < 20) {
      await this.ensureIndex('payvora_webhook_inbox', 'CREATE INDEX IF NOT EXISTS idx_payvora_webhook_inbox_status_handled ON payvora_webhook_inbox(status, handled_at)')
      await this.ensureIndex('payvora_outbox', 'CREATE INDEX IF NOT EXISTS idx_payvora_outbox_status_published ON payvora_outbox(status, published_at)')
      await this.ensureIndex('payvora_challenges', 'CREATE INDEX IF NOT EXISTS idx_payvora_challenges_expires ON payvora_challenges(expires_at)')
      await this.ensureIndex('payvora_credit_reservations', 'CREATE INDEX IF NOT EXISTS idx_payvora_reservations_status_settled ON payvora_credit_reservations(status, settled_at)')
      await this.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [20, this.iso()])
      version = 20
    }
    await this.backfillPaymentLogKeys()
    await this.backfillCatalogPrices()
    this.migrated = true
  }

  private jsonText(path: string): string {
    if (this.db.dialect === 'postgres') return `(metadata_json::json->>'${path}')`
    if (this.db.dialect === 'mysql') return `JSON_UNQUOTE(JSON_EXTRACT(metadata_json, '$.${path}'))`
    return `json_extract(metadata_json, '$.${path}')`
  }

  private async backfillPaymentLogKeys(): Promise<void> {
    const plan = this.jsonText('planId')
    const pack = this.jsonText('packageId')
    const price = this.jsonText('priceId')
    const channelFromType = this.db.dialect === 'postgres' ? `substring(type from 7)` : `substr(type, 7)`
    await this.db.run(
      `UPDATE payvora_payment_logs SET plan_id = ${plan} WHERE plan_id IS NULL AND metadata_json IS NOT NULL AND ${plan} IS NOT NULL`,
    )
    await this.db.run(
      `UPDATE payvora_payment_logs SET package_id = ${pack} WHERE package_id IS NULL AND metadata_json IS NOT NULL AND ${pack} IS NOT NULL`,
    )
    await this.db.run(
      `UPDATE payvora_payment_logs SET one_time_price_id = ${price} WHERE one_time_price_id IS NULL AND metadata_json IS NOT NULL AND ${price} IS NOT NULL`,
    )
    await this.db.run(
      `UPDATE payvora_payment_logs SET channel = CASE
         WHEN type LIKE 'order_%' THEN ${channelFromType}
         WHEN type = 'auto_top_up' THEN 'auto_top_up'
         WHEN type IN ('initial', 'credit_package', 'one_time') THEN 'checkout'
         WHEN type IN ('renewal', 'upgrade') THEN 'invoice'
         ELSE channel
       END
       WHERE channel IS NULL AND type IS NOT NULL`,
    )
  }

  private async addColumn(table: string, column: string, type: string): Promise<void> {
    try {
      await this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`)
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      if (!/duplicate column|already exists/i.test(message)) throw error
    }
  }

  private async ensureIndex(table: string, sql: string): Promise<void> {
    if (this.db.dialect === 'sqlite') {
      const exists = await this.db.get<{ ok: number }>('SELECT 1 AS ok FROM sqlite_master WHERE type=\'table\' AND name=?', [table])
      if (!exists) return
    }
    const statement = this.db.dialect === 'mysql' ? sql.replace(/CREATE INDEX IF NOT EXISTS/g, 'CREATE INDEX') : sql
    try {
      await this.db.exec(statement)
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      if (!/already exists|duplicate|no such table/i.test(message)) throw error
    }
  }

  async upsertPlan(input: Omit<PlanRow, 'id' | 'stripeProductId' | 'stripeTopUpPriceId' | 'topUpSyncedAmountCents' | 'rolloverPolicy' | 'overageMode' | 'stripeMeterId' | 'stripeMeterEventName' | 'billingThresholdMinor' | 'visibility' | 'annualCreditReleaseMode' | 'creditsScaleWithSeats' | 'createdAt' | 'updatedAt'> & { id?: string; rolloverPolicy?: PlanRow['rolloverPolicy']; overageMode?: PlanRow['overageMode']; billingThresholdMinor?: number | null; visibility?: PlanRow['visibility']; annualCreditReleaseMode?: PlanRow['annualCreditReleaseMode']; creditsScaleWithSeats?: boolean }): Promise<PlanRow> {
    const existing = await this.db.get<any>('SELECT * FROM payvora_plans WHERE slug = ?', [input.slug])
    const ts = this.iso()
    if (!existing) {
      const id = input.id ?? createId('pln')
      await this.db.run(
        `INSERT INTO payvora_plans (
          id, name, slug, credits_per_period, display_order, is_active, currency,
          full_monthly_list_amount_cents, discounted_monthly_amount_cents, annual_display_monthly_amount_cents,
          top_up_pack_credits, top_up_pack_amount_cents, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, input.name, input.slug, input.creditsPerPeriod, input.displayOrder, input.isActive ? 1 : 0, input.currency, input.fullMonthlyListAmountCents, input.discountedMonthlyAmountCents, input.annualDisplayMonthlyAmountCents, input.topUpPackCredits, input.topUpPackAmountCents, ts, ts],
      )
    } else {
      await this.db.run(
        `UPDATE payvora_plans SET name=?, credits_per_period=?, display_order=?, is_active=?, currency=?,
          full_monthly_list_amount_cents=?, discounted_monthly_amount_cents=?, annual_display_monthly_amount_cents=?,
          top_up_pack_credits=?, top_up_pack_amount_cents=?, updated_at=? WHERE id=?`,
        [input.name, input.creditsPerPeriod, input.displayOrder, input.isActive ? 1 : 0, input.currency, input.fullMonthlyListAmountCents, input.discountedMonthlyAmountCents, input.annualDisplayMonthlyAmountCents, input.topUpPackCredits, input.topUpPackAmountCents, ts, existing.id],
      )
    }
    if (input.rolloverPolicy !== undefined) {
      await this.db.run('UPDATE payvora_plans SET rollover_policy_json=?, updated_at=? WHERE id=?', [input.rolloverPolicy ? JSON.stringify(input.rolloverPolicy) : null, this.iso(), (await this.getPlanBySlug(input.slug))!.id])
    }
    if (input.overageMode !== undefined || input.billingThresholdMinor !== undefined || input.visibility !== undefined) {
      const current = (await this.getPlanBySlug(input.slug))!
      await this.db.run('UPDATE payvora_plans SET overage_mode=?, billing_threshold_minor=?, visibility=?, updated_at=? WHERE id=?', [input.overageMode ?? current.overageMode, input.billingThresholdMinor === undefined ? current.billingThresholdMinor : input.billingThresholdMinor, input.visibility ?? current.visibility, this.iso(), current.id])
    }
    if (input.annualCreditReleaseMode !== undefined) {
      if (input.annualCreditReleaseMode !== 'upfront' && input.annualCreditReleaseMode !== 'monthly_drip') throw new Error('invalid annual credit release mode')
      await this.db.run('UPDATE payvora_plans SET annual_credit_release_mode=?, updated_at=? WHERE id=?', [input.annualCreditReleaseMode, this.iso(), (await this.getPlanBySlug(input.slug))!.id])
    }
    if (input.creditsScaleWithSeats !== undefined) {
      await this.db.run('UPDATE payvora_plans SET credits_scale_with_seats=?, updated_at=? WHERE id=?', [input.creditsScaleWithSeats ? 1 : 0, this.iso(), (await this.getPlanBySlug(input.slug))!.id])
    }
    const plan = (await this.getPlanBySlug(input.slug))!
    await this.upsertPriceRow(plan.id, plan.currency, 'month', plan.discountedMonthlyAmountCents, plan.fullMonthlyListAmountCents)
    await this.upsertPriceRow(plan.id, plan.currency, 'year', plan.annualDisplayMonthlyAmountCents * 12, plan.fullMonthlyListAmountCents * 12)
      if (plan.topUpPackAmountCents && plan.topUpPackAmountCents > 0) {
        await this.upsertPlanTopUp(plan.id, plan.currency, plan.topUpPackAmountCents, plan.topUpPackCredits)
      }
      return (await this.getPlanBySlug(input.slug))!
  }

  async upsertPriceRow(planId: string, currency: string, interval: string, promotional: number, list: number, intervalCount = 1): Promise<void> {
    const intervalCol = this.quoteIdent('interval')
    const existing = await this.db.get<any>(`SELECT * FROM payvora_plan_prices WHERE plan_id=? AND currency=? AND ${intervalCol}=?`, [planId, currency, interval])
    const ts = this.iso()
    if (!existing) {
      await this.db.run(
        `INSERT INTO payvora_plan_prices (id, plan_id, currency, ${intervalCol}, interval_count, promotional_amount_cents, list_amount_cents, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        [createId('prc'), planId, currency, interval, intervalCount, promotional, list, ts, ts],
      )
      return
    }
    await this.db.run(
      `UPDATE payvora_plan_prices SET promotional_amount_cents=?, list_amount_cents=?, interval_count=?, updated_at=? WHERE id=?`,
      [promotional, list, intervalCount, ts, existing.id],
    )
  }

  async getPlanBySlug(slug: string): Promise<PlanRow | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_plans WHERE slug=?', [slug])
    return row ? mapPlan(row) : null
  }

  async getPlan(id: string): Promise<PlanRow | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_plans WHERE id=?', [id])
    return row ? mapPlan(row) : null
  }

  async listPlans(): Promise<PlanRow[]> {
    const rows = await this.db.all<any>('SELECT * FROM payvora_plans ORDER BY display_order ASC, name ASC')
    return rows.map(mapPlan)
  }

  async markPlanStripe(planId: string, patch: { stripeProductId?: string; stripeTopUpPriceId?: string | null; topUpSyncedAmountCents?: number | null }): Promise<void> {
    const sets: string[] = []
    const values: unknown[] = []
    if (patch.stripeProductId) {
      sets.push('stripe_product_id=?')
      values.push(patch.stripeProductId)
    }
    if ('stripeTopUpPriceId' in patch) {
      sets.push('stripe_top_up_price_id=?')
      values.push(patch.stripeTopUpPriceId)
    }
    if ('topUpSyncedAmountCents' in patch) {
      sets.push('top_up_synced_amount_cents=?')
      values.push(patch.topUpSyncedAmountCents)
    }
    if (!sets.length) return
    sets.push('updated_at=?')
    values.push(this.iso(), planId)
    await this.db.run(`UPDATE payvora_plans SET ${sets.join(', ')} WHERE id=?`, values)
  }

  async findPlanPriceByStripePriceId(stripePriceId: string): Promise<PriceRow | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_plan_prices WHERE stripe_price_id=? LIMIT 1', [stripePriceId])
    return row ? mapPrice(row) : null
  }

  async findAccountByScheduleId(scheduleId: string): Promise<AccountRow | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_accounts WHERE stripe_schedule_id=? LIMIT 1', [scheduleId])
    return row ? mapAccount(row) : null
  }

  async insertUpgradeAttempt(input: { accountId: string; fromPlanId: string | null; toPlanId: string; toInterval: string; stripeInvoiceId: string | null; failureCode: string }): Promise<string> {
    const id = createId('upg')
    await this.db.run(
      `INSERT INTO payvora_upgrade_attempts (id, account_id, from_plan_id, to_plan_id, to_interval, stripe_invoice_id, failure_code, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, input.accountId, input.fromPlanId, input.toPlanId, input.toInterval, input.stripeInvoiceId, input.failureCode, this.iso()],
    )
    return id
  }

  async resolveUpgradeAttempts(accountId: string): Promise<void> {
    await this.db.run(`UPDATE payvora_upgrade_attempts SET resolved_at=? WHERE account_id=? AND resolved_at IS NULL`, [this.iso(), accountId])
  }

  async listUpgradeAttempts(accountId: string): Promise<any[]> {
    return this.db.all(`SELECT * FROM payvora_upgrade_attempts WHERE account_id=? ORDER BY created_at`, [accountId])
  }

  async listCreditLots(accountId: string): Promise<CreditLotRow[]> {
    const rows = await this.db.all<any>('SELECT * FROM payvora_credit_lots WHERE account_id=? ORDER BY created_at, id', [accountId])
    return rows.map(mapLot)
  }

  async insertCreditLot(input: { accountId: string; bucket: CreditBucket; amount: number; expiresAt?: string | null; frozen?: boolean; sourceType?: string | null; sourceId?: string | null }): Promise<CreditLotRow> {
    const id = createId('lot')
    const ts = this.iso()
    await this.db.run(
      `INSERT INTO payvora_credit_lots (id, account_id, bucket, initial_amount, remaining_amount, expires_at, frozen, source_type, source_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, input.accountId, input.bucket, input.amount, input.amount, input.expiresAt ?? null, input.frozen ? 1 : 0, input.sourceType ?? null, input.sourceId ?? null, ts, ts],
    )
    return (await this.listCreditLots(input.accountId)).find((lot) => lot.id === id)!
  }

  async updateCreditLot(id: string, patch: { remainingAmount?: number; frozen?: boolean; expiresAt?: string | null; initialAmount?: number }): Promise<void> {
    const ts = this.iso()
    if (patch.remainingAmount !== undefined) await this.db.run('UPDATE payvora_credit_lots SET remaining_amount=?, updated_at=? WHERE id=?', [patch.remainingAmount, ts, id])
    if (patch.frozen !== undefined) await this.db.run('UPDATE payvora_credit_lots SET frozen=?, updated_at=? WHERE id=?', [patch.frozen ? 1 : 0, ts, id])
    if (patch.initialAmount !== undefined) await this.db.run('UPDATE payvora_credit_lots SET initial_amount=?, updated_at=? WHERE id=?', [patch.initialAmount, ts, id])
    if (patch.expiresAt !== undefined) await this.db.run('UPDATE payvora_credit_lots SET expires_at=?, updated_at=? WHERE id=?', [patch.expiresAt, ts, id])
  }

  async unfreezeCreditLots(accountId: string): Promise<void> {
    await this.db.run('UPDATE payvora_credit_lots SET frozen=0, updated_at=? WHERE account_id=? AND frozen=1', [this.iso(), accountId])
  }

  async refreshCreditBalance(accountId: string, nowIsoValue: string): Promise<number> {
    const lots = await this.listCreditLots(accountId)
    const available = lots.reduce((sum, lot) => sum + (lot.frozen || lot.remainingAmount <= 0 || (lot.expiresAt && lot.expiresAt <= nowIsoValue) ? 0 : lot.remainingAmount), 0)
    await this.updateAccount(accountId, { creditsBalance: available })
    return available
  }

  async sumDebitsSince(accountId: string, fromIso: string): Promise<number> {
    const row = await this.db.get<{ total: number | string | null }>("SELECT COALESCE(SUM(amount), 0) AS total FROM payvora_credit_ledger WHERE account_id=? AND kind IN ('debit', 'metered_debit', 'capture') AND created_at>=?", [accountId, fromIso])
    return Number(row?.total ?? 0)
  }

  async insertCreditMilestone(accountId: string, periodEnd: string, thresholdPercent: number, crossedAt: string): Promise<boolean> {
    try {
      await this.db.run(
        'INSERT INTO payvora_credit_milestones (account_id, period_end, threshold_percent, crossed_at) VALUES (?, ?, ?, ?)',
        [accountId, periodEnd, thresholdPercent, crossedAt],
      )
      return true
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      if (/unique|duplicate/i.test(message)) return false
      throw error
    }
  }

  async listDueCreditLots(nowIsoValue: string): Promise<CreditLotRow[]> {
    const rows = await this.db.all<any>(
      'SELECT * FROM payvora_credit_lots WHERE remaining_amount > 0 AND frozen = 0 AND expires_at IS NOT NULL AND expires_at <= ? ORDER BY expires_at, id',
      [nowIsoValue],
    )
    return rows.map(mapLot)
  }

  async listLedger(query: { accountId: string; kind?: string; bucket?: string; from?: string; to?: string; sourceType?: string; cursor?: string; limit?: number }): Promise<Page<LedgerRow>> {
    const limit = clampLimit(query.limit)
    const cursor = decodeCursor(query.cursor)
    const bucket = query.bucket ? `"${query.bucket}"` : null
    const source = query.sourceType ? `"sourceType":"${query.sourceType}"` : null
    const rows = await this.db.all<any>(
      `SELECT * FROM payvora_credit_ledger
       WHERE account_id = ?
         AND (? IS NULL OR kind = ?)
         AND (? IS NULL OR instr(COALESCE(metadata_json, ''), ?) > 0)
         AND (? IS NULL OR instr(COALESCE(metadata_json, ''), ?) > 0)
         AND (? IS NULL OR created_at >= ?)
         AND (? IS NULL OR created_at <= ?)
         AND (? IS NULL OR created_at < ? OR (created_at = ? AND id < ?))
       ORDER BY created_at DESC, id DESC
       LIMIT ?`,
      [
        query.accountId,
        query.kind ?? null,
        query.kind ?? null,
        bucket,
        bucket,
        source,
        source,
        query.from ?? null,
        query.from ?? null,
        query.to ?? null,
        query.to ?? null,
        cursor?.createdAt ?? null,
        cursor?.createdAt ?? null,
        cursor?.createdAt ?? null,
        cursor?.id ?? null,
        limit + 1,
      ],
    )
    return page(rows, limit, (row) => ({
      id: row.id,
      accountId: row.account_id,
      kind: row.kind,
      amount: Number(row.amount),
      balanceAfter: Number(row.balance_after),
      idempotencyKey: row.idempotency_key,
      reason: row.reason,
      metadata: row.metadata_json ? JSON.parse(row.metadata_json) : null,
      createdAt: row.created_at,
    }), (row) => row.id)
  }

  async listPrices(planId: string): Promise<PriceRow[]> {
    const rows = await this.db.all<any>(`SELECT * FROM payvora_plan_prices WHERE plan_id=? ORDER BY ${this.quoteIdent('interval')}`, [planId])
    return rows.map(mapPrice)
  }

  async markPriceSynced(priceId: string, stripePriceId: string, syncedAmountCents: number): Promise<void> {
    await this.db.run('UPDATE payvora_plan_prices SET stripe_price_id=?, synced_amount_cents=?, updated_at=? WHERE id=?', [stripePriceId, syncedAmountCents, this.iso(), priceId])
  }

  async upsertPackage(input: Omit<PackageRow, 'id' | 'stripeProductId' | 'stripePriceId' | 'syncedAmountCents'>): Promise<PackageRow> {
    const existing = await this.db.get<any>('SELECT * FROM payvora_credit_packages WHERE slug=?', [input.slug])
    const ts = this.iso()
    if (!existing) {
      await this.db.run(
        `INSERT INTO payvora_credit_packages (id, name, slug, credits_amount, amount_cents, currency, is_active, display_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [createId('pkg'), input.name, input.slug, input.creditsAmount, input.amountCents, input.currency, input.isActive ? 1 : 0, input.displayOrder, ts, ts],
      )
    } else {
      await this.db.run(
        `UPDATE payvora_credit_packages SET name=?, credits_amount=?, amount_cents=?, currency=?, is_active=?, display_order=?, updated_at=? WHERE id=?`,
        [input.name, input.creditsAmount, input.amountCents, input.currency, input.isActive ? 1 : 0, input.displayOrder, ts, existing.id],
      )
    }
    const pack = (await this.getPackageBySlug(input.slug))!
    await this.upsertPackagePrice(pack.id, pack.currency, pack.amountCents)
    return pack
  }

  async getPackage(id: string): Promise<PackageRow | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_credit_packages WHERE id=?', [id])
    return row ? mapPackage(row) : null
  }

  async getPackageBySlug(slug: string): Promise<PackageRow | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_credit_packages WHERE slug=?', [slug])
    return row ? mapPackage(row) : null
  }

  async listPackages(activeOnly = false): Promise<PackageRow[]> {
    const rows = await this.db.all<any>(activeOnly ? 'SELECT * FROM payvora_credit_packages WHERE is_active=1 ORDER BY display_order' : 'SELECT * FROM payvora_credit_packages ORDER BY display_order')
    return rows.map(mapPackage)
  }

  async markPackageStripe(id: string, stripeProductId: string, stripePriceId: string, syncedAmountCents: number): Promise<void> {
    await this.db.run('UPDATE payvora_credit_packages SET stripe_product_id=?, stripe_price_id=?, synced_amount_cents=?, updated_at=? WHERE id=?', [stripeProductId, stripePriceId, syncedAmountCents, this.iso(), id])
  }

  async upsertOneTime(input: Omit<OneTimeRow, 'id' | 'stripeProductId' | 'stripePriceId' | 'syncedAmountCents'>): Promise<OneTimeRow> {
    const existing = await this.db.get<any>('SELECT * FROM payvora_one_time_prices WHERE slug=?', [input.slug])
    const ts = this.iso()
    if (!existing) {
      await this.db.run(
        `INSERT INTO payvora_one_time_prices (id, name, slug, amount_cents, currency, credits_granted, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [createId('otp'), input.name, input.slug, input.amountCents, input.currency, input.creditsGranted, input.isActive ? 1 : 0, ts, ts],
      )
    } else {
      await this.db.run(
        `UPDATE payvora_one_time_prices SET name=?, amount_cents=?, currency=?, credits_granted=?, is_active=?, updated_at=? WHERE id=?`,
        [input.name, input.amountCents, input.currency, input.creditsGranted, input.isActive ? 1 : 0, ts, existing.id],
      )
    }
    const offer = (await this.getOneTimeBySlug(input.slug))!
    await this.upsertOneTimeAmount(offer.id, offer.currency, offer.amountCents, offer.creditsGranted)
    return offer
  }

  async getOneTime(id: string): Promise<OneTimeRow | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_one_time_prices WHERE id=?', [id])
    return row ? mapOneTime(row) : null
  }

  async getOneTimeBySlug(slug: string): Promise<OneTimeRow | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_one_time_prices WHERE slug=?', [slug])
    return row ? mapOneTime(row) : null
  }

  async listOneTime(activeOnly = false): Promise<OneTimeRow[]> {
    const rows = await this.db.all<any>(activeOnly ? 'SELECT * FROM payvora_one_time_prices WHERE is_active=1 AND stripe_price_id IS NOT NULL ORDER BY name' : 'SELECT * FROM payvora_one_time_prices ORDER BY name')
    return rows.map(mapOneTime)
  }

  async markOneTimeStripe(id: string, stripeProductId: string, stripePriceId: string, syncedAmountCents: number): Promise<void> {
    await this.db.run('UPDATE payvora_one_time_prices SET stripe_product_id=?, stripe_price_id=?, synced_amount_cents=?, updated_at=? WHERE id=?', [stripeProductId, stripePriceId, syncedAmountCents, this.iso(), id])
  }

  async ensureAccount(accountId: string, userId?: string): Promise<AccountRow> {
    const existing = await this.getAccount(accountId)
    if (existing) {
      if (userId && existing.userId !== userId) await this.updateAccount(accountId, { userId })
      return (await this.getAccount(accountId))!
    }
    const ts = this.iso()
    await this.db.run('INSERT INTO payvora_accounts (account_id, user_id, created_at, updated_at) VALUES (?, ?, ?, ?)', [accountId, userId ?? null, ts, ts])
    return (await this.getAccount(accountId))!
  }

  async getAccount(accountId: string): Promise<AccountRow | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_accounts WHERE account_id=?', [accountId])
    return row ? mapAccount(row) : null
  }

  async updateAccount(accountId: string, patch: Partial<AccountRow>): Promise<void> {
    const columns: Record<string, string> = {
      stripeCustomerId: 'stripe_customer_id',
      stripeSubscriptionId: 'stripe_subscription_id',
      planId: 'plan_id',
      status: 'status',
      billingInterval: 'billing_interval',
      currentPeriodEnd: 'current_period_end',
      cancelAtPeriodEnd: 'cancel_at_period_end',
      creditsBalance: 'credits_balance',
      autoPurchaseExtraCredits: 'auto_purchase_extra_credits',
      pendingDowngradePlanId: 'pending_downgrade_plan_id',
      pendingDowngradeInterval: 'pending_downgrade_interval',
      stripeScheduleId: 'stripe_schedule_id',
      userId: 'user_id',
      email: 'email',
      name: 'name',
      metadata: 'metadata_json',
      canceledReasonCode: 'canceled_reason_code',
      canceledCustomReason: 'canceled_custom_reason',
      canceledAt: 'canceled_at',
      pausedAt: 'paused_at',
      pauseStartsAt: 'pause_starts_at',
      pauseEndsAt: 'pause_ends_at',
      lastPauseUsedAt: 'last_pause_used_at',
      lastSaveOfferAt: 'last_save_offer_at',
      spendingLimitCredits: 'spending_limit_credits',
      spendingLimitPeriod: 'spending_limit_period',
      overageEnabled: 'overage_enabled',
      meteredOverageCredits: 'metered_overage_credits',
      manualPlanLabel: 'manual_plan_label',
      manualPlanExpiresAt: 'manual_plan_expires_at',
      blockedAt: 'blocked_at',
      catalogId: 'catalog_id',
      catalogEntryId: 'catalog_entry_id',
      creditDebt: 'credit_debt',
      seatQuantity: 'seat_quantity',
    }
    const sets: string[] = []
    const values: unknown[] = []
    for (const [key, column] of Object.entries(columns)) {
      if (key in patch) {
        let value = (patch as any)[key]
        if (typeof value === 'boolean') value = value ? 1 : 0
        if (key === 'metadata') value = value == null ? null : JSON.stringify(value)
        sets.push(`${column}=?`)
        values.push(value)
      }
    }
    if (!sets.length) return
    sets.push('updated_at=?')
    values.push(this.iso(), accountId)
    await this.db.run(`UPDATE payvora_accounts SET ${sets.join(', ')} WHERE account_id=?`, values)
  }

  async listAccounts(query: ListQuery = {}): Promise<Page<AccountRow>> {
    const limit = clampLimit(query.limit)
    const cursor = decodeCursor(query.cursor)
    const q = likeTerm(query.q)
    const rows = await this.db.all<any>(
      `SELECT * FROM payvora_accounts
       WHERE (? IS NULL OR account_id LIKE ? OR COALESCE(user_id, '') LIKE ? OR COALESCE(email, '') LIKE ? OR COALESCE(name, '') LIKE ?)
         AND (? IS NULL OR created_at < ? OR (created_at = ? AND account_id < ?))
       ORDER BY created_at DESC, account_id DESC
       LIMIT ?`,
      [q, q, q, q, q, cursor?.createdAt ?? null, cursor?.createdAt ?? null, cursor?.createdAt ?? null, cursor?.id ?? null, limit + 1],
    )
    return page(rows, limit, mapAccount, (row) => row.account_id)
  }

  async listAccountsDueDowngrade(nowIsoValue: string): Promise<AccountRow[]> {
    const rows = await this.db.all<any>(
      `SELECT * FROM payvora_accounts WHERE pending_downgrade_plan_id IS NOT NULL AND current_period_end IS NOT NULL AND current_period_end <= ?`,
      [nowIsoValue],
    )
    return rows.map(mapAccount)
  }

  async getLedger(idempotencyKey: string): Promise<LedgerRow | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_credit_ledger WHERE idempotency_key=?', [idempotencyKey])
    if (!row) return null
    return {
      id: row.id,
      accountId: row.account_id,
      kind: row.kind,
      amount: Number(row.amount),
      balanceAfter: Number(row.balance_after),
      idempotencyKey: row.idempotency_key,
      reason: row.reason,
      metadata: row.metadata_json ? JSON.parse(row.metadata_json) : null,
      createdAt: row.created_at,
    }
  }

  async insertLedger(input: { accountId: string; kind: string; amount: number; balanceAfter: number; idempotencyKey: string; reason?: string; metadata?: Record<string, unknown> }): Promise<LedgerRow> {
    const id = createId('led')
    const createdAt = this.iso()
    await this.db.run(
      `INSERT INTO payvora_credit_ledger (id, account_id, kind, amount, balance_after, idempotency_key, reason, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, input.accountId, input.kind, input.amount, input.balanceAfter, input.idempotencyKey, input.reason ?? null, input.metadata ? JSON.stringify(input.metadata) : null, createdAt],
    )
    return (await this.getLedger(input.idempotencyKey))!
  }

  async lockAccount(accountId: string): Promise<void> {
    if (this.db.dialect === 'sqlite') return
    await this.db.get('SELECT account_id FROM payvora_accounts WHERE account_id=? FOR UPDATE', [accountId])
  }

  async insertPayment(input: { accountId?: string | null; orderId?: string | null; type: string; amountCents: number; currency: string; providerObjectId?: string | null; metadata?: Record<string, unknown>; planId?: string | null; packageId?: string | null; oneTimePriceId?: string | null; channel?: string | null }): Promise<void> {
    if (input.providerObjectId) {
      const existing = await this.db.get('SELECT id FROM payvora_payment_logs WHERE provider_object_id=? AND type=?', [input.providerObjectId, input.type])
      if (existing) return
    }
    const createdAt = this.iso()
    const reported = input.amountCents > 0 ? this.reportAmount?.(input.currency, input.amountCents, createdAt) ?? null : null
    await this.db.run(
      `INSERT INTO payvora_payment_logs (id, account_id, order_id, type, amount_cents, currency, provider_object_id, metadata_json, plan_id, package_id, one_time_price_id, channel, refunded_amount_cents, disputed_amount_cents, reporting_currency, reporting_amount_cents, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)`,
      [createId('pay'), input.accountId ?? null, input.orderId ?? null, input.type, input.amountCents, input.currency, input.providerObjectId ?? null, input.metadata ? JSON.stringify(input.metadata) : null, input.planId ?? null, input.packageId ?? null, input.oneTimePriceId ?? null, input.channel ?? null, reported?.currency ?? null, reported?.amountCents ?? null, createdAt],
    )
  }

  async getPayment(id: string): Promise<any | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_payment_logs WHERE id=?', [id])
    return row ? mapPayment(row) : null
  }

  async findPaymentByProvider(providerObjectId: string): Promise<any | null> {
    const row = await this.db.get<any>(`SELECT * FROM payvora_payment_logs WHERE provider_object_id=? AND type <> 'refund' ORDER BY created_at DESC LIMIT 1`, [providerObjectId])
    return row ? mapPayment(row) : null
  }

  async listPaymentsForOrder(orderId: string): Promise<any[]> {
    const rows = await this.db.all<any>(`SELECT * FROM payvora_payment_logs WHERE order_id=? AND type <> 'refund' AND amount_cents > 0 ORDER BY created_at ASC`, [orderId])
    return rows.map(mapPayment)
  }

  async setPaymentRefunded(id: string, refundedAmountCents: number): Promise<void> {
    const current = await this.getPayment(id)
    if (!current) return
    const next = Math.max(0, Math.min(current.amountCents, refundedAmountCents))
    const reported = this.reportAmount?.(current.currency, next, current.createdAt) ?? null
    await this.db.run('UPDATE payvora_payment_logs SET refunded_amount_cents=?, reporting_refunded_cents=? WHERE id=?', [next, reported?.amountCents ?? null, id])
  }

  async setPaymentDispute(id: string, input: { status: string; disputedAmountCents: number }): Promise<void> {
    const current = await this.getPayment(id)
    if (!current) return
    const reported = this.reportAmount?.(current.currency, input.disputedAmountCents, current.createdAt) ?? null
    await this.db.run('UPDATE payvora_payment_logs SET dispute_status=?, disputed_amount_cents=?, reporting_disputed_cents=? WHERE id=?', [input.status, input.disputedAmountCents, reported?.amountCents ?? null, id])
  }

  async listPayments(query: ListQuery = {}): Promise<Page<any>> {
    const limit = clampLimit(query.limit)
    const cursor = decodeCursor(query.cursor)
    const q = likeTerm(query.q)
    const rows = await this.db.all<any>(
      `SELECT * FROM payvora_payment_logs
       WHERE (? IS NULL OR account_id = ?)
         AND (? IS NULL OR plan_id = ?)
         AND (? IS NULL OR package_id = ?)
         AND (? IS NULL OR one_time_price_id = ?)
         AND (? IS NULL OR type = ?)
         AND (? IS NULL OR created_at >= ?)
         AND (? IS NULL OR created_at <= ?)
         AND (? IS NULL OR account_id LIKE ? OR type LIKE ? OR COALESCE(provider_object_id, '') LIKE ?)
         AND (? IS NULL OR created_at < ? OR (created_at = ? AND id < ?))
       ORDER BY created_at DESC, id DESC
       LIMIT ?`,
      [
        query.accountId ?? null,
        query.accountId ?? null,
        query.planId ?? null,
        query.planId ?? null,
        query.packageId ?? null,
        query.packageId ?? null,
        query.oneTimePriceId ?? null,
        query.oneTimePriceId ?? null,
        query.type ?? null,
        query.type ?? null,
        query.from ?? null,
        query.from ?? null,
        query.to ?? null,
        query.to ?? null,
        q,
        q,
        q,
        q,
        cursor?.createdAt ?? null,
        cursor?.createdAt ?? null,
        cursor?.createdAt ?? null,
        cursor?.id ?? null,
        limit + 1,
      ],
    )
    return page(rows, limit, mapPayment, (row) => row.id)
  }

  async audit(input: { accountId?: string | null; actorType?: string; action: string; payload?: Record<string, unknown> }): Promise<void> {
    await this.db.run(
      `INSERT INTO payvora_audit_logs (id, account_id, actor_type, action, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      [createId('aud'), input.accountId ?? null, input.actorType ?? 'system', input.action, JSON.stringify(input.payload ?? {}), this.iso()],
    )
  }

  async listAudit(query: ListQuery = {}): Promise<Page<any>> {
    const limit = clampLimit(query.limit)
    const cursor = decodeCursor(query.cursor)
    const q = likeTerm(query.q)
    const rows = await this.db.all<any>(
      `SELECT * FROM payvora_audit_logs
       WHERE (? IS NULL OR account_id = ?)
         AND (? IS NULL OR action LIKE ? OR COALESCE(account_id, '') LIKE ?)
         AND (? IS NULL OR created_at < ? OR (created_at = ? AND id < ?))
       ORDER BY created_at DESC, id DESC
       LIMIT ?`,
      [
        query.accountId ?? null,
        query.accountId ?? null,
        q,
        q,
        q,
        cursor?.createdAt ?? null,
        cursor?.createdAt ?? null,
        cursor?.createdAt ?? null,
        cursor?.id ?? null,
        limit + 1,
      ],
    )
    return page(rows, limit, mapAudit, (row) => row.id)
  }

  async beginWebhook(eventId: string, eventType: string, payload: unknown): Promise<boolean> {
    const existing = await this.db.get<{ status?: string | null; handled_at?: string | null }>('SELECT status, handled_at FROM payvora_webhook_inbox WHERE event_id=?', [eventId])
    if (existing) {
      const status = existing.status || (existing.handled_at ? 'handled' : 'received')
      if (status === 'handled') return false
      await this.db.run('UPDATE payvora_webhook_inbox SET status=?, error_message=NULL, event_type=?, payload_json=? WHERE event_id=?', ['received', eventType, JSON.stringify(payload), eventId])
      return true
    }
    await this.db.run('INSERT INTO payvora_webhook_inbox (event_id, event_type, payload_json, received_at, status) VALUES (?, ?, ?, ?, ?)', [eventId, eventType, JSON.stringify(payload), this.iso(), 'received'])
    return true
  }

  async finishWebhook(eventId: string): Promise<void> {
    await this.db.run('UPDATE payvora_webhook_inbox SET handled_at=?, status=? WHERE event_id=?', [this.iso(), 'handled', eventId])
  }

  async failWebhook(eventId: string, message: string): Promise<void> {
    await this.db.run('UPDATE payvora_webhook_inbox SET status=?, error_message=? WHERE event_id=?', ['failed', message.slice(0, 500), eventId])
  }

  async upsertDiscount(input: any): Promise<any> {
    const existing = await this.getDiscountByCode(input.code)
    const ts = this.iso()
    if (!existing) {
      const id = createId('dsc')
      await this.db.run(
        `INSERT INTO payvora_discount_codes (id, code, kind, usage_mode, percent_off, amount_off_cents, currency, is_active, expires_at, max_redemptions, applies_to_subscription, applies_to_credit_package, restricted_plan_id, duration, duration_in_months, restricted_plan_ids_json, policy, applies_to_one_time, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, input.code, input.kind, input.usageMode, input.percentOff ?? null, input.amountOffCents ?? null, input.currency ?? null, input.isActive === false ? 0 : 1, input.expiresAt ?? null, input.maxRedemptions ?? null, input.appliesToSubscription === false ? 0 : 1, input.appliesToCreditPackage === false ? 0 : 1, input.restrictedPlanId ?? null, input.duration ?? 'once', input.durationInMonths ?? null, input.restrictedPlanIds ? JSON.stringify(input.restrictedPlanIds) : null, input.policy ?? 'always', input.appliesToOneTime ? 1 : 0, ts, ts],
      )
    } else {
      await this.db.run(
        `UPDATE payvora_discount_codes SET kind=?, usage_mode=?, percent_off=?, amount_off_cents=?, currency=?, is_active=?, expires_at=?, max_redemptions=?, applies_to_subscription=?, applies_to_credit_package=?, restricted_plan_id=?, duration=?, duration_in_months=?, restricted_plan_ids_json=?, policy=?, applies_to_one_time=?, updated_at=? WHERE id=?`,
        [input.kind, input.usageMode, input.percentOff ?? null, input.amountOffCents ?? null, input.currency ?? null, input.isActive === false ? 0 : 1, input.expiresAt ?? null, input.maxRedemptions ?? null, input.appliesToSubscription === false ? 0 : 1, input.appliesToCreditPackage === false ? 0 : 1, input.restrictedPlanId ?? null, input.duration ?? existing.duration ?? 'once', input.durationInMonths ?? null, input.restrictedPlanIds ? JSON.stringify(input.restrictedPlanIds) : null, input.policy ?? existing.policy ?? 'always', input.appliesToOneTime ? 1 : 0, ts, existing.id],
      )
    }
    return this.getDiscountByCode(input.code)
  }

  async getDiscountByCode(code: string): Promise<any | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_discount_codes WHERE code=?', [code])
    return row ? mapDiscount(row) : null
  }

  async getDiscount(id: string): Promise<any | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_discount_codes WHERE id=?', [id])
    return row ? mapDiscount(row) : null
  }

  async listDiscounts(): Promise<any[]> {
    const rows = await this.db.all<any>('SELECT * FROM payvora_discount_codes ORDER BY created_at DESC')
    return rows.map(mapDiscount)
  }

  async markDiscountStripe(id: string, couponId: string, promotionCodeId: string): Promise<void> {
    await this.db.run('UPDATE payvora_discount_codes SET stripe_coupon_id=?, stripe_promotion_code_id=?, updated_at=? WHERE id=?', [couponId, promotionCodeId, this.iso(), id])
  }

  async clearDiscountStripe(id: string): Promise<void> {
    await this.db.run('UPDATE payvora_discount_codes SET stripe_coupon_id=NULL, stripe_promotion_code_id=NULL, updated_at=? WHERE id=?', [this.iso(), id])
  }

  async deactivateDiscount(id: string): Promise<void> {
    await this.db.run('UPDATE payvora_discount_codes SET is_active=0, updated_at=? WHERE id=?', [this.iso(), id])
  }

  async redemptionCount(discountId: string, userId?: string): Promise<number> {
    const row = userId
      ? await this.db.get<any>('SELECT COUNT(*) AS count FROM payvora_discount_redemptions WHERE discount_code_id=? AND user_id=?', [discountId, userId])
      : await this.db.get<any>('SELECT COUNT(*) AS count FROM payvora_discount_redemptions WHERE discount_code_id=?', [discountId])
    return Number(row?.count ?? 0)
  }

  async insertRedemption(input: any): Promise<void> {
    await this.db.run(
      `INSERT INTO payvora_discount_redemptions (id, discount_code_id, account_id, user_id, context, stripe_checkout_session_id, subtotal_cents, discount_amount_cents, amount_paid_cents, currency, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [createId('red'), input.discountCodeId, input.accountId, input.userId ?? null, input.context, input.sessionId, input.subtotalCents, input.discountAmountCents, input.amountPaidCents, input.currency, this.iso()],
    )
  }

  async redemptionBySession(sessionId: string): Promise<boolean> {
    const row = await this.db.get('SELECT id FROM payvora_discount_redemptions WHERE stripe_checkout_session_id=?', [sessionId])
    return Boolean(row)
  }

  async listRedemptions(discountId: string, query: ListQuery = {}): Promise<Page<any>> {
    const limit = clampLimit(query.limit)
    const cursor = decodeCursor(query.cursor)
    const q = likeTerm(query.q)
    const rows = await this.db.all<any>(
      `SELECT * FROM payvora_discount_redemptions
       WHERE discount_code_id=?
         AND (? IS NULL OR account_id LIKE ? OR COALESCE(user_id, '') LIKE ? OR context LIKE ?)
         AND (? IS NULL OR created_at < ? OR (created_at = ? AND id < ?))
       ORDER BY created_at DESC, id DESC
       LIMIT ?`,
      [discountId, q, q, q, q, cursor?.createdAt ?? null, cursor?.createdAt ?? null, cursor?.createdAt ?? null, cursor?.id ?? null, limit + 1],
    )
    return page(rows, limit, mapRedemption, (row) => row.id)
  }

  async getIdempotency(scope: string, key: string): Promise<any | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_idempotency WHERE scope=? AND key=?', [scope, key])
    if (!row) return null
    return { digest: row.request_digest, status: Number(row.status), response: JSON.parse(row.response_json) }
  }

  async putIdempotency(scope: string, key: string, digest: string, status: number, response: unknown): Promise<void> {
    await this.db.run(
      'INSERT INTO payvora_idempotency (scope, key, request_digest, response_json, status, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [scope, key, digest, JSON.stringify(response), status, this.iso()],
    )
  }

  async upsertService(input: { id: string; version: string; description: string; inputSchema: unknown; pricing: unknown; fulfillmentMode: string }): Promise<void> {
    const existing = await this.db.get('SELECT id FROM payvora_services WHERE id=?', [input.id])
    const ts = this.iso()
    if (!existing) {
      await this.db.run(
        `INSERT INTO payvora_services (id, version, description, input_schema_json, pricing_json, fulfillment_mode, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        [input.id, input.version, input.description, JSON.stringify(input.inputSchema), JSON.stringify(input.pricing), input.fulfillmentMode, ts, ts],
      )
    } else {
      await this.db.run(
        `UPDATE payvora_services SET version=?, description=?, input_schema_json=?, pricing_json=?, fulfillment_mode=?, updated_at=? WHERE id=?`,
        [input.version, input.description, JSON.stringify(input.inputSchema), JSON.stringify(input.pricing), input.fulfillmentMode, ts, input.id],
      )
    }
  }

  async listServices(): Promise<any[]> {
    const rows = await this.db.all<any>('SELECT * FROM payvora_services WHERE active=1 ORDER BY id')
    return rows.map(mapService)
  }

  async getService(id: string): Promise<any | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_services WHERE id=?', [id])
    return row ? mapService(row) : null
  }

  async insertQuote(input: any): Promise<void> {
    await this.db.run(
      `INSERT INTO payvora_quotes (id, service_id, service_version, input_json, input_digest, amount_subtotal_minor, tax_minor, amount_total_minor, currency, expires_at, one_time_price_id, account_id, quote_kind, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [input.id, input.serviceId, input.serviceVersion, JSON.stringify(input.input), input.inputDigest, input.subtotal, input.tax, input.total, input.currency, input.expiresAt, input.oneTimePriceId ?? null, input.accountId ?? null, input.quoteKind ?? 'service', this.iso()],
    )
  }

  async getQuote(id: string): Promise<any | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_quotes WHERE id=?', [id])
    if (!row) return null
    return {
      id: row.id,
      serviceId: row.service_id,
      serviceVersion: row.service_version,
      input: JSON.parse(row.input_json),
      inputDigest: row.input_digest,
      subtotal: Number(row.amount_subtotal_minor),
      tax: Number(row.tax_minor),
      total: Number(row.amount_total_minor),
      currency: row.currency,
      expiresAt: row.expires_at,
      consumedByOrderId: row.consumed_by_order_id,
      oneTimePriceId: row.one_time_price_id ?? null,
      accountId: row.account_id ?? null,
      quoteKind: row.quote_kind ?? 'service',
    }
  }

  async consumeQuote(quoteId: string, orderId: string): Promise<boolean> {
    const updated = await this.db.run('UPDATE payvora_quotes SET consumed_by_order_id=? WHERE id=? AND consumed_by_order_id IS NULL', [orderId, quoteId])
    return updated.changes === 1
  }

  async insertOrder(input: any): Promise<void> {
    const ts = this.iso()
    await this.db.run(
      `INSERT INTO payvora_orders (id, quote_id, access_token_hash, idempotency_key, payment_status, fulfillment_status, order_status, total_minor, currency, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'unpaid', 'not_started', 'open', ?, ?, ?, ?)`,
      [input.id, input.quoteId, input.accessTokenHash, input.idempotencyKey ?? null, input.total, input.currency, ts, ts],
    )
  }

  async getOrder(id: string): Promise<any | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_orders WHERE id=?', [id])
    return row ? mapOrder(row) : null
  }

  async updateOrder(id: string, patch: Record<string, unknown>): Promise<void> {
    const columns: Record<string, string> = {
      paymentStatus: 'payment_status',
      fulfillmentStatus: 'fulfillment_status',
      orderStatus: 'order_status',
      result: 'result_json',
      refundedMinor: 'refunded_minor',
      disputeStatus: 'dispute_status',
    }
    const sets: string[] = []
    const values: unknown[] = []
    for (const [key, column] of Object.entries(columns)) {
      if (key in patch) {
        const value = key === 'result' ? JSON.stringify(patch[key]) : patch[key]
        sets.push(`${column}=?`)
        values.push(value)
      }
    }
    sets.push('updated_at=?')
    values.push(this.iso(), id)
    await this.db.run(`UPDATE payvora_orders SET ${sets.join(', ')} WHERE id=?`, values)
  }

  async insertAttempt(input: any): Promise<void> {
    const ts = this.iso()
    await this.db.run(
      `INSERT INTO payvora_payment_attempts (id, order_id, channel, state, amount_minor, currency, stripe_payment_intent_id, checkout_session_id, idempotency_key, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [input.id, input.orderId, input.channel, input.state, input.amount, input.currency, input.paymentIntentId ?? null, input.checkoutSessionId ?? null, input.idempotencyKey ?? null, ts, ts],
    )
  }

  async listAttempts(orderId: string): Promise<any[]> {
    const rows = await this.db.all<any>('SELECT * FROM payvora_payment_attempts WHERE order_id=? ORDER BY created_at', [orderId])
    return rows.map(mapAttempt)
  }

  async updateAttempt(id: string, patch: { state?: string; paymentIntentId?: string; checkoutSessionId?: string; checkoutUrl?: string }): Promise<void> {
    await this.db.run(
      `UPDATE payvora_payment_attempts SET state=COALESCE(?, state), stripe_payment_intent_id=COALESCE(?, stripe_payment_intent_id), checkout_session_id=COALESCE(?, checkout_session_id), checkout_url=COALESCE(?, checkout_url), updated_at=? WHERE id=?`,
      [patch.state ?? null, patch.paymentIntentId ?? null, patch.checkoutSessionId ?? null, patch.checkoutUrl ?? null, this.iso(), id],
    )
  }

  async insertChallenge(input: any): Promise<void> {
    await this.db.run(
      `INSERT INTO payvora_challenges (id, order_id, attempt_id, purchase_id, binding_digest, amount_minor, currency, expires_at, state, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [input.id, input.orderId, input.attemptId, input.purchaseId ?? null, input.bindingDigest, input.amount, input.currency, input.expiresAt, input.state, this.iso()],
    )
  }

  async getChallenge(id: string): Promise<any | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_challenges WHERE id=?', [id])
    if (!row) return null
    return {
      id: row.id,
      orderId: row.order_id,
      attemptId: row.attempt_id,
      purchaseId: row.purchase_id ?? null,
      bindingDigest: row.binding_digest,
      amount: Number(row.amount_minor),
      currency: row.currency,
      expiresAt: row.expires_at,
      state: row.state,
      receipt: row.receipt_json ? JSON.parse(row.receipt_json) : null,
    }
  }

  async latestChallenge(orderId: string): Promise<any | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_challenges WHERE order_id=? ORDER BY created_at DESC LIMIT 1', [orderId])
    if (!row) return null
    return this.getChallenge(row.id)
  }

  async findOpenChallenge(orderId: string): Promise<any | null> {
    const row = await this.db.get<any>(`SELECT id FROM payvora_challenges WHERE order_id=? AND state='open' ORDER BY created_at DESC LIMIT 1`, [orderId])
    if (!row) return null
    return this.getChallenge(row.id)
  }

  async updateChallenge(id: string, patch: { state?: string; receipt?: unknown }): Promise<void> {
    await this.db.run('UPDATE payvora_challenges SET state=COALESCE(?, state), receipt_json=COALESCE(?, receipt_json) WHERE id=?', [patch.state ?? null, patch.receipt ? JSON.stringify(patch.receipt) : null, id])
  }

  async insertOutbox(aggregateId: string, kind: string, payload: unknown): Promise<string> {
    const id = createId('out')
    await this.db.run('INSERT INTO payvora_outbox (id, aggregate_id, kind, payload_json, created_at) VALUES (?, ?, ?, ?, ?)', [id, aggregateId, kind, JSON.stringify(payload), this.iso()])
    return id
  }

  async insertDomainEvent(event: { id: string; type: string; occurredAt: string; accountId: string | null; correlationId: string; data: unknown }): Promise<void> {
    const aggregateId = event.accountId ?? readAggregate(event.data) ?? event.correlationId
    await this.db.run(
      `INSERT INTO payvora_outbox (id, aggregate_id, kind, payload_json, created_at, account_id, status, attempts, max_attempts, correlation_id)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', 0, 8, ?)`,
      [event.id, aggregateId, event.type, JSON.stringify(event), event.occurredAt, event.accountId, event.correlationId],
    )
  }

  async listPendingOutbox(): Promise<any[]> {
    const rows = await this.db.all<any>(`SELECT * FROM payvora_outbox WHERE status IN ('pending', 'processing') ORDER BY created_at`)
    return rows.map(mapOutboxSummary)
  }

  async outboxCounts(): Promise<{ pending: number; dead: number }> {
    const row = await this.db.get<{ pending: number | null; dead: number | null }>(
      `SELECT SUM(CASE WHEN status IN ('pending', 'processing') THEN 1 ELSE 0 END) AS pending, SUM(CASE WHEN status='dead_letter' THEN 1 ELSE 0 END) AS dead FROM payvora_outbox`,
    )
    return { pending: Number(row?.pending ?? 0), dead: Number(row?.dead ?? 0) }
  }

  async claimOutbox(limit: number, leaseMs: number, now: Date): Promise<any[]> {
    const iso = now.toISOString()
    await this.db.run(
      `UPDATE payvora_outbox SET status='pending', lease_until=NULL, lease_owner=NULL WHERE status='processing' AND lease_until IS NOT NULL AND lease_until <= ?`,
      [iso],
    )
    const claimed: any[] = []
    for (let index = 0; index < limit; index += 1) {
      const row = await this.db.get<any>(
        `SELECT * FROM payvora_outbox WHERE status='pending' AND (next_attempt_at IS NULL OR next_attempt_at <= ?) ORDER BY created_at LIMIT 1`,
        [iso],
      )
      if (!row) break
      const owner = createId('lease')
      const leaseUntil = new Date(now.getTime() + leaseMs).toISOString()
      const updated = await this.db.run(
        `UPDATE payvora_outbox SET status='processing', lease_until=?, lease_owner=? WHERE id=? AND status='pending'`,
        [leaseUntil, owner, row.id],
      )
      if (updated.changes !== 1) continue
      claimed.push({ ...mapOutboxSummary(row), leaseOwner: owner, event: JSON.parse(row.payload_json) })
    }
    return claimed
  }

  async claimOutboxById(id: string, leaseMs: number, now: Date): Promise<any | null> {
    const owner = createId('lease')
    const leaseUntil = new Date(now.getTime() + leaseMs).toISOString()
    const updated = await this.db.run(
      `UPDATE payvora_outbox SET status='processing', lease_until=?, lease_owner=? WHERE id=? AND status='pending'`,
      [leaseUntil, owner, id],
    )
    if (updated.changes !== 1) return null
    const row = await this.db.get<any>('SELECT * FROM payvora_outbox WHERE id=?', [id])
    if (!row) return null
    return { ...mapOutboxSummary(row), leaseOwner: owner, event: JSON.parse(row.payload_json) }
  }

  async markOutboxPublished(id: string, leaseOwner?: string): Promise<boolean> {
    const updated = leaseOwner
      ? await this.db.run(`UPDATE payvora_outbox SET status='published', published_at=?, lease_until=NULL, lease_owner=NULL WHERE id=? AND lease_owner=?`, [this.iso(), id, leaseOwner])
      : await this.db.run(`UPDATE payvora_outbox SET status='published', published_at=?, lease_until=NULL, lease_owner=NULL WHERE id=?`, [this.iso(), id])
    return updated.changes === 1
  }

  async failOutbox(id: string, error: string, now: Date, leaseOwner?: string): Promise<'retry' | 'dead' | 'skipped'> {
    const row = await this.db.get<any>('SELECT attempts, max_attempts, lease_owner FROM payvora_outbox WHERE id=?', [id])
    if (!row) return 'skipped'
    if (leaseOwner && row.lease_owner !== leaseOwner) return 'skipped'
    const attempts = Number(row.attempts ?? 0) + 1
    const maxAttempts = Number(row.max_attempts ?? 8)
    const message = error.slice(0, 500)
    if (attempts >= maxAttempts) {
      await this.db.run(
        `UPDATE payvora_outbox SET status='dead_letter', attempts=?, last_error=?, lease_until=NULL, lease_owner=NULL WHERE id=?`,
        [attempts, message, id],
      )
      return 'dead'
    }
    const delay = Math.min(60 * 60 * 1000, 1000 * 2 ** (attempts - 1))
    const nextAttemptAt = new Date(now.getTime() + delay).toISOString()
    await this.db.run(
      `UPDATE payvora_outbox SET status='pending', attempts=?, next_attempt_at=?, last_error=?, lease_until=NULL, lease_owner=NULL WHERE id=?`,
      [attempts, nextAttemptAt, message, id],
    )
    return 'retry'
  }

  async resetOutbox(id: string): Promise<boolean> {
    const updated = await this.db.run(
      `UPDATE payvora_outbox SET status='pending', attempts=0, next_attempt_at=NULL, last_error=NULL, lease_until=NULL, lease_owner=NULL, published_at=NULL WHERE id=?`,
      [id],
    )
    return updated.changes === 1
  }

  async listDeadLetters(query: ListQuery = {}): Promise<Page<any>> {
    const limit = clampLimit(query.limit)
    const cursor = decodeCursor(query.cursor)
    const rows = await this.db.all<any>(
      `SELECT * FROM payvora_outbox
       WHERE status='dead_letter'
         AND (? IS NULL OR created_at < ? OR (created_at = ? AND id < ?))
       ORDER BY created_at DESC, id DESC
       LIMIT ?`,
      [cursor?.createdAt ?? null, cursor?.createdAt ?? null, cursor?.createdAt ?? null, cursor?.id ?? null, limit + 1],
    )
    return page(rows, limit, mapOutboxSummary, (row) => row.id)
  }

  async publishOutbox(id: string): Promise<void> {
    await this.db.run(`UPDATE payvora_outbox SET published_at=?, status='published', lease_until=NULL, lease_owner=NULL WHERE id=?`, [this.iso(), id])
  }

  async insertJob(orderId: string): Promise<void> {
    const existing = await this.db.get('SELECT id FROM payvora_jobs WHERE order_id=?', [orderId])
    if (existing) return
    const ts = this.iso()
    await this.db.run('INSERT INTO payvora_jobs (id, order_id, status, attempts, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)', [createId('job'), orderId, 'queued', ts, ts])
  }

  async claimJob(leaseMs = 60_000): Promise<any | null> {
    const now = this.iso()
    await this.db.run(
      `UPDATE payvora_jobs SET status='queued', lease_until=NULL, lease_owner=NULL WHERE status='running' AND lease_until IS NOT NULL AND lease_until <= ?`,
      [now],
    )
    const row = await this.db.get<any>(`SELECT * FROM payvora_jobs WHERE status='queued' ORDER BY created_at LIMIT 1`)
    if (!row) return null
    const token = Number(row.attempt_token ?? 0) + 1
    const leaseUntil = new Date(this.clock().getTime() + leaseMs).toISOString()
    const updated = await this.db.run(
      `UPDATE payvora_jobs SET status='running', attempts=attempts+1, lease_until=?, lease_owner=?, attempt_token=?, updated_at=? WHERE id=? AND status='queued'`,
      [leaseUntil, createId('wrk'), token, now, row.id],
    )
    if (updated.changes !== 1) return this.claimJob(leaseMs)
    return { id: row.id, orderId: row.order_id, status: 'running', attempts: Number(row.attempts) + 1, attemptToken: token }
  }

  async updateJob(id: string, status: string, lastError?: string, attemptToken?: number): Promise<boolean> {
    const updated = attemptToken == null
      ? await this.db.run('UPDATE payvora_jobs SET status=?, last_error=?, lease_until=NULL, updated_at=? WHERE id=?', [status, lastError ?? null, this.iso(), id])
      : await this.db.run('UPDATE payvora_jobs SET status=?, last_error=?, lease_until=NULL, updated_at=? WHERE id=? AND attempt_token=?', [status, lastError ?? null, this.iso(), id, attemptToken])
    return updated.changes === 1
  }

  async countStaleAttempts(olderThanIso: string): Promise<any[]> {
    return this.db.all(
      `SELECT id, order_id, channel, state, updated_at, checkout_session_id FROM payvora_payment_attempts WHERE state IN ('attempting', 'processing') AND updated_at <= ?`,
      [olderThanIso],
    )
  }

  async findAttemptByPaymentIntent(paymentIntentId: string): Promise<any | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_payment_attempts WHERE stripe_payment_intent_id=? ORDER BY created_at DESC LIMIT 1', [paymentIntentId])
    return row ? mapAttempt(row) : null
  }

  async listAttemptsWithIntent(olderThanIso: string): Promise<any[]> {
    const rows = await this.db.all<any>(
      `SELECT * FROM payvora_payment_attempts WHERE state IN ('attempting', 'processing') AND stripe_payment_intent_id IS NOT NULL AND updated_at <= ?`,
      [olderThanIso],
    )
    return rows.map(mapAttempt)
  }

  async expireStaleAttempts(olderThanIso: string): Promise<string[]> {
    const stale = await this.db.all<any>(
      `SELECT id FROM payvora_payment_attempts WHERE state='attempting' AND stripe_payment_intent_id IS NULL AND updated_at <= ?`,
      [olderThanIso],
    )
    const expired: string[] = []
    for (const row of stale) {
      const updated = await this.db.run(
        `UPDATE payvora_payment_attempts SET state='expired', updated_at=? WHERE id=? AND state='attempting' AND stripe_payment_intent_id IS NULL`,
        [this.iso(), row.id],
      )
      if (updated.changes === 1) expired.push(row.id)
    }
    return expired
  }

  async close(): Promise<void> {
    await this.db.close()
  }

  async upsertPackagePrice(packageId: string, currency: string, amountCents: number): Promise<CurrencyPriceRow> {
    return this.upsertCurrencyPrice('payvora_credit_package_prices', 'package_id', 'pkgp', packageId, currency, amountCents, 0)
  }

  async listPackagePrices(packageId: string): Promise<CurrencyPriceRow[]> {
    return this.listCurrencyPrices('payvora_credit_package_prices', 'package_id', packageId)
  }

  async markPackagePriceSynced(id: string, stripePriceId: string, syncedAmountCents: number): Promise<void> {
    await this.markCurrencyPriceSynced('payvora_credit_package_prices', id, stripePriceId, syncedAmountCents)
  }

  async upsertOneTimeAmount(offerId: string, currency: string, amountCents: number, creditsGranted = 0): Promise<CurrencyPriceRow> {
    return this.upsertCurrencyPrice('payvora_one_time_amounts', 'offer_id', 'otpa', offerId, currency, amountCents, creditsGranted)
  }

  async listOneTimeAmounts(offerId: string): Promise<CurrencyPriceRow[]> {
    return this.listCurrencyPrices('payvora_one_time_amounts', 'offer_id', offerId)
  }

  async markOneTimeAmountSynced(id: string, stripePriceId: string, syncedAmountCents: number): Promise<void> {
    await this.markCurrencyPriceSynced('payvora_one_time_amounts', id, stripePriceId, syncedAmountCents)
  }

  async upsertPlanTopUp(planId: string, currency: string, amountCents: number, credits: number): Promise<CurrencyPriceRow> {
    return this.upsertCurrencyPrice('payvora_plan_topup_prices', 'plan_id', 'ptop', planId, currency, amountCents, credits)
  }

  async listPlanTopUps(planId: string): Promise<CurrencyPriceRow[]> {
    return this.listCurrencyPrices('payvora_plan_topup_prices', 'plan_id', planId)
  }

  async markPlanTopUpSynced(id: string, stripePriceId: string, syncedAmountCents: number): Promise<void> {
    await this.markCurrencyPriceSynced('payvora_plan_topup_prices', id, stripePriceId, syncedAmountCents)
  }

  async markPlanMeter(planId: string, stripeMeterId: string, eventName: string): Promise<void> {
    await this.db.run('UPDATE payvora_plans SET stripe_meter_id=?, stripe_meter_event_name=?, updated_at=? WHERE id=?', [stripeMeterId, eventName, this.iso(), planId])
  }

  async listExpiredManualPlans(nowIso: string): Promise<AccountRow[]> {
    const rows = await this.db.all<any>('SELECT * FROM payvora_accounts WHERE manual_plan_expires_at IS NOT NULL AND manual_plan_expires_at <= ?', [nowIso])
    return rows.map(mapAccount)
  }

  async insertCustomContract(input: {
    accountId: string
    planId: string | null
    name: string
    creditsPerPeriod: number
    unitAmountMinor: number
    currency: string
    interval: string
    intervalCount: number
    fixedEndDate: string | null
    overageUnitAmountMinor: number | null
    collectionMethod: string
    daysUntilDue: number | null
    customFields: Array<{ name: string; value: string }> | null
    sendInvoiceEmail: boolean
    autoConvertToCard: boolean
  }): Promise<string> {
    const id = createId('ctr')
    const ts = this.iso()
    const intervalCol = this.quoteIdent('interval')
    await this.db.run(
      `INSERT INTO payvora_custom_contracts (
        id, account_id, plan_id, name, credits_per_period, unit_amount_minor, currency, ${intervalCol}, interval_count,
        fixed_end_date, overage_unit_amount_minor, collection_method, days_until_due, custom_fields_json,
        send_invoice_email, auto_convert_to_card, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      [id, input.accountId, input.planId, input.name, input.creditsPerPeriod, input.unitAmountMinor, input.currency, input.interval, input.intervalCount, input.fixedEndDate, input.overageUnitAmountMinor, input.collectionMethod, input.daysUntilDue, input.customFields ? JSON.stringify(input.customFields) : null, input.sendInvoiceEmail ? 1 : 0, input.autoConvertToCard ? 1 : 0, ts, ts],
    )
    return id
  }

  async updateCustomContract(id: string, patch: Record<string, unknown>): Promise<void> {
    const columns: Record<string, string> = {
      planId: 'plan_id',
      stripeProductId: 'stripe_product_id',
      stripePriceId: 'stripe_price_id',
      stripeMeteredPriceId: 'stripe_metered_price_id',
      stripeSubscriptionId: 'stripe_subscription_id',
      stripeInvoiceId: 'stripe_invoice_id',
      checkoutUrl: 'checkout_url',
      hostedInvoiceUrl: 'hosted_invoice_url',
      status: 'status',
    }
    const sets: string[] = []
    const values: unknown[] = []
    for (const [key, column] of Object.entries(columns)) {
      if (key in patch) {
        sets.push(`${column}=?`)
        values.push(patch[key])
      }
    }
    if (!sets.length) return
    sets.push('updated_at=?')
    values.push(this.iso(), id)
    await this.db.run(`UPDATE payvora_custom_contracts SET ${sets.join(', ')} WHERE id=?`, values)
  }

  async getCustomContract(id: string): Promise<Record<string, unknown> | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_custom_contracts WHERE id=?', [id])
    if (!row) return null
    return {
      id: row.id,
      accountId: row.account_id,
      planId: row.plan_id,
      name: row.name,
      creditsPerPeriod: Number(row.credits_per_period),
      unitAmountMinor: Number(row.unit_amount_minor),
      currency: row.currency,
      interval: row.interval,
      intervalCount: Number(row.interval_count),
      fixedEndDate: row.fixed_end_date,
      overageUnitAmountMinor: row.overage_unit_amount_minor == null ? null : Number(row.overage_unit_amount_minor),
      collectionMethod: row.collection_method,
      daysUntilDue: row.days_until_due == null ? null : Number(row.days_until_due),
      customFields: row.custom_fields_json ? JSON.parse(row.custom_fields_json) : [],
      sendInvoiceEmail: bit(row.send_invoice_email),
      autoConvertToCard: bit(row.auto_convert_to_card),
      stripeProductId: row.stripe_product_id,
      stripePriceId: row.stripe_price_id,
      stripeMeteredPriceId: row.stripe_metered_price_id,
      stripeSubscriptionId: row.stripe_subscription_id,
      stripeInvoiceId: row.stripe_invoice_id,
      checkoutUrl: row.checkout_url,
      hostedInvoiceUrl: row.hosted_invoice_url,
      status: row.status,
    }
  }

  async findCustomProductId(): Promise<string | null> {
    const row = await this.db.get<any>('SELECT stripe_product_id FROM payvora_custom_contracts WHERE stripe_product_id IS NOT NULL LIMIT 1')
    return row?.stripe_product_id ?? null
  }

  async insertTrial(input: { accountId: string; status: string; setupIntentId?: string | null; targetPlanId?: string | null; targetInterval?: string | null; currency?: string | null; trialCredits?: number; stepDownPlanId?: string | null; autoChargeDiscountCode?: string | null }): Promise<TrialRow> {
    const id = createId('trl')
    const ts = this.iso()
    await this.db.run(
      `INSERT INTO payvora_trials (
        id, account_id, status, setup_intent_id, target_plan_id, target_interval, currency, trial_credits,
        step_down_plan_id, auto_charge_discount_code, charge_attempts, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      [id, input.accountId, input.status, input.setupIntentId ?? null, input.targetPlanId ?? null, input.targetInterval ?? null, input.currency ?? null, input.trialCredits ?? 0, input.stepDownPlanId ?? null, input.autoChargeDiscountCode ?? null, ts, ts],
    )
    return (await this.getTrial(id))!
  }

  async updateTrial(id: string, patch: Partial<TrialRow>): Promise<void> {
    const columns: Array<[keyof TrialRow, string]> = [
      ['status', 'status'],
      ['setupIntentId', 'setup_intent_id'],
      ['paymentMethodId', 'payment_method_id'],
      ['cardFingerprint', 'card_fingerprint'],
      ['cardFunding', 'card_funding'],
      ['targetPlanId', 'target_plan_id'],
      ['targetInterval', 'target_interval'],
      ['currency', 'currency'],
      ['trialCredits', 'trial_credits'],
      ['startsAt', 'starts_at'],
      ['endsAt', 'ends_at'],
      ['reminderSentAt', 'reminder_sent_at'],
      ['chargeAttempts', 'charge_attempts'],
      ['nextChargeAt', 'next_charge_at'],
      ['lastDeclineCode', 'last_decline_code'],
      ['stepDownPlanId', 'step_down_plan_id'],
      ['autoChargeDiscountCode', 'auto_charge_discount_code'],
      ['cancelReason', 'cancel_reason'],
    ]
    const sets: string[] = []
    const params: unknown[] = []
    for (const [key, column] of columns) {
      if (patch[key] !== undefined) {
        sets.push(`${column}=?`)
        params.push(patch[key])
      }
    }
    if (!sets.length) return
    sets.push('updated_at=?')
    params.push(this.iso(), id)
    await this.db.run(`UPDATE payvora_trials SET ${sets.join(', ')} WHERE id=?`, params)
  }

  async getTrial(id: string): Promise<TrialRow | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_trials WHERE id=?', [id])
    return row ? mapTrial(row) : null
  }

  async getTrialBySetupIntent(setupIntentId: string): Promise<TrialRow | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_trials WHERE setup_intent_id=? ORDER BY created_at DESC LIMIT 1', [setupIntentId])
    return row ? mapTrial(row) : null
  }

  async findOpenTrial(accountId: string): Promise<TrialRow | null> {
    const row = await this.db.get<any>("SELECT * FROM payvora_trials WHERE account_id=? AND status IN ('pending_card', 'active', 'converting') ORDER BY created_at DESC LIMIT 1", [accountId])
    return row ? mapTrial(row) : null
  }

  async listTrialsNeedingReminder(reminderBeforeIso: string, nowIsoValue: string): Promise<TrialRow[]> {
    const rows = await this.db.all<any>(
      "SELECT * FROM payvora_trials WHERE status='active' AND reminder_sent_at IS NULL AND ends_at IS NOT NULL AND ends_at <= ? AND ends_at > ? ORDER BY ends_at, id",
      [reminderBeforeIso, nowIsoValue],
    )
    return rows.map(mapTrial)
  }

  async listTrialsDueForCharge(nowIsoValue: string): Promise<TrialRow[]> {
    const rows = await this.db.all<any>(
      `SELECT * FROM payvora_trials WHERE (
        (status='active' AND ends_at IS NOT NULL AND ends_at <= ?)
        OR (status='converting' AND next_charge_at IS NOT NULL AND next_charge_at <= ?)
      ) ORDER BY ends_at, id`,
      [nowIsoValue, nowIsoValue],
    )
    return rows.map(mapTrial)
  }

  async insertTrialSignal(input: { accountId: string; setupIntentId?: string | null; cardFingerprint?: string | null; declineCode?: string | null }): Promise<void> {
    await this.db.run(
      'INSERT INTO payvora_trial_signals (id, account_id, setup_intent_id, card_fingerprint, decline_code, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [createId('sig'), input.accountId, input.setupIntentId ?? null, input.cardFingerprint ?? null, input.declineCode ?? null, this.iso()],
    )
  }

  async countTrialSignals(accountId: string): Promise<number> {
    const row = await this.db.get<{ total: number | string | null }>('SELECT COUNT(*) AS total FROM payvora_trial_signals WHERE account_id=?', [accountId])
    return Number(row?.total ?? 0)
  }

  async nextCatalogVersion(): Promise<number> {
    const row = await this.db.get<{ version: number | string | null }>('SELECT MAX(version) AS version FROM payvora_catalogs')
    return Number(row?.version ?? 0) + 1
  }

  async insertCatalog(input: { name: string; parentCatalogId?: string | null; isOverlay?: boolean; overlayStartsAt?: string | null; overlayEndsAt?: string | null; metadata?: Record<string, unknown> | null }): Promise<CatalogRow> {
    const id = createId('cat')
    const version = await this.nextCatalogVersion()
    await this.db.run(
      `INSERT INTO payvora_catalogs (id, version, name, status, parent_catalog_id, is_overlay, overlay_starts_at, overlay_ends_at, metadata_json, created_at)
       VALUES (?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?)`,
      [id, version, input.name, input.parentCatalogId ?? null, input.isOverlay ? 1 : 0, input.overlayStartsAt ?? null, input.overlayEndsAt ?? null, input.metadata ? JSON.stringify(input.metadata) : null, this.iso()],
    )
    return (await this.getCatalog(id))!
  }

  async getCatalog(id: string): Promise<CatalogRow | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_catalogs WHERE id=?', [id])
    return row ? mapCatalog(row) : null
  }

  async updateCatalog(id: string, patch: { status?: CatalogStatus; configHash?: string | null; publishedAt?: string | null }): Promise<void> {
    const sets: string[] = []
    const values: unknown[] = []
    if (patch.status !== undefined) {
      sets.push('status=?')
      values.push(patch.status)
    }
    if (patch.configHash !== undefined) {
      sets.push('config_hash=?')
      values.push(patch.configHash)
    }
    if (patch.publishedAt !== undefined) {
      sets.push('published_at=?')
      values.push(patch.publishedAt)
    }
    if (!sets.length) return
    values.push(id)
    await this.db.run(`UPDATE payvora_catalogs SET ${sets.join(', ')} WHERE id=?`, values)
  }

  async archiveOtherDefaults(exceptId: string): Promise<void> {
    await this.db.run(`UPDATE payvora_catalogs SET status='archived' WHERE status='published' AND is_overlay=0 AND id<>?`, [exceptId])
  }

  async publishedDefault(): Promise<CatalogRow | null> {
    const row = await this.db.get<any>(`SELECT * FROM payvora_catalogs WHERE status='published' AND is_overlay=0 ORDER BY version DESC LIMIT 1`)
    return row ? mapCatalog(row) : null
  }

  async activeOverlay(nowIsoValue: string): Promise<CatalogRow | null> {
    const row = await this.db.get<any>(
      `SELECT * FROM payvora_catalogs WHERE status='published' AND is_overlay=1 AND overlay_starts_at IS NOT NULL AND overlay_ends_at IS NOT NULL AND overlay_starts_at<=? AND overlay_ends_at>=? ORDER BY version DESC LIMIT 1`,
      [nowIsoValue, nowIsoValue],
    )
    return row ? mapCatalog(row) : null
  }

  async insertCatalogEntry(input: Omit<CatalogEntryRow, 'id' | 'configHash' | 'createdAt'>): Promise<CatalogEntryRow> {
    const id = createId('ent')
    await this.db.run(
      `INSERT INTO payvora_catalog_entries (
        id, catalog_id, plan_id, display_order, visibility, credits_per_period, prices_json, overage_json, topup_json, rollover_policy_json, discount_rules_json, trial_config_json, annual_credit_release_mode, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, input.catalogId, input.planId, input.displayOrder, input.visibility, input.creditsPerPeriod, JSON.stringify(input.prices), input.overage ? JSON.stringify(input.overage) : null, input.topup ? JSON.stringify(input.topup) : null, input.rolloverPolicy ? JSON.stringify(input.rolloverPolicy) : null, input.discountRules ? JSON.stringify(input.discountRules) : null, input.trialConfig ? JSON.stringify(input.trialConfig) : null, input.annualCreditReleaseMode, this.iso()],
    )
    return (await this.getCatalogEntry(id))!
  }

  async updateCatalogEntry(id: string, input: Omit<CatalogEntryRow, 'id' | 'catalogId' | 'createdAt'>): Promise<void> {
    await this.db.run(
      `UPDATE payvora_catalog_entries SET plan_id=?, display_order=?, visibility=?, credits_per_period=?, prices_json=?, overage_json=?, topup_json=?, rollover_policy_json=?, discount_rules_json=?, trial_config_json=?, annual_credit_release_mode=?, config_hash=? WHERE id=?`,
      [input.planId, input.displayOrder, input.visibility, input.creditsPerPeriod, JSON.stringify(input.prices), input.overage ? JSON.stringify(input.overage) : null, input.topup ? JSON.stringify(input.topup) : null, input.rolloverPolicy ? JSON.stringify(input.rolloverPolicy) : null, input.discountRules ? JSON.stringify(input.discountRules) : null, input.trialConfig ? JSON.stringify(input.trialConfig) : null, input.annualCreditReleaseMode, input.configHash, id],
    )
  }

  async getCatalogEntry(id: string): Promise<CatalogEntryRow | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_catalog_entries WHERE id=?', [id])
    return row ? mapCatalogEntry(row) : null
  }

  async listCatalogEntries(catalogId: string): Promise<CatalogEntryRow[]> {
    const rows = await this.db.all<any>('SELECT * FROM payvora_catalog_entries WHERE catalog_id=? ORDER BY display_order ASC, plan_id ASC', [catalogId])
    return rows.map(mapCatalogEntry)
  }

  async deleteCatalog(id: string): Promise<void> {
    await this.db.run('DELETE FROM payvora_catalog_entries WHERE catalog_id=?', [id])
    await this.db.run('DELETE FROM payvora_catalogs WHERE id=?', [id])
  }

  async upsertPlanOveragePrice(planId: string, currency: string, interval: string, unitAmountMinor: number): Promise<OveragePriceRow> {
    const intervalCol = this.quoteIdent('interval')
    const existing = await this.db.get<any>(`SELECT * FROM payvora_plan_overage_prices WHERE plan_id=? AND currency=? AND ${intervalCol}=?`, [planId, currency, interval])
    const ts = this.iso()
    if (!existing) {
      const id = createId('ovg')
      await this.db.run(
        `INSERT INTO payvora_plan_overage_prices (id, plan_id, currency, ${intervalCol}, unit_amount_minor, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
        [id, planId, currency, interval, unitAmountMinor, ts, ts],
      )
    } else {
      await this.db.run(`UPDATE payvora_plan_overage_prices SET unit_amount_minor=?, active=1, updated_at=? WHERE id=?`, [unitAmountMinor, ts, existing.id])
    }
    return (await this.listPlanOveragePrices(planId)).find((price) => price.currency === currency && price.interval === interval)!
  }

  async listPlanOveragePrices(planId: string): Promise<OveragePriceRow[]> {
    const rows = await this.db.all<any>('SELECT * FROM payvora_plan_overage_prices WHERE plan_id=? ORDER BY currency', [planId])
    return rows.map((row) => ({
      id: row.id,
      planId: row.plan_id,
      currency: row.currency,
      interval: row.interval,
      unitAmountMinor: Number(row.unit_amount_minor),
      stripePriceId: row.stripe_price_id ?? null,
      syncedAmountMinor: row.synced_amount_minor == null ? null : Number(row.synced_amount_minor),
      active: bit(row.active),
    }))
  }

  async markPlanOverageSynced(id: string, stripePriceId: string, syncedAmountMinor: number): Promise<void> {
    await this.db.run('UPDATE payvora_plan_overage_prices SET stripe_price_id=?, synced_amount_minor=?, updated_at=? WHERE id=?', [stripePriceId, syncedAmountMinor, this.iso(), id])
  }

  async addMeteredOverage(accountId: string, amount: number): Promise<void> {
    await this.db.run('UPDATE payvora_accounts SET metered_overage_credits = metered_overage_credits + ?, updated_at=? WHERE account_id=?', [amount, this.iso(), accountId])
  }

  async setPlanActive(id: string, active: boolean): Promise<void> {
    await this.db.run('UPDATE payvora_plans SET is_active=?, updated_at=? WHERE id=?', [active ? 1 : 0, this.iso(), id])
  }

  async setPackageActive(id: string, active: boolean): Promise<void> {
    await this.db.run('UPDATE payvora_credit_packages SET is_active=?, updated_at=? WHERE id=?', [active ? 1 : 0, this.iso(), id])
  }

  async setOneTimeActive(id: string, active: boolean): Promise<void> {
    await this.db.run('UPDATE payvora_one_time_prices SET is_active=?, updated_at=? WHERE id=?', [active ? 1 : 0, this.iso(), id])
  }

  async insertPurchase(input: { id?: string; kind: string; accountId?: string | null; orderId?: string | null; targetId: string; billingInterval?: string | null; amountMinor: number; currency: string; state: string; channel?: string | null; idempotencyKey?: string | null; promotionCode?: string | null; metadata?: Record<string, unknown> }): Promise<any> {
    const id = input.id ?? createId('pur')
    const ts = this.iso()
    await this.db.run(
      `INSERT INTO payvora_purchases (id, kind, order_id, account_id, target_id, billing_interval, amount_minor, currency, state, channel, idempotency_key, promotion_code, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, input.kind, input.orderId ?? null, input.accountId ?? null, input.targetId, input.billingInterval ?? null, input.amountMinor, input.currency, input.state, input.channel ?? null, input.idempotencyKey ?? null, input.promotionCode ?? null, input.metadata ? JSON.stringify(input.metadata) : null, ts, ts],
    )
    return this.getPurchase(id)
  }

  async getPurchase(id: string): Promise<any | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_purchases WHERE id=?', [id])
    return row ? mapPurchase(row) : null
  }

  async findOpenPurchase(accountId: string): Promise<any | null> {
    const row = await this.db.get<any>(`SELECT * FROM payvora_purchases WHERE account_id=? AND state IN ('attempting', 'processing') ORDER BY created_at DESC LIMIT 1`, [accountId])
    return row ? mapPurchase(row) : null
  }

  async findPurchaseByOrder(orderId: string): Promise<any | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_purchases WHERE order_id=? ORDER BY created_at DESC LIMIT 1', [orderId])
    return row ? mapPurchase(row) : null
  }

  async findPurchaseByIdempotency(accountId: string, idempotencyKey: string): Promise<any | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_purchases WHERE account_id=? AND idempotency_key=? ORDER BY created_at DESC LIMIT 1', [accountId, idempotencyKey])
    return row ? mapPurchase(row) : null
  }

  async findPurchaseByPaymentIntent(paymentIntentId: string): Promise<any | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_purchases WHERE stripe_payment_intent_id=? ORDER BY created_at DESC LIMIT 1', [paymentIntentId])
    return row ? mapPurchase(row) : null
  }

  async updatePurchase(id: string, patch: { state?: string; paymentIntentId?: string | null; checkoutSessionId?: string | null; checkoutUrl?: string | null; amountMinor?: number; refundedMinor?: number; disputeStatus?: string | null }): Promise<void> {
    await this.db.run(
      `UPDATE payvora_purchases SET
         state=COALESCE(?, state),
         stripe_payment_intent_id=COALESCE(?, stripe_payment_intent_id),
         checkout_session_id=COALESCE(?, checkout_session_id),
         checkout_url=COALESCE(?, checkout_url),
         amount_minor=COALESCE(?, amount_minor),
         refunded_minor=COALESCE(?, refunded_minor),
         dispute_status=COALESCE(?, dispute_status),
         updated_at=?
       WHERE id=?`,
      [patch.state ?? null, patch.paymentIntentId ?? null, patch.checkoutSessionId ?? null, patch.checkoutUrl ?? null, patch.amountMinor ?? null, patch.refundedMinor ?? null, patch.disputeStatus ?? null, this.iso(), id],
    )
  }

  async listPurchasesWithIntent(olderThanIso: string): Promise<any[]> {
    const rows = await this.db.all<any>(
      `SELECT * FROM payvora_purchases WHERE state IN ('attempting', 'processing') AND stripe_payment_intent_id IS NOT NULL AND updated_at <= ?`,
      [olderThanIso],
    )
    return rows.map(mapPurchase)
  }

  private async upsertCurrencyPrice(table: string, parentColumn: string, prefix: string, parentId: string, currency: string, amountCents: number, creditsGranted: number): Promise<CurrencyPriceRow> {
    const existing = await this.db.get<any>(`SELECT * FROM ${table} WHERE ${parentColumn}=? AND currency=?`, [parentId, currency])
    const ts = this.iso()
    const creditColumn = table === 'payvora_plan_topup_prices' ? 'credits' : table === 'payvora_one_time_amounts' ? 'credits_granted' : null
    if (!existing) {
      const id = createId(prefix)
      if (creditColumn) {
        await this.db.run(
          `INSERT INTO ${table} (id, ${parentColumn}, currency, amount_cents, ${creditColumn}, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
          [id, parentId, currency, amountCents, creditsGranted, ts, ts],
        )
      } else {
        await this.db.run(
          `INSERT INTO ${table} (id, ${parentColumn}, currency, amount_cents, active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)`,
          [id, parentId, currency, amountCents, ts, ts],
        )
      }
    } else if (creditColumn) {
      await this.db.run(`UPDATE ${table} SET amount_cents=?, ${creditColumn}=?, active=1, updated_at=? WHERE id=?`, [amountCents, creditsGranted, ts, existing.id])
    } else {
      await this.db.run(`UPDATE ${table} SET amount_cents=?, active=1, updated_at=? WHERE id=?`, [amountCents, ts, existing.id])
    }
    const rows = await this.listCurrencyPrices(table, parentColumn, parentId)
    return rows.find((row) => row.currency === currency)!
  }

  private async listCurrencyPrices(table: string, parentColumn: string, parentId: string): Promise<CurrencyPriceRow[]> {
    const creditColumn = table === 'payvora_plan_topup_prices' ? 'credits' : table === 'payvora_one_time_amounts' ? 'credits_granted' : null
    const creditSelect = creditColumn ? `${creditColumn} AS credits_granted` : '0 AS credits_granted'
    const rows = await this.db.all<any>(`SELECT id, ${parentColumn} AS parent_id, currency, amount_cents, ${creditSelect}, stripe_price_id, synced_amount_cents, active FROM ${table} WHERE ${parentColumn}=? ORDER BY currency`, [parentId])
    return rows.map((row) => ({
      id: row.id,
      parentId: row.parent_id,
      currency: row.currency,
      amountCents: Number(row.amount_cents),
      creditsGranted: Number(row.credits_granted ?? 0),
      stripePriceId: row.stripe_price_id,
      syncedAmountCents: row.synced_amount_cents == null ? null : Number(row.synced_amount_cents),
      active: bit(row.active),
    }))
  }

  private async markCurrencyPriceSynced(table: string, id: string, stripePriceId: string, syncedAmountCents: number): Promise<void> {
    await this.db.run(`UPDATE ${table} SET stripe_price_id=?, synced_amount_cents=?, updated_at=? WHERE id=?`, [stripePriceId, syncedAmountCents, this.iso(), id])
  }

  private async backfillCatalogPrices(): Promise<void> {
    const packs = await this.db.all<any>('SELECT id, currency, amount_cents FROM payvora_credit_packages')
    for (const pack of packs) {
      const existing = await this.db.get('SELECT id FROM payvora_credit_package_prices WHERE package_id=? AND currency=?', [pack.id, pack.currency])
      if (!existing) await this.upsertPackagePrice(pack.id, pack.currency, Number(pack.amount_cents))
    }
    const offers = await this.db.all<any>('SELECT id, currency, amount_cents, credits_granted FROM payvora_one_time_prices')
    for (const offer of offers) {
      const existing = await this.db.get('SELECT id FROM payvora_one_time_amounts WHERE offer_id=? AND currency=?', [offer.id, offer.currency])
      if (!existing) await this.upsertOneTimeAmount(offer.id, offer.currency, Number(offer.amount_cents), Number(offer.credits_granted ?? 0))
    }
    const plans = await this.db.all<any>('SELECT id, currency, top_up_pack_amount_cents, top_up_pack_credits FROM payvora_plans WHERE top_up_pack_amount_cents IS NOT NULL AND top_up_pack_amount_cents > 0')
    for (const plan of plans) {
      const existing = await this.db.get('SELECT id FROM payvora_plan_topup_prices WHERE plan_id=? AND currency=?', [plan.id, plan.currency])
      if (!existing) await this.upsertPlanTopUp(plan.id, plan.currency, Number(plan.top_up_pack_amount_cents), Number(plan.top_up_pack_credits ?? 0))
    }
  }

  async insertVoucherBatch(input: { name: string; kind: VoucherKind; creditsAmount: number; grantMode: VoucherGrantMode; expiresAt?: string | null; metadata?: Record<string, unknown> | null }): Promise<VoucherBatchRow> {
    const id = createId('vba')
    const ts = this.iso()
    await this.db.run(
      `INSERT INTO payvora_voucher_batches (id, name, kind, credits_amount, grant_mode, expires_at, metadata_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, input.name, input.kind, input.creditsAmount, input.grantMode, input.expiresAt ?? null, input.metadata ? JSON.stringify(input.metadata) : null, ts, ts],
    )
    return (await this.getVoucherBatch(id))!
  }

  async getVoucherBatch(id: string): Promise<VoucherBatchRow | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_voucher_batches WHERE id=?', [id])
    return row ? mapVoucherBatch(row) : null
  }

  async updateVoucherBatch(id: string, patch: { creditsAmount?: number; expiresAt?: string | null; disabledAt?: string | null; revokedAt?: string | null; metadata?: Record<string, unknown> | null }): Promise<VoucherBatchRow | null> {
    const current = await this.getVoucherBatch(id)
    if (!current) return null
    const ts = this.iso()
    await this.db.run(
      `UPDATE payvora_voucher_batches SET credits_amount=?, expires_at=?, disabled_at=?, revoked_at=?, metadata_json=?, updated_at=? WHERE id=?`,
      [
        patch.creditsAmount ?? current.creditsAmount,
        patch.expiresAt !== undefined ? patch.expiresAt : current.expiresAt,
        patch.disabledAt !== undefined ? patch.disabledAt : current.disabledAt,
        patch.revokedAt !== undefined ? patch.revokedAt : current.revokedAt,
        patch.metadata !== undefined ? (patch.metadata ? JSON.stringify(patch.metadata) : null) : (current.metadata ? JSON.stringify(current.metadata) : null),
        ts,
        id,
      ],
    )
    return this.getVoucherBatch(id)
  }

  async insertVoucher(input: { batchId: string; code: string; maxRedemptions: number; recipientHint?: string | null }): Promise<VoucherRow> {
    const id = createId('vch')
    await this.db.run(
      `INSERT INTO payvora_vouchers (id, batch_id, code, max_redemptions, redemption_count, recipient_hint, created_at) VALUES (?, ?, ?, ?, 0, ?, ?)`,
      [id, input.batchId, input.code, input.maxRedemptions, input.recipientHint ?? null, this.iso()],
    )
    return (await this.getVoucher(id))!
  }

  async getVoucher(id: string): Promise<VoucherRow | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_vouchers WHERE id=?', [id])
    return row ? mapVoucher(row) : null
  }

  async getVoucherByCode(code: string): Promise<VoucherRow | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_vouchers WHERE code=?', [code])
    return row ? mapVoucher(row) : null
  }

  async listVouchers(batchId: string): Promise<VoucherRow[]> {
    const rows = await this.db.all<any>('SELECT * FROM payvora_vouchers WHERE batch_id=? ORDER BY created_at, id', [batchId])
    return rows.map(mapVoucher)
  }

  async updateVoucher(id: string, patch: { disabledAt?: string | null; revokedAt?: string | null }): Promise<void> {
    if (patch.disabledAt !== undefined) await this.db.run('UPDATE payvora_vouchers SET disabled_at=? WHERE id=?', [patch.disabledAt, id])
    if (patch.revokedAt !== undefined) await this.db.run('UPDATE payvora_vouchers SET revoked_at=? WHERE id=?', [patch.revokedAt, id])
  }

  async claimVoucherSlot(voucherId: string): Promise<boolean> {
    const result = await this.db.run(
      `UPDATE payvora_vouchers SET redemption_count = redemption_count + 1 WHERE id=? AND redemption_count < max_redemptions AND disabled_at IS NULL AND revoked_at IS NULL`,
      [voucherId],
    )
    return result.changes === 1
  }

  async voucherBatchUsage(batchId: string): Promise<{ capacity: number; redeemed: number }> {
    const row = await this.db.get<{ capacity: number | string | null; redeemed: number | string | null }>(
      'SELECT COALESCE(SUM(max_redemptions), 0) AS capacity, COALESCE(SUM(redemption_count), 0) AS redeemed FROM payvora_vouchers WHERE batch_id=?',
      [batchId],
    )
    return { capacity: Number(row?.capacity ?? 0), redeemed: Number(row?.redeemed ?? 0) }
  }

  async insertVoucherRedemption(input: { id: string; voucherId: string; batchId: string; accountId: string; lotId: string | null; creditsGranted: number }): Promise<VoucherRedemptionRow> {
    await this.db.run(
      `INSERT INTO payvora_voucher_redemptions (id, voucher_id, batch_id, account_id, lot_id, credits_granted, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [input.id, input.voucherId, input.batchId, input.accountId, input.lotId, input.creditsGranted, this.iso()],
    )
    return (await this.getVoucherRedemption(input.id))!
  }

  async getVoucherRedemption(id: string): Promise<VoucherRedemptionRow | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_voucher_redemptions WHERE id=?', [id])
    return row ? mapVoucherRedemption(row) : null
  }

  async getVoucherRedemptionForAccount(batchId: string, accountId: string): Promise<VoucherRedemptionRow | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_voucher_redemptions WHERE batch_id=? AND account_id=?', [batchId, accountId])
    return row ? mapVoucherRedemption(row) : null
  }

  async listVoucherRedemptions(batchId: string): Promise<VoucherRedemptionRow[]> {
    const rows = await this.db.all<any>('SELECT * FROM payvora_voucher_redemptions WHERE batch_id=? ORDER BY created_at, id', [batchId])
    return rows.map(mapVoucherRedemption)
  }

  async listVoucherRedemptionsForCode(voucherId: string): Promise<VoucherRedemptionRow[]> {
    const rows = await this.db.all<any>('SELECT * FROM payvora_voucher_redemptions WHERE voucher_id=? ORDER BY created_at, id', [voucherId])
    return rows.map(mapVoucherRedemption)
  }

  async listDueVoucherRedemptions(nowIsoValue: string): Promise<VoucherRedemptionRow[]> {
    const rows = await this.db.all<any>(
      `SELECT r.* FROM payvora_voucher_redemptions r
       JOIN payvora_voucher_batches b ON b.id = r.batch_id
       WHERE r.ended_at IS NULL AND r.revoked_at IS NULL AND b.revoked_at IS NULL
         AND b.expires_at IS NOT NULL AND b.expires_at <= ?
       ORDER BY r.created_at, r.id`,
      [nowIsoValue],
    )
    return rows.map(mapVoucherRedemption)
  }

  async updateVoucherRedemption(id: string, patch: { endedAt?: string | null; revokedAt?: string | null; creditsGranted?: number }): Promise<void> {
    if (patch.endedAt !== undefined) await this.db.run('UPDATE payvora_voucher_redemptions SET ended_at=? WHERE id=?', [patch.endedAt, id])
    if (patch.revokedAt !== undefined) await this.db.run('UPDATE payvora_voucher_redemptions SET revoked_at=? WHERE id=?', [patch.revokedAt, id])
    if (patch.creditsGranted !== undefined) await this.db.run('UPDATE payvora_voucher_redemptions SET credits_granted=? WHERE id=?', [patch.creditsGranted, id])
  }

  async insertCreditReservation(input: { accountId: string; amount: number; reason?: string | null; idempotencyKey: string; allocations: CreditReservationAllocation[]; expiresAt?: string | null; metadata?: Record<string, unknown> | null }): Promise<CreditReservationRow> {
    const id = createId('rsv')
    const ts = this.iso()
    await this.db.run(
      `INSERT INTO payvora_credit_reservations (id, account_id, amount, captured_amount, status, reason, idempotency_key, allocations_json, expires_at, metadata_json, created_at, updated_at) VALUES (?, ?, ?, 0, 'held', ?, ?, ?, ?, ?, ?, ?)`,
      [id, input.accountId, input.amount, input.reason ?? null, input.idempotencyKey, JSON.stringify(input.allocations), input.expiresAt ?? null, input.metadata ? JSON.stringify(input.metadata) : null, ts, ts],
    )
    return (await this.getCreditReservation(id))!
  }

  async getCreditReservation(id: string): Promise<CreditReservationRow | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_credit_reservations WHERE id=?', [id])
    return row ? mapReservation(row) : null
  }

  async getCreditReservationByKey(idempotencyKey: string): Promise<CreditReservationRow | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_credit_reservations WHERE idempotency_key=?', [idempotencyKey])
    return row ? mapReservation(row) : null
  }

  async listDueCreditReservations(nowIsoValue: string): Promise<CreditReservationRow[]> {
    const rows = await this.db.all<any>(
      `SELECT * FROM payvora_credit_reservations WHERE status='held' AND expires_at IS NOT NULL AND expires_at <= ? ORDER BY expires_at, id`,
      [nowIsoValue],
    )
    return rows.map(mapReservation)
  }

  async sumHeldReservations(accountId: string): Promise<number> {
    const row = await this.db.get<{ total: number | string | null }>("SELECT COALESCE(SUM(amount), 0) AS total FROM payvora_credit_reservations WHERE account_id=? AND status='held'", [accountId])
    return Number(row?.total ?? 0)
  }

  async updateCreditReservation(id: string, patch: { status?: CreditReservationStatus; capturedAmount?: number; settledAt?: string | null; allocations?: CreditReservationAllocation[] }): Promise<void> {
    const current = await this.getCreditReservation(id)
    if (!current) return
    await this.db.run(
      `UPDATE payvora_credit_reservations SET status=?, captured_amount=?, settled_at=?, allocations_json=?, updated_at=? WHERE id=?`,
      [
        patch.status ?? current.status,
        patch.capturedAmount ?? current.capturedAmount,
        patch.settledAt !== undefined ? patch.settledAt : current.settledAt,
        JSON.stringify(patch.allocations ?? current.allocations),
        this.iso(),
        id,
      ],
    )
  }

  async insertCreditDrip(input: Omit<CreditDripRow, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): Promise<CreditDripRow> {
    const id = input.id ?? createId('drip')
    const now = this.iso()
    await this.db.run(
      `INSERT INTO payvora_credit_drips (
        id, account_id, stripe_subscription_id, plan_id, catalog_entry_id, credits_per_drip, total_drips, drips_issued, period_start, period_end, next_drip_at, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.accountId,
        input.stripeSubscriptionId,
        input.planId,
        input.catalogEntryId,
        input.creditsPerDrip,
        input.totalDrips,
        input.dripsIssued,
        input.periodStart,
        input.periodEnd,
        input.nextDripAt,
        input.status,
        now,
        now,
      ],
    )
    return (await this.getCreditDrip(id))!
  }

  async getCreditDrip(id: string): Promise<CreditDripRow | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_credit_drips WHERE id=?', [id])
    return row ? mapCreditDrip(row) : null
  }

  async getActiveCreditDrip(accountId: string): Promise<CreditDripRow | null> {
    const row = await this.db.get<any>("SELECT * FROM payvora_credit_drips WHERE account_id=? AND status='active' ORDER BY created_at DESC LIMIT 1", [accountId])
    return row ? mapCreditDrip(row) : null
  }

  async listDueCreditDrips(nowIsoValue: string): Promise<CreditDripRow[]> {
    const rows = await this.db.all<any>(
      `SELECT * FROM payvora_credit_drips WHERE status='active' AND drips_issued < total_drips AND next_drip_at <= ? ORDER BY next_drip_at, id`,
      [nowIsoValue],
    )
    return rows.map(mapCreditDrip)
  }

  async updateCreditDrip(id: string, patch: Partial<Pick<CreditDripRow, 'dripsIssued' | 'nextDripAt' | 'status' | 'periodEnd' | 'creditsPerDrip'>>): Promise<CreditDripRow | null> {
    const current = await this.getCreditDrip(id)
    if (!current) return null
    await this.db.run(
      `UPDATE payvora_credit_drips SET drips_issued=?, next_drip_at=?, status=?, period_end=?, credits_per_drip=?, updated_at=? WHERE id=?`,
      [patch.dripsIssued ?? current.dripsIssued, patch.nextDripAt ?? current.nextDripAt, patch.status ?? current.status, patch.periodEnd !== undefined ? patch.periodEnd : current.periodEnd, patch.creditsPerDrip ?? current.creditsPerDrip, this.iso(), id],
    )
    return this.getCreditDrip(id)
  }

  async cancelAccountCreditDrips(accountId: string): Promise<number> {
    const rows = await this.db.all<{ id: string }>("SELECT id FROM payvora_credit_drips WHERE account_id=? AND status='active'", [accountId])
    if (!rows.length) return 0
    await this.db.run("UPDATE payvora_credit_drips SET status='canceled', updated_at=? WHERE account_id=? AND status='active'", [this.iso(), accountId])
    return rows.length
  }

  async upsertAddon(input: { id?: string; slug: string; name: string; description?: string | null; creditsPerPeriod: number; currency: string; amountCents: number; interval: string; intervalCount?: number; visibility?: 'public' | 'private'; isActive?: boolean }): Promise<AddonRow> {
    const intervalCol = this.quoteIdent('interval')
    const existing = await this.getAddonBySlug(input.slug)
    const now = this.iso()
    const visibility = input.visibility ?? existing?.visibility ?? 'public'
    const intervalCount = input.intervalCount ?? existing?.intervalCount ?? 1
    if (!existing) {
      const id = input.id ?? createId('add')
      await this.db.run(
        `INSERT INTO payvora_addons (id, slug, name, description, credits_per_period, currency, amount_cents, ${intervalCol}, interval_count, visibility, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, input.slug, input.name, input.description ?? null, input.creditsPerPeriod, input.currency, input.amountCents, input.interval, intervalCount, visibility, input.isActive === false ? 0 : 1, now, now],
      )
    } else {
      await this.db.run(
        `UPDATE payvora_addons SET name=?, description=?, credits_per_period=?, currency=?, amount_cents=?, ${intervalCol}=?, interval_count=?, visibility=?, is_active=?, updated_at=? WHERE id=?`,
        [input.name, input.description === undefined ? existing.description : input.description, input.creditsPerPeriod, input.currency, input.amountCents, input.interval, intervalCount, visibility, input.isActive === undefined ? (existing.isActive ? 1 : 0) : input.isActive ? 1 : 0, now, existing.id],
      )
    }
    return (await this.getAddonBySlug(input.slug))!
  }

  async getAddon(id: string): Promise<AddonRow | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_addons WHERE id=?', [id])
    return row ? mapAddon(row) : null
  }

  async getAddonBySlug(slug: string): Promise<AddonRow | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_addons WHERE slug=?', [slug])
    return row ? mapAddon(row) : null
  }

  async findAddonByStripePriceId(priceId: string): Promise<AddonRow | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_addons WHERE stripe_price_id=?', [priceId])
    return row ? mapAddon(row) : null
  }

  async listAddons(activeOnly = false): Promise<AddonRow[]> {
    const rows = await this.db.all<any>(activeOnly ? 'SELECT * FROM payvora_addons WHERE is_active=1 ORDER BY name, id' : 'SELECT * FROM payvora_addons ORDER BY name, id')
    return rows.map(mapAddon)
  }

  async markAddonStripe(id: string, patch: { stripeProductId?: string | null; stripePriceId?: string | null; syncedAmountCents?: number | null }): Promise<void> {
    const current = await this.getAddon(id)
    if (!current) return
    await this.db.run('UPDATE payvora_addons SET stripe_product_id=?, stripe_price_id=?, synced_amount_cents=?, updated_at=? WHERE id=?', [patch.stripeProductId === undefined ? current.stripeProductId : patch.stripeProductId, patch.stripePriceId === undefined ? current.stripePriceId : patch.stripePriceId, patch.syncedAmountCents === undefined ? current.syncedAmountCents : patch.syncedAmountCents, this.iso(), id])
  }

  async upsertAccountAddon(input: { accountId: string; addonId: string; stripeSubscriptionItemId?: string | null; quantity: number; status: AccountAddonStatus }): Promise<AccountAddonRow> {
    const existing = await this.getAccountAddon(input.accountId, input.addonId)
    const now = this.iso()
    if (!existing) {
      const id = createId('aad')
      await this.db.run(
        `INSERT INTO payvora_account_addons (id, account_id, addon_id, stripe_subscription_item_id, quantity, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, input.accountId, input.addonId, input.stripeSubscriptionItemId ?? null, input.quantity, input.status, now, now],
      )
    } else {
      await this.db.run(
        `UPDATE payvora_account_addons SET stripe_subscription_item_id=?, quantity=?, status=?, updated_at=? WHERE id=?`,
        [input.stripeSubscriptionItemId === undefined ? existing.stripeSubscriptionItemId : input.stripeSubscriptionItemId, input.quantity, input.status, now, existing.id],
      )
    }
    return (await this.getAccountAddon(input.accountId, input.addonId))!
  }

  async getAccountAddon(accountId: string, addonId: string): Promise<AccountAddonRow | null> {
    const row = await this.db.get<any>('SELECT * FROM payvora_account_addons WHERE account_id=? AND addon_id=?', [accountId, addonId])
    return row ? mapAccountAddon(row) : null
  }

  async listAccountAddons(accountId: string, status?: AccountAddonStatus): Promise<AccountAddonRow[]> {
    const rows = await this.db.all<any>(status ? 'SELECT * FROM payvora_account_addons WHERE account_id=? AND status=? ORDER BY created_at, id' : 'SELECT * FROM payvora_account_addons WHERE account_id=? ORDER BY created_at, id', status ? [accountId, status] : [accountId])
    return rows.map(mapAccountAddon)
  }

  async webhookInboxStatus(eventId: string): Promise<string | null> {
    const row = await this.db.get<{ status: string | null }>('SELECT status FROM payvora_webhook_inbox WHERE event_id=?', [eventId])
    return row?.status ?? null
  }

  async outboxStatus(id: string): Promise<string | null> {
    const row = await this.db.get<{ status: string | null }>('SELECT status FROM payvora_outbox WHERE id=?', [id])
    return row?.status ?? null
  }

  async pruneWebhookInbox(cutoffIso: string, batchSize: number, dryRun: boolean): Promise<number> {
    return this.pruneBatch(
      `SELECT COUNT(*) AS total FROM payvora_webhook_inbox WHERE status='handled' AND handled_at IS NOT NULL AND handled_at <= ?`,
      [cutoffIso],
      `DELETE FROM payvora_webhook_inbox WHERE event_id IN (SELECT event_id FROM (SELECT event_id FROM payvora_webhook_inbox WHERE status='handled' AND handled_at IS NOT NULL AND handled_at <= ? LIMIT ?) AS payvora_prune_batch)`,
      [cutoffIso],
      batchSize,
      dryRun,
    )
  }

  async prunePublishedOutbox(cutoffIso: string, batchSize: number, dryRun: boolean): Promise<number> {
    return this.pruneBatch(
      `SELECT COUNT(*) AS total FROM payvora_outbox WHERE status='published' AND published_at IS NOT NULL AND published_at <= ?`,
      [cutoffIso],
      `DELETE FROM payvora_outbox WHERE id IN (SELECT id FROM (SELECT id FROM payvora_outbox WHERE status='published' AND published_at IS NOT NULL AND published_at <= ? LIMIT ?) AS payvora_prune_batch)`,
      [cutoffIso],
      batchSize,
      dryRun,
    )
  }

  async pruneExpiredChallenges(cutoffIso: string, batchSize: number, dryRun: boolean): Promise<number> {
    return this.pruneBatch(
      `SELECT COUNT(*) AS total FROM payvora_challenges WHERE expires_at <= ?`,
      [cutoffIso],
      `DELETE FROM payvora_challenges WHERE id IN (SELECT id FROM (SELECT id FROM payvora_challenges WHERE expires_at <= ? LIMIT ?) AS payvora_prune_batch)`,
      [cutoffIso],
      batchSize,
      dryRun,
    )
  }

  async pruneSettledReservations(cutoffIso: string, batchSize: number, dryRun: boolean): Promise<number> {
    return this.pruneBatch(
      `SELECT COUNT(*) AS total FROM payvora_credit_reservations WHERE status IN ('captured', 'released', 'expired') AND settled_at IS NOT NULL AND settled_at <= ?`,
      [cutoffIso],
      `DELETE FROM payvora_credit_reservations WHERE id IN (SELECT id FROM (SELECT id FROM payvora_credit_reservations WHERE status IN ('captured', 'released', 'expired') AND settled_at IS NOT NULL AND settled_at <= ? LIMIT ?) AS payvora_prune_batch)`,
      [cutoffIso],
      batchSize,
      dryRun,
    )
  }

  private async pruneBatch(countSql: string, countParams: unknown[], deleteSql: string, filterParams: unknown[], batchSize: number, dryRun: boolean): Promise<number> {
    const row = await this.db.get<{ total: number | string | null }>(countSql, countParams)
    const total = Number(row?.total ?? 0)
    if (dryRun || total === 0) return total
    let deleted = 0
    while (deleted < total) {
      const result = await this.db.run(deleteSql, [...filterParams, batchSize])
      if (!result.changes) break
      deleted += result.changes
    }
    return deleted
  }

  async removeAccountAddons(accountId: string): Promise<void> {
    await this.db.run("UPDATE payvora_account_addons SET status='removed', updated_at=? WHERE account_id=? AND status='active'", [this.iso(), accountId])
  }
}

function mapAddon(row: any): AddonRow {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description ?? null,
    creditsPerPeriod: Number(row.credits_per_period),
    currency: row.currency,
    amountCents: Number(row.amount_cents),
    interval: row.interval,
    intervalCount: Number(row.interval_count ?? 1),
    visibility: row.visibility === 'private' ? 'private' : 'public',
    stripeProductId: row.stripe_product_id ?? null,
    stripePriceId: row.stripe_price_id ?? null,
    syncedAmountCents: row.synced_amount_cents == null ? null : Number(row.synced_amount_cents),
    isActive: bit(row.is_active),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function mapAccountAddon(row: any): AccountAddonRow {
  return {
    id: row.id,
    accountId: row.account_id,
    addonId: row.addon_id,
    stripeSubscriptionItemId: row.stripe_subscription_item_id ?? null,
    quantity: Math.max(1, Number(row.quantity ?? 1)),
    status: row.status === 'removed' ? 'removed' : 'active',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function mapCreditDrip(row: any): CreditDripRow {
  return {
    id: row.id,
    accountId: row.account_id,
    stripeSubscriptionId: row.stripe_subscription_id ?? null,
    planId: row.plan_id,
    catalogEntryId: row.catalog_entry_id ?? null,
    creditsPerDrip: Number(row.credits_per_drip),
    totalDrips: Number(row.total_drips),
    dripsIssued: Number(row.drips_issued),
    periodStart: row.period_start,
    periodEnd: row.period_end ?? null,
    nextDripAt: row.next_drip_at,
    status: row.status === 'completed' || row.status === 'canceled' ? row.status : 'active',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function mapPurchase(row: any) {
  return {
    id: row.id,
    kind: row.kind,
    orderId: row.order_id,
    accountId: row.account_id,
    targetId: row.target_id,
    billingInterval: row.billing_interval,
    amountMinor: Number(row.amount_minor),
    currency: row.currency,
    state: row.state,
    channel: row.channel,
    paymentIntentId: row.stripe_payment_intent_id,
    checkoutSessionId: row.checkout_session_id,
    checkoutUrl: row.checkout_url,
    idempotencyKey: row.idempotency_key,
    promotionCode: row.promotion_code,
    metadata: row.metadata_json ? JSON.parse(row.metadata_json) : null,
    refundedMinor: Number(row.refunded_minor ?? 0),
    disputeStatus: row.dispute_status ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function parsePlanIds(value: string | null | undefined): string[] {
  if (!value) return []
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : []
  } catch {
    return []
  }
}

function mapDiscount(row: any) {
  return {
    id: row.id,
    code: row.code,
    kind: row.kind,
    usageMode: row.usage_mode,
    percentOff: row.percent_off == null ? null : Number(row.percent_off),
    amountOffCents: row.amount_off_cents == null ? null : Number(row.amount_off_cents),
    currency: row.currency,
    stripeCouponId: row.stripe_coupon_id,
    stripePromotionCodeId: row.stripe_promotion_code_id,
    isActive: bit(row.is_active),
    expiresAt: row.expires_at,
    maxRedemptions: row.max_redemptions == null ? null : Number(row.max_redemptions),
    appliesToSubscription: bit(row.applies_to_subscription),
    appliesToCreditPackage: bit(row.applies_to_credit_package),
    restrictedPlanId: row.restricted_plan_id,
    duration: row.duration ?? 'once',
    durationInMonths: row.duration_in_months == null ? null : Number(row.duration_in_months),
    restrictedPlanIds: parsePlanIds(row.restricted_plan_ids_json),
    policy: row.policy ?? 'always',
    appliesToOneTime: bit(row.applies_to_one_time),
  }
}

function mapService(row: any) {
  return {
    id: row.id,
    version: row.version,
    description: row.description,
    inputSchema: JSON.parse(row.input_schema_json),
    pricing: JSON.parse(row.pricing_json),
    fulfillmentMode: row.fulfillment_mode,
    active: bit(row.active),
  }
}

function mapOrder(row: any) {
  return {
    id: row.id,
    quoteId: row.quote_id,
    accessTokenHash: row.access_token_hash,
    idempotencyKey: row.idempotency_key,
    paymentStatus: row.payment_status,
    fulfillmentStatus: row.fulfillment_status,
    orderStatus: row.order_status,
    totalMinor: Number(row.total_minor),
    currency: row.currency,
    result: row.result_json ? JSON.parse(row.result_json) : null,
    refundedMinor: Number(row.refunded_minor ?? 0),
    disputeStatus: row.dispute_status ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function mapAttempt(row: any) {
  return {
    id: row.id,
    orderId: row.order_id,
    channel: row.channel,
    state: row.state,
    amount: Number(row.amount_minor),
    currency: row.currency,
    paymentIntentId: row.stripe_payment_intent_id,
    checkoutSessionId: row.checkout_session_id,
    checkoutUrl: row.checkout_url,
    idempotencyKey: row.idempotency_key,
    updatedAt: row.updated_at,
    createdAt: row.created_at,
  }
}
