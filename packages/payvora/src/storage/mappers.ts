import type { AccountAddonSql, AccountSql, AddonSql, AttemptSql, AuditSql, CatalogEntrySql, CatalogSql, DiscountSql, DripSql, LotSql, OneTimeSql, OrderSql, OutboxSql, PackageSql, PaymentSql, PlanSql, PriceSql, PurchaseSql, RedemptionSql, ReservationSql, ServiceSql, TrialSql, VoucherBatchSql, VoucherRedemptionSql, VoucherSql } from './sql-rows.js'
import type { AccountAddonRow, AccountRow, AddonRow, AttemptRow, AuditRow, CatalogEntryRow, CatalogRow, CreditDripRow, CreditLotRow, CreditReservationRow, DiscountRedemptionRow, DiscountRow, OneTimeRow, OrderRow, OutboxRow, PackageRow, Page, PaymentRow, PlanRow, PriceRow, PurchaseRow, ServiceRow, TrialRow, VoucherBatchRow, VoucherRedemptionRow, VoucherRow } from './rows.js'

function readTaxStatus(value: unknown): 'taxed' | 'untaxed' | 'not_applicable' | 'unknown' {
  if (value === 'taxed' || value === 'untaxed' || value === 'not_applicable' || value === 'unknown') {
    return value
  }
  return 'unknown'
}

export function readAggregate(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null
  const record = data as Record<string, unknown>
  if (typeof record.orderId === 'string') return record.orderId
  if (typeof record.purchaseId === 'string') return record.purchaseId
  return null
}

export function mapOutboxSummary(row: OutboxSql): OutboxRow {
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

export function page<TRow extends { created_at: string }, T>(rows: TRow[], limit: number, map: (row: TRow) => T, idOf: (row: TRow) => string): Page<T> {
  const slice = rows.slice(0, limit)
  const last = slice.at(-1)
  const next = rows.length > limit && last ? encodeCursor(last.created_at, idOf(last)) : null
  return { items: slice.map(map), nextCursor: next }
}

export function mapPayment(row: PaymentSql): PaymentRow {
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
    subtotalMinor: row.subtotal_minor == null ? null : Number(row.subtotal_minor),
    discountMinor: row.discount_minor == null ? null : Number(row.discount_minor),
    taxMinor: row.tax_minor == null ? null : Number(row.tax_minor),
    totalMinor: row.total_minor == null ? null : Number(row.total_minor),
    taxBehavior: row.tax_behavior ?? null,
    taxStatus: readTaxStatus(row.tax_status),
    taxEstimated: row.tax_estimated === 1 || row.tax_estimated === true,
    reportingTotalCents: row.reporting_total_cents == null ? null : Number(row.reporting_total_cents),
    reportingTaxCents: row.reporting_tax_cents == null ? null : Number(row.reporting_tax_cents),
    createdAt: row.created_at,
  }
}

export function mapRedemption(row: RedemptionSql): DiscountRedemptionRow {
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

export function mapAudit(row: AuditSql): AuditRow {
  return { id: row.id, accountId: row.account_id, actorType: row.actor_type, action: row.action, payload: JSON.parse(row.payload_json), createdAt: row.created_at }
}

export function bit(value: unknown): boolean {
  return value === 1 || value === true || value === '1'
}

export function mapPlan(row: PlanSql): PlanRow {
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
    taxCode: row.tax_code ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export function mapPrice(row: PriceSql): PriceRow {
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
    taxBehavior: row.tax_behavior ?? null,
    active: bit(row.active),
  }
}

export function mapPackage(row: PackageSql): PackageRow {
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
    taxCode: row.tax_code ?? null,
    taxBehavior: row.tax_behavior ?? null,
  }
}

export function mapOneTime(row: OneTimeSql): OneTimeRow {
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
    taxCode: row.tax_code ?? null,
    taxBehavior: row.tax_behavior ?? null,
  }
}

export function mapAccount(row: AccountSql): AccountRow {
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

export function mapCatalog(row: CatalogSql): CatalogRow {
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

export function mapCatalogEntry(row: CatalogEntrySql): CatalogEntryRow {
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
    taxCode: row.tax_code ?? null,
    configHash: row.config_hash ?? null,
    createdAt: row.created_at,
  }
}

export function parseJson<T>(value: unknown): T | null {
  if (!value || typeof value !== 'string') return null
  try {
    return JSON.parse(value) as T
  } catch {
    return null
  }
}

export function parseRollover(value: unknown): PlanRow['rolloverPolicy'] {
  if (!value || typeof value !== 'string') return null
  try {
    const parsed = JSON.parse(value) as PlanRow['rolloverPolicy']
    if (!parsed || typeof parsed.enabled !== 'boolean') return null
    return parsed
  } catch {
    return null
  }
}

export function mapLot(row: LotSql): CreditLotRow {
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

export function mapReservation(row: ReservationSql): CreditReservationRow {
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

export function mapVoucherBatch(row: VoucherBatchSql): VoucherBatchRow {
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

export function mapVoucher(row: VoucherSql): VoucherRow {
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

export function mapVoucherRedemption(row: VoucherRedemptionSql): VoucherRedemptionRow {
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

export function mapTrial(row: TrialSql): TrialRow {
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

export function parseMetadata(value: unknown): Record<string, string> | null {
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

export function clampLimit(limit?: number): number {
  if (!Number.isInteger(limit) || !limit || limit < 1) return 50
  return Math.min(limit, 100)
}

export function decodeCursor(cursor?: string): { createdAt: string; id: string } | null {
  if (!cursor) return null
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { createdAt?: string; id?: string }
    if (parsed.createdAt && parsed.id) return { createdAt: parsed.createdAt, id: parsed.id }
  } catch {
    return null
  }
  return null
}

export function encodeCursor(createdAt: string, id: string): string {
  return Buffer.from(JSON.stringify({ createdAt, id })).toString('base64url')
}

export function likeTerm(q?: string): string | null {
  const term = q?.trim()
  return term ? `%${term}%` : null
}

export function mapAddon(row: AddonSql): AddonRow {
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
    taxCode: row.tax_code ?? null,
    taxBehavior: row.tax_behavior ?? null,
    isActive: bit(row.is_active),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export function mapAccountAddon(row: AccountAddonSql): AccountAddonRow {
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

export function mapCreditDrip(row: DripSql): CreditDripRow {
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

export function mapPurchase(row: PurchaseSql): PurchaseRow {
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
    subtotalMinor: row.subtotal_minor == null ? null : Number(row.subtotal_minor),
    discountMinor: row.discount_minor == null ? null : Number(row.discount_minor),
    taxMinor: row.tax_minor == null ? null : Number(row.tax_minor),
    totalMinor: row.total_minor == null ? null : Number(row.total_minor),
    taxBehavior: row.tax_behavior ?? null,
    taxStatus: readTaxStatus(row.tax_status),
    reportingTotalMinor: row.reporting_total_minor == null ? null : Number(row.reporting_total_minor),
    reportingTaxMinor: row.reporting_tax_minor == null ? null : Number(row.reporting_tax_minor),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export function parsePlanIds(value: string | null | undefined): string[] {
  if (!value) return []
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : []
  } catch {
    return []
  }
}

export function mapDiscount(row: DiscountSql): DiscountRow {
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

export function mapService(row: ServiceSql): ServiceRow {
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

export function mapOrder(row: OrderSql): OrderRow {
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
    subtotalMinor: row.subtotal_minor == null ? null : Number(row.subtotal_minor),
    discountMinor: row.discount_minor == null ? null : Number(row.discount_minor),
    taxMinor: row.tax_minor == null ? null : Number(row.tax_minor),
    taxBehavior: row.tax_behavior ?? null,
    taxStatus: readTaxStatus(row.tax_status),
    reportingTotalMinor: row.reporting_total_minor == null ? null : Number(row.reporting_total_minor),
    reportingTaxMinor: row.reporting_tax_minor == null ? null : Number(row.reporting_tax_minor),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export function mapAttempt(row: AttemptSql): AttemptRow {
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
