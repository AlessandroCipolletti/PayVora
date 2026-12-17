import { nowIso } from '../ids.js'
import { createStoreContext, type StoreContext } from './context.js'
import { readMigrationStatus, runMigrations, type FeatureMigrationReport } from './migrations.js'
import type { FeatureId } from '../features/registry.js'
import { audit, listAudit, beginWebhook, finishWebhook, ignoreWebhook, failWebhook, getIdempotency, putIdempotency, webhookInboxStatus, pruneWebhookInbox, prunePublishedOutbox, pruneExpiredChallenges, pruneSettledReservations } from './repositories/ops.js'
import { insertVoucherBatch, getVoucherBatch, updateVoucherBatch, insertVoucher, getVoucher, getVoucherByCode, listVouchers, updateVoucher, claimVoucherSlot, voucherBatchUsage, insertVoucherRedemption, getVoucherRedemption, getVoucherRedemptionForAccount, listVoucherRedemptions, listVoucherRedemptionsForCode, listDueVoucherRedemptions, updateVoucherRedemption } from './repositories/vouchers.js'
import { insertTrial, updateTrial, getTrial, getTrialBySetupIntent, findOpenTrial, listTrialsForAccount, listTrialsNeedingReminder, listTrialsDueForCharge, insertTrialSignal, countTrialSignals } from './repositories/trials.js'
import { insertOutbox, insertDomainEvent, listPendingOutbox, outboxCounts, claimOutbox, claimOutboxById, markOutboxPublished, failOutbox, resetOutbox, listDeadLetters, publishOutbox, insertJob, claimJob, updateJob, outboxStatus } from './repositories/outbox.js'
import { upsertService, listServices, getService, insertQuote, getQuote, consumeQuote, insertOrder, getOrder, updateOrder, insertAttempt, listAttempts, updateAttempt, insertChallenge, getChallenge, latestChallenge, findOpenChallenge, updateChallenge, countStaleAttempts, findAttemptByPaymentIntent, listAttemptsWithIntent, expireStaleAttempts, insertPurchase, getPurchase, findOpenPurchase, findPurchaseByOrder, findPurchaseByIdempotency, findPurchaseByPaymentIntent, updatePurchase, listPurchasesWithIntent } from './repositories/orders.js'
import { upsertDiscount, getDiscountByCode, getDiscount, listDiscounts, markDiscountStripe, clearDiscountStripe, deactivateDiscount, redemptionCount, insertRedemption, redemptionBySession, listRedemptions } from './repositories/discounts.js'
import { insertPayment, getPayment, findPaymentByProvider, listPaymentsForOrder, setPaymentRefunded, setPaymentDispute, listPayments, countUntaxedPayments } from './repositories/payments.js'
import { listCreditLots, insertCreditLot, updateCreditLot, unfreezeCreditLots, refreshCreditBalance, sumDebitsSince, insertCreditMilestone, listDueCreditLots, listLedger, getLedger, insertLedger, addMeteredOverage, insertCreditReservation, getCreditReservation, getCreditReservationByKey, listDueCreditReservations, sumHeldReservations, updateCreditReservation, insertCreditDrip, getCreditDrip, getActiveCreditDrip, listDueCreditDrips, updateCreditDrip, cancelAccountCreditDrips } from './repositories/credits.js'
import { findAccountByScheduleId, insertUpgradeAttempt, resolveUpgradeAttempts, listUpgradeAttempts, ensureAccount, getAccount, updateAccount, listAccounts, listBillingAccounts, listAccountsDueDowngrade, lockAccount, listExpiredManualPlans, insertCustomContract, updateCustomContract, getCustomContract, findCustomProductId, upsertAccountAddon, getAccountAddon, listAccountAddons, removeAccountAddons } from './repositories/accounts.js'
import { nextCatalogVersion, insertCatalog, getCatalog, updateCatalog, archiveOtherDefaults, publishedDefault, activeOverlay, insertCatalogEntry, updateCatalogEntry, getCatalogEntry, listCatalogEntries, deleteCatalog } from './repositories/catalogs.js'
import { upsertPlan, upsertPriceRow, getPlanBySlug, getPlan, listPlans, markPlanStripe, findPlanPriceByStripePriceId, listPrices, markPriceSynced, upsertPackage, getPackage, getPackageBySlug, listPackages, markPackageStripe, upsertOneTime, getOneTime, getOneTimeBySlug, listOneTime, markOneTimeStripe, upsertPackagePrice, listPackagePrices, markPackagePriceSynced, upsertOneTimeAmount, listOneTimeAmounts, markOneTimeAmountSynced, upsertPlanTopUp, listPlanTopUps, markPlanTopUpSynced, markPlanMeter, upsertPlanOveragePrice, listPlanOveragePrices, markPlanOverageSynced, setPlanActive, setPackageActive, setOneTimeActive, upsertAddon, getAddon, getAddonBySlug, findAddonByStripePriceId, listAddons, markAddonStripe, listSyncedPriceRefs } from './repositories/catalog.js'
import type { SqlDriver } from './driver.js'
import type { PlanRow, OveragePriceRow, PriceRow, PackageRow, OneTimeRow, AccountRow, CreditBucket, CreditLotRow, CreditDripStatus, CreditDripRow, AccountAddonStatus, AddonRow, AccountAddonRow, CreditReservationAllocation, CreditReservationStatus, CreditReservationRow, VoucherKind, VoucherGrantMode, VoucherBatchRow, VoucherRow, VoucherRedemptionRow, TrialStatus, TrialRow, CatalogStatus, CatalogPrice, CatalogOverage, CatalogTopUp, CatalogRow, CatalogEntryRow, ListQuery, CurrencyPriceRow, Page, LedgerRow, PaymentRow, AuditRow, DiscountRow, DiscountWrite, DiscountRedemptionRow, RedemptionWrite, IdempotencyRecord, ServiceRow, QuoteRow, QuoteWrite, OrderRow, OrderWrite, AttemptRow, AttemptWrite, ChallengeRow, ChallengeWrite, OutboxRow, ClaimedOutboxRow, JobRow, StaleAttemptRow, PurchaseRow, UpgradeAttemptRow } from './rows.js'
export type { PlanRow, OveragePriceRow, PriceRow, PackageRow, OneTimeRow, AccountRow, CreditBucket, CreditLotRow, CreditDripStatus, CreditDripRow, AccountAddonStatus, AddonRow, AccountAddonRow, CreditReservationAllocation, CreditReservationStatus, CreditReservationRow, VoucherKind, VoucherGrantMode, VoucherBatchRow, VoucherRow, VoucherRedemptionRow, TrialStatus, TrialRow, CatalogStatus, CatalogPrice, CatalogOverage, CatalogTopUp, CatalogRow, CatalogEntryRow, ListQuery, CurrencyPriceRow, Page, LedgerRow, PaymentRow, AuditRow, DiscountRow, DiscountWrite, DiscountRedemptionRow, RedemptionWrite, IdempotencyRecord, ServiceRow, QuoteRow, QuoteWrite, OrderRow, OrderWrite, AttemptRow, AttemptWrite, ChallengeRow, ChallengeWrite, OutboxRow, ClaimedOutboxRow, JobRow, StaleAttemptRow, PurchaseRow, UpgradeAttemptRow }
export { readAggregate, mapOutboxSummary, page, mapPayment, mapRedemption, mapAudit, bit, mapPlan, mapPrice, mapPackage, mapOneTime, mapAccount, mapCatalog, mapCatalogEntry, parseJson, parseRollover, mapLot, mapReservation, mapVoucherBatch, mapVoucher, mapVoucherRedemption, mapTrial, parseMetadata, clampLimit, decodeCursor, encodeCursor, likeTerm, mapAddon, mapAccountAddon, mapCreditDrip, mapPurchase, parsePlanIds, mapDiscount, mapService, mapOrder, mapAttempt } from './mappers.js'
export class PayvoraStore {
  migrated = false
  featuresChecked = false
  allowIncompleteActivation = false
  reportAmount: ((currency: string, amountCents: number, at: string) => { currency: string; amountCents: number } | null) | null = null
  readonly db: SqlDriver
  private readonly clock: () => Date
  private readonly ctx: StoreContext

  constructor(db: SqlDriver, clock: () => Date = () => new Date()) {
    this.db = db
    this.clock = clock
    this.ctx = createStoreContext({ store: this, clock, iso: () => this.iso() })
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
  private migrationHost() {
    const readMigrated = () => this.migrated
    const writeMigrated = (value: boolean) => {
      this.migrated = value
    }
    return {
      db: this.db,
      get migrated() { return readMigrated() },
      set migrated(value: boolean) { writeMigrated(value) },
      iso: () => this.iso(),
      schemaVersion: () => this.schemaVersion(),
    }
  }
  async migrate(): Promise<void> {
    await runMigrations(this.migrationHost())
  }
  async migrateSelection(features: readonly FeatureId[]): Promise<void> {
    await runMigrations(this.migrationHost(), features)
  }
  migrationReport(features: readonly FeatureId[] | 'all' = 'all'): Promise<FeatureMigrationReport> {
    return readMigrationStatus(this.db, features)
  }
  // Compatibility surface. Callers keep using these methods; each one delegates to a repository.
  async upsertPlan(input: Omit<PlanRow, 'id' | 'stripeProductId' | 'stripeTopUpPriceId' | 'topUpSyncedAmountCents' | 'rolloverPolicy' | 'overageMode' | 'stripeMeterId' | 'stripeMeterEventName' | 'billingThresholdMinor' | 'visibility' | 'annualCreditReleaseMode' | 'creditsScaleWithSeats' | 'taxCode' | 'createdAt' | 'updatedAt'> & { id?: string; rolloverPolicy?: PlanRow['rolloverPolicy']; overageMode?: PlanRow['overageMode']; billingThresholdMinor?: number | null; visibility?: PlanRow['visibility']; annualCreditReleaseMode?: PlanRow['annualCreditReleaseMode']; creditsScaleWithSeats?: boolean; taxCode?: string | null }): Promise<PlanRow> {
    return upsertPlan(this.ctx, input)
  }
  async upsertPriceRow(planId: string, currency: string, interval: string, promotional: number, list: number, intervalCount = 1, taxBehavior?: string | null): Promise<void> {
    return upsertPriceRow(this.ctx, planId, currency, interval, promotional, list, intervalCount, taxBehavior)
  }
  async getPlanBySlug(slug: string): Promise<PlanRow | null> {
    return getPlanBySlug(this.ctx, slug)
  }
  async getPlan(id: string): Promise<PlanRow | null> {
    return getPlan(this.ctx, id)
  }
  async listPlans(): Promise<PlanRow[]> {
    return listPlans(this.ctx)
  }
  async markPlanStripe(planId: string, patch: { stripeProductId?: string; stripeTopUpPriceId?: string | null; topUpSyncedAmountCents?: number | null }): Promise<void> {
    return markPlanStripe(this.ctx, planId, patch)
  }
  async findPlanPriceByStripePriceId(stripePriceId: string): Promise<PriceRow | null> {
    return findPlanPriceByStripePriceId(this.ctx, stripePriceId)
  }
  async findAccountByScheduleId(scheduleId: string): Promise<AccountRow | null> {
    return findAccountByScheduleId(this.ctx, scheduleId)
  }
  async insertUpgradeAttempt(input: { accountId: string; fromPlanId: string | null; toPlanId: string; toInterval: string; stripeInvoiceId: string | null; failureCode: string }): Promise<string> {
    return insertUpgradeAttempt(this.ctx, input)
  }
  async resolveUpgradeAttempts(accountId: string): Promise<void> {
    return resolveUpgradeAttempts(this.ctx, accountId)
  }
  async listUpgradeAttempts(accountId: string): Promise<UpgradeAttemptRow[]> {
    return listUpgradeAttempts(this.ctx, accountId)
  }
  async listCreditLots(accountId: string): Promise<CreditLotRow[]> {
    return listCreditLots(this.ctx, accountId)
  }
  async insertCreditLot(input: { accountId: string; bucket: CreditBucket; amount: number; expiresAt?: string | null; frozen?: boolean; sourceType?: string | null; sourceId?: string | null }): Promise<CreditLotRow> {
    return insertCreditLot(this.ctx, input)
  }
  async updateCreditLot(id: string, patch: { remainingAmount?: number; frozen?: boolean; expiresAt?: string | null; initialAmount?: number }): Promise<void> {
    return updateCreditLot(this.ctx, id, patch)
  }
  async unfreezeCreditLots(accountId: string): Promise<void> {
    return unfreezeCreditLots(this.ctx, accountId)
  }
  async refreshCreditBalance(accountId: string, nowIsoValue: string): Promise<number> {
    return refreshCreditBalance(this.ctx, accountId, nowIsoValue)
  }
  async sumDebitsSince(accountId: string, fromIso: string): Promise<number> {
    return sumDebitsSince(this.ctx, accountId, fromIso)
  }
  async insertCreditMilestone(accountId: string, periodEnd: string, thresholdPercent: number, crossedAt: string): Promise<boolean> {
    return insertCreditMilestone(this.ctx, accountId, periodEnd, thresholdPercent, crossedAt)
  }
  async listDueCreditLots(nowIsoValue: string): Promise<CreditLotRow[]> {
    return listDueCreditLots(this.ctx, nowIsoValue)
  }
  async listLedger(query: { accountId: string; kind?: string; bucket?: string; from?: string; to?: string; sourceType?: string; cursor?: string; limit?: number }): Promise<Page<LedgerRow>> {
    return listLedger(this.ctx, query)
  }
  async listPrices(planId: string): Promise<PriceRow[]> {
    return listPrices(this.ctx, planId)
  }
  async markPriceSynced(priceId: string, stripePriceId: string, syncedAmountCents: number): Promise<void> {
    return markPriceSynced(this.ctx, priceId, stripePriceId, syncedAmountCents)
  }
  async upsertPackage(input: Omit<PackageRow, 'id' | 'stripeProductId' | 'stripePriceId' | 'syncedAmountCents' | 'taxCode' | 'taxBehavior'> & { taxCode?: string | null; taxBehavior?: string | null }): Promise<PackageRow> {
    return upsertPackage(this.ctx, input)
  }
  async getPackage(id: string): Promise<PackageRow | null> {
    return getPackage(this.ctx, id)
  }
  async getPackageBySlug(slug: string): Promise<PackageRow | null> {
    return getPackageBySlug(this.ctx, slug)
  }
  async listPackages(activeOnly = false): Promise<PackageRow[]> {
    return listPackages(this.ctx, activeOnly)
  }
  async markPackageStripe(id: string, stripeProductId: string, stripePriceId: string, syncedAmountCents: number): Promise<void> {
    return markPackageStripe(this.ctx, id, stripeProductId, stripePriceId, syncedAmountCents)
  }
  async upsertOneTime(input: Omit<OneTimeRow, 'id' | 'stripeProductId' | 'stripePriceId' | 'syncedAmountCents' | 'taxCode' | 'taxBehavior'> & { taxCode?: string | null; taxBehavior?: string | null }): Promise<OneTimeRow> {
    return upsertOneTime(this.ctx, input)
  }
  async getOneTime(id: string): Promise<OneTimeRow | null> {
    return getOneTime(this.ctx, id)
  }
  async getOneTimeBySlug(slug: string): Promise<OneTimeRow | null> {
    return getOneTimeBySlug(this.ctx, slug)
  }
  async listOneTime(activeOnly = false): Promise<OneTimeRow[]> {
    return listOneTime(this.ctx, activeOnly)
  }
  async markOneTimeStripe(id: string, stripeProductId: string, stripePriceId: string, syncedAmountCents: number): Promise<void> {
    return markOneTimeStripe(this.ctx, id, stripeProductId, stripePriceId, syncedAmountCents)
  }
  async ensureAccount(accountId: string, userId?: string): Promise<AccountRow> {
    return ensureAccount(this.ctx, accountId, userId)
  }
  async getAccount(accountId: string): Promise<AccountRow | null> {
    return getAccount(this.ctx, accountId)
  }
  async updateAccount(accountId: string, patch: Partial<AccountRow>): Promise<void> {
    return updateAccount(this.ctx, accountId, patch)
  }
  async listAccounts(query: ListQuery = {}): Promise<Page<AccountRow>> {
    return listAccounts(this.ctx, query)
  }
  async listBillingAccounts(): Promise<AccountRow[]> {
    return listBillingAccounts(this.ctx)
  }
  async listAccountsDueDowngrade(nowIsoValue: string): Promise<AccountRow[]> {
    return listAccountsDueDowngrade(this.ctx, nowIsoValue)
  }
  async getLedger(idempotencyKey: string): Promise<LedgerRow | null> {
    return getLedger(this.ctx, idempotencyKey)
  }
  async insertLedger(input: { accountId: string; kind: string; amount: number; balanceAfter: number; idempotencyKey: string; reason?: string; metadata?: Record<string, unknown> }): Promise<LedgerRow> {
    return insertLedger(this.ctx, input)
  }
  async lockAccount(accountId: string): Promise<void> {
    return lockAccount(this.ctx, accountId)
  }
  async insertPayment(input: { accountId?: string | null; orderId?: string | null; type: string; amountCents: number; currency: string; providerObjectId?: string | null; metadata?: Record<string, unknown>; planId?: string | null; packageId?: string | null; oneTimePriceId?: string | null; channel?: string | null; subtotalMinor?: number | null; discountMinor?: number | null; taxMinor?: number | null; totalMinor?: number | null; taxBehavior?: string | null; taxStatus?: string | null; taxEstimated?: boolean }): Promise<void> {
    return insertPayment(this.ctx, input)
  }
  async getPayment(id: string): Promise<PaymentRow | null> {
    return getPayment(this.ctx, id)
  }
  async findPaymentByProvider(providerObjectId: string): Promise<PaymentRow | null> {
    return findPaymentByProvider(this.ctx, providerObjectId)
  }
  async listPaymentsForOrder(orderId: string): Promise<PaymentRow[]> {
    return listPaymentsForOrder(this.ctx, orderId)
  }
  async setPaymentRefunded(id: string, refundedAmountCents: number): Promise<void> {
    return setPaymentRefunded(this.ctx, id, refundedAmountCents)
  }
  async setPaymentDispute(id: string, input: { status: string; disputedAmountCents: number }): Promise<void> {
    return setPaymentDispute(this.ctx, id, input)
  }
  async listPayments(query: ListQuery = {}): Promise<Page<PaymentRow>> {
    return listPayments(this.ctx, query)
  }
  async countUntaxedPayments(sinceIso: string): Promise<number> {
    return countUntaxedPayments(this.ctx, sinceIso)
  }
  async audit(input: { accountId?: string | null; actorType?: string; action: string; payload?: Record<string, unknown> }): Promise<void> {
    return audit(this.ctx, input)
  }
  async listAudit(query: ListQuery = {}): Promise<Page<AuditRow>> {
    return listAudit(this.ctx, query)
  }
  async beginWebhook(eventId: string, eventType: string, payload: unknown): Promise<boolean> {
    return beginWebhook(this.ctx, eventId, eventType, payload)
  }
  async finishWebhook(eventId: string): Promise<void> {
    return finishWebhook(this.ctx, eventId)
  }
  async ignoreWebhook(eventId: string, reason: string): Promise<void> {
    return ignoreWebhook(this.ctx, eventId, reason)
  }
  async failWebhook(eventId: string, message: string): Promise<void> {
    return failWebhook(this.ctx, eventId, message)
  }
  async upsertDiscount(input: DiscountWrite): Promise<DiscountRow | null> {
    return upsertDiscount(this.ctx, input)
  }
  async getDiscountByCode(code: string): Promise<DiscountRow | null> {
    return getDiscountByCode(this.ctx, code)
  }
  async getDiscount(id: string): Promise<DiscountRow | null> {
    return getDiscount(this.ctx, id)
  }
  async listDiscounts(): Promise<DiscountRow[]> {
    return listDiscounts(this.ctx)
  }
  async markDiscountStripe(id: string, couponId: string, promotionCodeId: string): Promise<void> {
    return markDiscountStripe(this.ctx, id, couponId, promotionCodeId)
  }
  async clearDiscountStripe(id: string): Promise<void> {
    return clearDiscountStripe(this.ctx, id)
  }
  async deactivateDiscount(id: string): Promise<void> {
    return deactivateDiscount(this.ctx, id)
  }
  async redemptionCount(discountId: string, userId?: string): Promise<number> {
    return redemptionCount(this.ctx, discountId, userId)
  }
  async insertRedemption(input: RedemptionWrite): Promise<void> {
    return insertRedemption(this.ctx, input)
  }
  async redemptionBySession(sessionId: string): Promise<boolean> {
    return redemptionBySession(this.ctx, sessionId)
  }
  async listRedemptions(discountId: string, query: ListQuery = {}): Promise<Page<DiscountRedemptionRow>> {
    return listRedemptions(this.ctx, discountId, query)
  }
  async getIdempotency(scope: string, key: string): Promise<IdempotencyRecord | null> {
    return getIdempotency(this.ctx, scope, key)
  }
  async putIdempotency(scope: string, key: string, digest: string, status: number, response: unknown): Promise<void> {
    return putIdempotency(this.ctx, scope, key, digest, status, response)
  }
  async upsertService(input: { id: string; version: string; description: string; inputSchema: unknown; pricing: unknown; fulfillmentMode: string }): Promise<void> {
    return upsertService(this.ctx, input)
  }
  async listServices(): Promise<ServiceRow[]> {
    return listServices(this.ctx)
  }
  async getService(id: string): Promise<ServiceRow | null> {
    return getService(this.ctx, id)
  }
  async insertQuote(input: QuoteWrite): Promise<void> {
    return insertQuote(this.ctx, input)
  }
  async getQuote(id: string): Promise<QuoteRow | null> {
    return getQuote(this.ctx, id)
  }
  async consumeQuote(quoteId: string, orderId: string): Promise<boolean> {
    return consumeQuote(this.ctx, quoteId, orderId)
  }
  async insertOrder(input: OrderWrite): Promise<void> {
    return insertOrder(this.ctx, input)
  }
  async getOrder(id: string): Promise<OrderRow | null> {
    return getOrder(this.ctx, id)
  }
  async updateOrder(id: string, patch: Record<string, unknown>): Promise<void> {
    return updateOrder(this.ctx, id, patch)
  }
  async insertAttempt(input: AttemptWrite): Promise<void> {
    return insertAttempt(this.ctx, input)
  }
  async listAttempts(orderId: string): Promise<AttemptRow[]> {
    return listAttempts(this.ctx, orderId)
  }
  async updateAttempt(id: string, patch: { state?: string; paymentIntentId?: string; checkoutSessionId?: string; checkoutUrl?: string }): Promise<void> {
    return updateAttempt(this.ctx, id, patch)
  }
  async insertChallenge(input: ChallengeWrite): Promise<void> {
    return insertChallenge(this.ctx, input)
  }
  async getChallenge(id: string): Promise<ChallengeRow | null> {
    return getChallenge(this.ctx, id)
  }
  async latestChallenge(orderId: string): Promise<ChallengeRow | null> {
    return latestChallenge(this.ctx, orderId)
  }
  async findOpenChallenge(orderId: string): Promise<ChallengeRow | null> {
    return findOpenChallenge(this.ctx, orderId)
  }
  async updateChallenge(id: string, patch: { state?: string; receipt?: unknown }): Promise<void> {
    return updateChallenge(this.ctx, id, patch)
  }
  async insertOutbox(aggregateId: string, kind: string, payload: unknown): Promise<string> {
    return insertOutbox(this.ctx, aggregateId, kind, payload)
  }
  async insertDomainEvent(event: { id: string; type: string; occurredAt: string; accountId: string | null; correlationId: string; data: unknown }): Promise<void> {
    return insertDomainEvent(this.ctx, event)
  }
  async listPendingOutbox(): Promise<OutboxRow[]> {
    return listPendingOutbox(this.ctx)
  }
  async outboxCounts(): Promise<{ pending: number; dead: number }> {
    return outboxCounts(this.ctx)
  }
  async claimOutbox(limit: number, leaseMs: number, now: Date): Promise<ClaimedOutboxRow[]> {
    return claimOutbox(this.ctx, limit, leaseMs, now)
  }
  async claimOutboxById(id: string, leaseMs: number, now: Date): Promise<ClaimedOutboxRow | null> {
    return claimOutboxById(this.ctx, id, leaseMs, now)
  }
  async markOutboxPublished(id: string, leaseOwner?: string): Promise<boolean> {
    return markOutboxPublished(this.ctx, id, leaseOwner)
  }
  async failOutbox(id: string, error: string, now: Date, leaseOwner?: string): Promise<'retry' | 'dead' | 'skipped'> {
    return failOutbox(this.ctx, id, error, now, leaseOwner)
  }
  async resetOutbox(id: string): Promise<boolean> {
    return resetOutbox(this.ctx, id)
  }
  async listDeadLetters(query: ListQuery = {}): Promise<Page<OutboxRow>> {
    return listDeadLetters(this.ctx, query)
  }
  async publishOutbox(id: string): Promise<void> {
    return publishOutbox(this.ctx, id)
  }
  async insertJob(orderId: string): Promise<void> {
    return insertJob(this.ctx, orderId)
  }
  async claimJob(leaseMs = 60_000): Promise<JobRow | null> {
    return claimJob(this.ctx, leaseMs)
  }
  async updateJob(id: string, status: string, lastError?: string, attemptToken?: number): Promise<boolean> {
    return updateJob(this.ctx, id, status, lastError, attemptToken)
  }
  async countStaleAttempts(olderThanIso: string): Promise<StaleAttemptRow[]> {
    return countStaleAttempts(this.ctx, olderThanIso)
  }
  async findAttemptByPaymentIntent(paymentIntentId: string): Promise<AttemptRow | null> {
    return findAttemptByPaymentIntent(this.ctx, paymentIntentId)
  }
  async listAttemptsWithIntent(olderThanIso: string): Promise<AttemptRow[]> {
    return listAttemptsWithIntent(this.ctx, olderThanIso)
  }
  async expireStaleAttempts(olderThanIso: string): Promise<string[]> {
    return expireStaleAttempts(this.ctx, olderThanIso)
  }
  async close(): Promise<void> {
    await this.db.close()
  }
  async upsertPackagePrice(packageId: string, currency: string, amountCents: number, taxBehavior?: string | null): Promise<CurrencyPriceRow> {
    return upsertPackagePrice(this.ctx, packageId, currency, amountCents, taxBehavior)
  }
  async listPackagePrices(packageId: string): Promise<CurrencyPriceRow[]> {
    return listPackagePrices(this.ctx, packageId)
  }
  async markPackagePriceSynced(id: string, stripePriceId: string, syncedAmountCents: number): Promise<void> {
    return markPackagePriceSynced(this.ctx, id, stripePriceId, syncedAmountCents)
  }
  async upsertOneTimeAmount(offerId: string, currency: string, amountCents: number, creditsGranted = 0, taxBehavior?: string | null): Promise<CurrencyPriceRow> {
    return upsertOneTimeAmount(this.ctx, offerId, currency, amountCents, creditsGranted, taxBehavior)
  }
  async listOneTimeAmounts(offerId: string): Promise<CurrencyPriceRow[]> {
    return listOneTimeAmounts(this.ctx, offerId)
  }
  async markOneTimeAmountSynced(id: string, stripePriceId: string, syncedAmountCents: number): Promise<void> {
    return markOneTimeAmountSynced(this.ctx, id, stripePriceId, syncedAmountCents)
  }
  async upsertPlanTopUp(planId: string, currency: string, amountCents: number, credits: number, taxBehavior?: string | null): Promise<CurrencyPriceRow> {
    return upsertPlanTopUp(this.ctx, planId, currency, amountCents, credits, taxBehavior)
  }
  async listPlanTopUps(planId: string): Promise<CurrencyPriceRow[]> {
    return listPlanTopUps(this.ctx, planId)
  }
  async markPlanTopUpSynced(id: string, stripePriceId: string, syncedAmountCents: number): Promise<void> {
    return markPlanTopUpSynced(this.ctx, id, stripePriceId, syncedAmountCents)
  }
  async markPlanMeter(planId: string, stripeMeterId: string, eventName: string): Promise<void> {
    return markPlanMeter(this.ctx, planId, stripeMeterId, eventName)
  }
  async listExpiredManualPlans(nowIso: string): Promise<AccountRow[]> {
    return listExpiredManualPlans(this.ctx, nowIso)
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
    return insertCustomContract(this.ctx, input)
  }
  async updateCustomContract(id: string, patch: Record<string, unknown>): Promise<void> {
    return updateCustomContract(this.ctx, id, patch)
  }
  async getCustomContract(id: string): Promise<Record<string, unknown> | null> {
    return getCustomContract(this.ctx, id)
  }
  async findCustomProductId(): Promise<string | null> {
    return findCustomProductId(this.ctx)
  }
  async insertTrial(input: { accountId: string; status: string; setupIntentId?: string | null; targetPlanId?: string | null; targetInterval?: string | null; currency?: string | null; trialCredits?: number; stepDownPlanId?: string | null; autoChargeDiscountCode?: string | null }): Promise<TrialRow> {
    return insertTrial(this.ctx, input)
  }
  async updateTrial(id: string, patch: Partial<TrialRow>): Promise<void> {
    return updateTrial(this.ctx, id, patch)
  }
  async getTrial(id: string): Promise<TrialRow | null> {
    return getTrial(this.ctx, id)
  }
  async getTrialBySetupIntent(setupIntentId: string): Promise<TrialRow | null> {
    return getTrialBySetupIntent(this.ctx, setupIntentId)
  }
  async findOpenTrial(accountId: string): Promise<TrialRow | null> {
    return findOpenTrial(this.ctx, accountId)
  }
  async listTrialsForAccount(accountId: string): Promise<TrialRow[]> {
    return listTrialsForAccount(this.ctx, accountId)
  }
  async listTrialsNeedingReminder(reminderBeforeIso: string, nowIsoValue: string): Promise<TrialRow[]> {
    return listTrialsNeedingReminder(this.ctx, reminderBeforeIso, nowIsoValue)
  }
  async listTrialsDueForCharge(nowIsoValue: string): Promise<TrialRow[]> {
    return listTrialsDueForCharge(this.ctx, nowIsoValue)
  }
  async insertTrialSignal(input: { accountId: string; setupIntentId?: string | null; cardFingerprint?: string | null; declineCode?: string | null }): Promise<void> {
    return insertTrialSignal(this.ctx, input)
  }
  async countTrialSignals(accountId: string): Promise<number> {
    return countTrialSignals(this.ctx, accountId)
  }
  async nextCatalogVersion(): Promise<number> {
    return nextCatalogVersion(this.ctx)
  }
  async insertCatalog(input: { name: string; parentCatalogId?: string | null; isOverlay?: boolean; overlayStartsAt?: string | null; overlayEndsAt?: string | null; metadata?: Record<string, unknown> | null }): Promise<CatalogRow> {
    return insertCatalog(this.ctx, input)
  }
  async getCatalog(id: string): Promise<CatalogRow | null> {
    return getCatalog(this.ctx, id)
  }
  async updateCatalog(id: string, patch: { status?: CatalogStatus; configHash?: string | null; publishedAt?: string | null }): Promise<void> {
    return updateCatalog(this.ctx, id, patch)
  }
  async archiveOtherDefaults(exceptId: string): Promise<void> {
    return archiveOtherDefaults(this.ctx, exceptId)
  }
  async publishedDefault(): Promise<CatalogRow | null> {
    return publishedDefault(this.ctx)
  }
  async activeOverlay(nowIsoValue: string): Promise<CatalogRow | null> {
    return activeOverlay(this.ctx, nowIsoValue)
  }
  async insertCatalogEntry(input: Omit<CatalogEntryRow, 'id' | 'configHash' | 'createdAt'>): Promise<CatalogEntryRow> {
    return insertCatalogEntry(this.ctx, input)
  }
  async updateCatalogEntry(id: string, input: Omit<CatalogEntryRow, 'id' | 'catalogId' | 'createdAt'>): Promise<void> {
    return updateCatalogEntry(this.ctx, id, input)
  }
  async getCatalogEntry(id: string): Promise<CatalogEntryRow | null> {
    return getCatalogEntry(this.ctx, id)
  }
  async listCatalogEntries(catalogId: string): Promise<CatalogEntryRow[]> {
    return listCatalogEntries(this.ctx, catalogId)
  }
  async deleteCatalog(id: string): Promise<void> {
    return deleteCatalog(this.ctx, id)
  }
  async upsertPlanOveragePrice(planId: string, currency: string, interval: string, unitAmountMinor: number, taxBehavior?: string | null): Promise<OveragePriceRow> {
    return upsertPlanOveragePrice(this.ctx, planId, currency, interval, unitAmountMinor, taxBehavior)
  }
  async listPlanOveragePrices(planId: string): Promise<OveragePriceRow[]> {
    return listPlanOveragePrices(this.ctx, planId)
  }
  async markPlanOverageSynced(id: string, stripePriceId: string, syncedAmountMinor: number): Promise<void> {
    return markPlanOverageSynced(this.ctx, id, stripePriceId, syncedAmountMinor)
  }
  async addMeteredOverage(accountId: string, amount: number): Promise<void> {
    return addMeteredOverage(this.ctx, accountId, amount)
  }
  async setPlanActive(id: string, active: boolean): Promise<void> {
    return setPlanActive(this.ctx, id, active)
  }
  async setPackageActive(id: string, active: boolean): Promise<void> {
    return setPackageActive(this.ctx, id, active)
  }
  async setOneTimeActive(id: string, active: boolean): Promise<void> {
    return setOneTimeActive(this.ctx, id, active)
  }
  async insertPurchase(input: { id?: string; kind: string; accountId?: string | null; orderId?: string | null; targetId: string; billingInterval?: string | null; amountMinor: number; currency: string; state: string; channel?: string | null; idempotencyKey?: string | null; promotionCode?: string | null; metadata?: Record<string, unknown> }): Promise<PurchaseRow> {
    return insertPurchase(this.ctx, input)
  }
  async getPurchase(id: string): Promise<PurchaseRow | null> {
    return getPurchase(this.ctx, id)
  }
  async findOpenPurchase(accountId: string): Promise<PurchaseRow | null> {
    return findOpenPurchase(this.ctx, accountId)
  }
  async findPurchaseByOrder(orderId: string): Promise<PurchaseRow | null> {
    return findPurchaseByOrder(this.ctx, orderId)
  }
  async findPurchaseByIdempotency(accountId: string, idempotencyKey: string): Promise<PurchaseRow | null> {
    return findPurchaseByIdempotency(this.ctx, accountId, idempotencyKey)
  }
  async findPurchaseByPaymentIntent(paymentIntentId: string): Promise<PurchaseRow | null> {
    return findPurchaseByPaymentIntent(this.ctx, paymentIntentId)
  }
  async updatePurchase(id: string, patch: { state?: string; paymentIntentId?: string | null; checkoutSessionId?: string | null; checkoutUrl?: string | null; amountMinor?: number; refundedMinor?: number; disputeStatus?: string | null; subtotalMinor?: number | null; discountMinor?: number | null; taxMinor?: number | null; totalMinor?: number | null; taxBehavior?: string | null; taxStatus?: string | null }): Promise<void> {
    return updatePurchase(this.ctx, id, patch)
  }
  async listPurchasesWithIntent(olderThanIso: string): Promise<PurchaseRow[]> {
    return listPurchasesWithIntent(this.ctx, olderThanIso)
  }
  async insertVoucherBatch(input: { name: string; kind: VoucherKind; creditsAmount: number; grantMode: VoucherGrantMode; expiresAt?: string | null; metadata?: Record<string, unknown> | null }): Promise<VoucherBatchRow> {
    return insertVoucherBatch(this.ctx, input)
  }
  async getVoucherBatch(id: string): Promise<VoucherBatchRow | null> {
    return getVoucherBatch(this.ctx, id)
  }
  async updateVoucherBatch(id: string, patch: { creditsAmount?: number; expiresAt?: string | null; disabledAt?: string | null; revokedAt?: string | null; metadata?: Record<string, unknown> | null }): Promise<VoucherBatchRow | null> {
    return updateVoucherBatch(this.ctx, id, patch)
  }
  async insertVoucher(input: { batchId: string; code: string; maxRedemptions: number; recipientHint?: string | null }): Promise<VoucherRow> {
    return insertVoucher(this.ctx, input)
  }
  async getVoucher(id: string): Promise<VoucherRow | null> {
    return getVoucher(this.ctx, id)
  }
  async getVoucherByCode(code: string): Promise<VoucherRow | null> {
    return getVoucherByCode(this.ctx, code)
  }
  async listVouchers(batchId: string): Promise<VoucherRow[]> {
    return listVouchers(this.ctx, batchId)
  }
  async updateVoucher(id: string, patch: { disabledAt?: string | null; revokedAt?: string | null }): Promise<void> {
    return updateVoucher(this.ctx, id, patch)
  }
  async claimVoucherSlot(voucherId: string): Promise<boolean> {
    return claimVoucherSlot(this.ctx, voucherId)
  }
  async voucherBatchUsage(batchId: string): Promise<{ capacity: number; redeemed: number }> {
    return voucherBatchUsage(this.ctx, batchId)
  }
  async insertVoucherRedemption(input: { id: string; voucherId: string; batchId: string; accountId: string; lotId: string | null; creditsGranted: number }): Promise<VoucherRedemptionRow> {
    return insertVoucherRedemption(this.ctx, input)
  }
  async getVoucherRedemption(id: string): Promise<VoucherRedemptionRow | null> {
    return getVoucherRedemption(this.ctx, id)
  }
  async getVoucherRedemptionForAccount(batchId: string, accountId: string): Promise<VoucherRedemptionRow | null> {
    return getVoucherRedemptionForAccount(this.ctx, batchId, accountId)
  }
  async listVoucherRedemptions(batchId: string): Promise<VoucherRedemptionRow[]> {
    return listVoucherRedemptions(this.ctx, batchId)
  }
  async listVoucherRedemptionsForCode(voucherId: string): Promise<VoucherRedemptionRow[]> {
    return listVoucherRedemptionsForCode(this.ctx, voucherId)
  }
  async listDueVoucherRedemptions(nowIsoValue: string): Promise<VoucherRedemptionRow[]> {
    return listDueVoucherRedemptions(this.ctx, nowIsoValue)
  }
  async updateVoucherRedemption(id: string, patch: { endedAt?: string | null; revokedAt?: string | null; creditsGranted?: number }): Promise<void> {
    return updateVoucherRedemption(this.ctx, id, patch)
  }
  async insertCreditReservation(input: { accountId: string; amount: number; reason?: string | null; idempotencyKey: string; allocations: CreditReservationAllocation[]; expiresAt?: string | null; metadata?: Record<string, unknown> | null }): Promise<CreditReservationRow> {
    return insertCreditReservation(this.ctx, input)
  }
  async getCreditReservation(id: string): Promise<CreditReservationRow | null> {
    return getCreditReservation(this.ctx, id)
  }
  async getCreditReservationByKey(idempotencyKey: string): Promise<CreditReservationRow | null> {
    return getCreditReservationByKey(this.ctx, idempotencyKey)
  }
  async listDueCreditReservations(nowIsoValue: string): Promise<CreditReservationRow[]> {
    return listDueCreditReservations(this.ctx, nowIsoValue)
  }
  async sumHeldReservations(accountId: string): Promise<number> {
    return sumHeldReservations(this.ctx, accountId)
  }
  async updateCreditReservation(id: string, patch: { status?: CreditReservationStatus; capturedAmount?: number; settledAt?: string | null; allocations?: CreditReservationAllocation[] }): Promise<void> {
    return updateCreditReservation(this.ctx, id, patch)
  }
  async insertCreditDrip(input: Omit<CreditDripRow, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): Promise<CreditDripRow> {
    return insertCreditDrip(this.ctx, input)
  }
  async getCreditDrip(id: string): Promise<CreditDripRow | null> {
    return getCreditDrip(this.ctx, id)
  }
  async getActiveCreditDrip(accountId: string): Promise<CreditDripRow | null> {
    return getActiveCreditDrip(this.ctx, accountId)
  }
  async listDueCreditDrips(nowIsoValue: string): Promise<CreditDripRow[]> {
    return listDueCreditDrips(this.ctx, nowIsoValue)
  }
  async updateCreditDrip(id: string, patch: Partial<Pick<CreditDripRow, 'dripsIssued' | 'nextDripAt' | 'status' | 'periodEnd' | 'creditsPerDrip'>>): Promise<CreditDripRow | null> {
    return updateCreditDrip(this.ctx, id, patch)
  }
  async cancelAccountCreditDrips(accountId: string): Promise<number> {
    return cancelAccountCreditDrips(this.ctx, accountId)
  }
  async upsertAddon(input: { id?: string; slug: string; name: string; description?: string | null; creditsPerPeriod: number; currency: string; amountCents: number; interval: string; intervalCount?: number; visibility?: 'public' | 'private'; isActive?: boolean; taxCode?: string | null; taxBehavior?: string | null }): Promise<AddonRow> {
    return upsertAddon(this.ctx, input)
  }
  async getAddon(id: string): Promise<AddonRow | null> {
    return getAddon(this.ctx, id)
  }
  async getAddonBySlug(slug: string): Promise<AddonRow | null> {
    return getAddonBySlug(this.ctx, slug)
  }
  async findAddonByStripePriceId(priceId: string): Promise<AddonRow | null> {
    return findAddonByStripePriceId(this.ctx, priceId)
  }
  async listAddons(activeOnly = false): Promise<AddonRow[]> {
    return listAddons(this.ctx, activeOnly)
  }
  async markAddonStripe(id: string, patch: { stripeProductId?: string | null; stripePriceId?: string | null; syncedAmountCents?: number | null }): Promise<void> {
    return markAddonStripe(this.ctx, id, patch)
  }
  async listSyncedPriceRefs(owners?: { catalog?: boolean; overage?: boolean; topup?: boolean; addons?: boolean; contracts?: boolean }) {
    return listSyncedPriceRefs(this.ctx, owners)
  }
  async upsertAccountAddon(input: { accountId: string; addonId: string; stripeSubscriptionItemId?: string | null; quantity: number; status: AccountAddonStatus }): Promise<AccountAddonRow> {
    return upsertAccountAddon(this.ctx, input)
  }
  async getAccountAddon(accountId: string, addonId: string): Promise<AccountAddonRow | null> {
    return getAccountAddon(this.ctx, accountId, addonId)
  }
  async listAccountAddons(accountId: string, status?: AccountAddonStatus): Promise<AccountAddonRow[]> {
    return listAccountAddons(this.ctx, accountId, status)
  }
  async webhookInboxStatus(eventId: string): Promise<string | null> {
    return webhookInboxStatus(this.ctx, eventId)
  }
  async outboxStatus(id: string): Promise<string | null> {
    return outboxStatus(this.ctx, id)
  }
  async pruneWebhookInbox(cutoffIso: string, batchSize: number, dryRun: boolean): Promise<number> {
    return pruneWebhookInbox(this.ctx, cutoffIso, batchSize, dryRun)
  }
  async prunePublishedOutbox(cutoffIso: string, batchSize: number, dryRun: boolean): Promise<number> {
    return prunePublishedOutbox(this.ctx, cutoffIso, batchSize, dryRun)
  }
  async pruneExpiredChallenges(cutoffIso: string, batchSize: number, dryRun: boolean): Promise<number> {
    return pruneExpiredChallenges(this.ctx, cutoffIso, batchSize, dryRun)
  }
  async pruneSettledReservations(cutoffIso: string, batchSize: number, dryRun: boolean): Promise<number> {
    return pruneSettledReservations(this.ctx, cutoffIso, batchSize, dryRun)
  }
  async removeAccountAddons(accountId: string): Promise<void> {
    return removeAccountAddons(this.ctx, accountId)
  }
}
