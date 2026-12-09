import { PayvoraError } from '../../errors.js'
import type { AccountRow, CreditBucket, CreditLotRow, LedgerRow, PayvoraStore } from '../../storage/store.js'
import { ledgerResult, positive } from './helpers.js'
import type { ModuleHost } from './host.js'

const BUCKETS: CreditBucket[] = ['rollover', 'plan', 'promo', 'topup', 'trial']

export function createCredits(host: ModuleHost) {
  return {
    grant: async (input: { accountId: string; amount: number; reason: string; idempotencyKey: string; kind?: string; metadata?: Record<string, unknown> }) => host.mutateCredits({ ...input, direction: 'credit', kind: input.kind ?? 'grant' }),
    tryDebit: async (input: { accountId: string; amount: number; reason: string; idempotencyKey: string }) => host.mutateCredits({ ...input, direction: 'debit', kind: 'debit' }),
    refund: async (input: { accountId: string; amount: number; reason: string; idempotencyKey: string; originalDebitKey?: string }) => host.mutateCredits({ ...input, direction: 'credit', kind: 'refund', originalDebitKey: input.originalDebitKey }),
    getBalance: async (accountId: string) => balanceView(await host.use(), accountId, host.config.now().toISOString()),
    listLedger: async (query: { accountId: string; kind?: string; bucket?: string; from?: string; to?: string; sourceType?: string; cursor?: string; limit?: number }) => (await host.use()).listLedger(query),
    expireDueLots: async () => expireDueLots(await host.use(), host),
    rollPlanLots: async (accountId: string) => {
      const store = await host.use()
      return host.withEvents(() => store.transaction(async () => {
        const account = await store.getAccount(accountId)
        if (!account) throw new PayvoraError('ACCOUNT_NOT_FOUND')
        await store.lockAccount(account.accountId)
        await rollPlanLots(store, account, host.config.now())
        const balanceAfter = await store.refreshCreditBalance(account.accountId, host.config.now().toISOString())
        return { balanceAfter }
      }))
    },
    tryDebitWithAutoTopUp: async (input: { accountId: string; amount: number; reason: string; idempotencyKey: string }) => {
      const store = await host.use()
      return host.withLock(`credits:${input.accountId}`, async () => {
        const existing = await store.getLedger(input.idempotencyKey)
        if (existing) return ledgerResult(existing, true)
        const account = await store.getAccount(input.accountId)
        if (!account) throw new PayvoraError('ACCOUNT_NOT_FOUND')
        const now = host.config.now()
        const nowIsoValue = now.toISOString()
        if (host.config.blockDebitWhenPastDue && account.status === 'past_due') throw new PayvoraError('SUBSCRIPTION_PAST_DUE')
        if (account.blockedAt) throw new PayvoraError('ACCOUNT_BLOCKED')
        if (host.config.blockDebitWhenPaused && accountPaused(account, now)) throw new PayvoraError('SUBSCRIPTION_PAUSED')
        await assertSpendingLimit(store, account, input.amount, now)
        const live = await balanceView(store, account.accountId, nowIsoValue)
        const available = live.lots.length ? live.available : account.creditsBalance
        if (available >= input.amount) return host.mutateCredits({ ...input, direction: 'debit', kind: 'debit' })
        const planForOverage = account.planId ? await store.getPlan(account.planId) : null
        if (planForOverage?.overageMode === 'metered' && account.overageEnabled && account.status === 'active' && !accountPaused(account, now)) {
          return host.mutateCredits({ ...input, direction: 'debit', kind: 'debit' })
        }
        if (!account.autoPurchaseExtraCredits) throw new PayvoraError('INSUFFICIENT_CREDITS_RECOVERABLE', { reasonCode: 'TOP_UP_DISABLED' })
        if (account.cancelAtPeriodEnd) throw new PayvoraError('INSUFFICIENT_CREDITS_RECOVERABLE', { reasonCode: 'AUTO_TOP_UP_NOT_ALLOWED' })
        if (!account.planId) throw new PayvoraError('INSUFFICIENT_CREDITS_RECOVERABLE', { reasonCode: 'TOP_UP_NOT_CONFIGURED' })
        const plan = await store.getPlan(account.planId)
        const stripe = host.requireStripe()
        const currency = await subscriptionCurrency(store, stripe, account, plan?.currency ?? host.config.currency)
        const topups = plan ? await store.listPlanTopUps(plan.id) : []
        const priced = topups.find((row) => row.currency === currency && row.stripePriceId && row.active) ?? topups.find((row) => row.currency === plan?.currency && row.stripePriceId && row.active)
        const priceId = priced?.stripePriceId ?? plan?.stripeTopUpPriceId
        const packCredits = priced?.creditsGranted || plan?.topUpPackCredits || 0
        if (!plan || !priceId || (!priced && !plan.topUpPackAmountCents) || !account.stripeCustomerId || packCredits <= 0) {
          throw new PayvoraError('INSUFFICIENT_CREDITS_RECOVERABLE', { reasonCode: 'TOP_UP_NOT_CONFIGURED' })
        }
        const shortfall = input.amount - available
        const packs = Math.ceil(shortfall / packCredits)
        const paid = await stripe.payOffSession({
          customerId: account.stripeCustomerId,
          priceId,
          quantity: packs,
          metadata: { accountId: account.accountId, kind: 'auto_top_up', currency },
          idempotencyKey: `topup:${input.idempotencyKey}`,
          automaticTax: host.config.stripe.automaticTax === true,
          automaticTaxFallback: host.config.stripe.automaticTaxFallback === true,
        })
        if (paid.status !== 'paid') throw new PayvoraError('INSUFFICIENT_CREDITS_RECOVERABLE', { reasonCode: 'TOP_UP_FAILED' })
        await host.mutateCredits({
          accountId: account.accountId,
          amount: packs * packCredits,
          reason: 'auto_top_up',
          idempotencyKey: `topup-grant:${input.idempotencyKey}`,
          direction: 'credit',
          kind: 'topup',
          metadata: { invoiceId: paid.invoiceId, packs, currency },
        })
        await store.insertPayment({ accountId: account.accountId, type: 'auto_top_up', amountCents: paid.amountCents, currency, providerObjectId: paid.invoiceId, planId: plan.id, channel: 'auto_top_up', metadata: { packs, currency, grantKey: `topup-grant:${input.idempotencyKey}` } })
        await store.audit({ accountId: account.accountId, action: 'auto_top_up_granted', payload: { packs, invoiceId: paid.invoiceId, currency } })
        return host.mutateCredits({ ...input, direction: 'debit', kind: 'debit' })
      })
    },
  }
}

export async function applyCreditMutation(host: ModuleHost, input: { accountId: string; amount: number; reason: string; idempotencyKey: string; direction: 'credit' | 'debit'; kind: string; metadata?: Record<string, unknown>; originalDebitKey?: string }): Promise<{ balanceAfter: number; amount: number; idempotencyKey: string; replayed: boolean; kind: string }> {
  positive(input.amount)
  const store = await host.use()
  const result = await host.withEvents(() => store.transaction(async () => {
    const existing = await store.getLedger(input.idempotencyKey)
    if (existing) return ledgerResult(existing, true)
    const ensured = input.direction === 'credit' ? await store.ensureAccount(input.accountId) : await store.getAccount(input.accountId)
    if (!ensured) throw new PayvoraError('ACCOUNT_NOT_FOUND')
    await store.lockAccount(ensured.accountId)
    const account = (await store.getAccount(ensured.accountId)) ?? ensured
    const now = host.config.now()
    const nowValue = now.toISOString()
    await ensureOpeningLot(store, account, nowValue)
    if (input.direction === 'debit' && account.blockedAt) throw new PayvoraError('ACCOUNT_BLOCKED')
    if (input.direction === 'debit' && input.kind === 'debit' && host.config.blockDebitWhenPastDue && account.status === 'past_due') {
      throw new PayvoraError('SUBSCRIPTION_PAST_DUE')
    }
    if (input.direction === 'debit' && input.kind === 'debit' && host.config.blockDebitWhenPaused && accountPaused(account, now)) {
      throw new PayvoraError('SUBSCRIPTION_PAUSED')
    }
    if (input.direction === 'debit' && input.kind === 'debit') await assertSpendingLimit(store, account, input.amount, now)
    const metadata: Record<string, unknown> = { ...(input.metadata ?? {}) }
    let ledgerKind = input.kind
    if (input.direction === 'credit' && input.kind === 'refund' && input.originalDebitKey) {
      await restoreDebit(store, account.accountId, input.originalDebitKey, input.amount)
      metadata.originalDebitKey = input.originalDebitKey
      metadata.bucket = 'refund'
    } else if (input.direction === 'credit') {
      if (input.reason === 'subscription_renewal' || input.reason === 'subscription_upgrade') await rollPlanLots(store, account, now)
      if (input.reason === 'subscription_checkout') await store.unfreezeCreditLots(account.accountId)
      const bucket = bucketFor(input)
      const lot = await store.insertCreditLot({
        accountId: account.accountId,
        bucket,
        amount: input.amount,
        expiresAt: typeof metadata.expiresAt === 'string' ? metadata.expiresAt : null,
        sourceType: input.reason,
        sourceId: input.idempotencyKey,
      })
      metadata.bucket = bucket
      metadata.lotId = lot.id
      metadata.sourceType = input.reason
    } else if (input.kind === 'expire') {
      const settled = await settleSubscriptionLots(store, account.accountId)
      metadata.expired = settled.expired
      metadata.frozen = settled.frozen
      metadata.bucket = 'plan'
      const balanceAfter = await store.refreshCreditBalance(account.accountId, nowValue)
      if (settled.expired <= 0) return { balanceAfter, amount: 0, idempotencyKey: input.idempotencyKey, replayed: false, kind: input.kind }
      const row = await store.insertLedger({ accountId: account.accountId, kind: input.kind, amount: settled.expired, balanceAfter, idempotencyKey: input.idempotencyKey, reason: input.reason, metadata })
      await host.recordEvent({
        type: 'credit.expired',
        accountId: account.accountId,
        correlationId: input.idempotencyKey,
        data: { amount: settled.expired, balanceAfter, reason: input.reason, idempotencyKey: input.idempotencyKey },
      })
      return ledgerResult(row, false)
    } else {
      const plan = account.planId ? await store.getPlan(account.planId) : null
      const meteredAllowed = input.kind === 'debit' && plan?.overageMode === 'metered' && account.overageEnabled && account.status === 'active' && !accountPaused(account, now)
      const available = (await store.listCreditLots(account.accountId)).filter((lot) => spendable(lot, nowValue)).reduce((sum, lot) => sum + lot.remainingAmount, 0)
      if (meteredAllowed && available < input.amount) {
        const overflow = input.amount - available
        if (available > 0) {
          const allocations = await allocateDebit(store, account.accountId, available, nowValue)
          metadata.allocations = allocations
          metadata.buckets = [...new Set(allocations.map((item) => item.bucket))].join(',')
        }
        await store.addMeteredOverage(account.accountId, overflow)
        metadata.meteredAmount = overflow
        metadata.bucket = available > 0 ? 'mixed' : 'metered'
        ledgerKind = 'metered_debit'
      } else {
        const allocations = await allocateDebit(store, account.accountId, input.amount, nowValue)
        metadata.allocations = allocations
        metadata.buckets = [...new Set(allocations.map((item) => item.bucket))].join(',')
        metadata.bucket = allocations.length === 1 ? allocations[0]?.bucket : 'mixed'
      }
    }
    const balanceAfter = await store.refreshCreditBalance(account.accountId, nowValue)
    const row = await store.insertLedger({ accountId: account.accountId, kind: ledgerKind, amount: input.amount, balanceAfter, idempotencyKey: input.idempotencyKey, reason: input.reason, metadata })
    await host.recordEvent({
      type: creditEventType(input.kind),
      accountId: account.accountId,
      correlationId: input.idempotencyKey,
      data: { amount: input.amount, balanceAfter, reason: input.reason, idempotencyKey: input.idempotencyKey },
    })
    if (input.kind === 'debit') await recordMilestones(host, store, account, balanceAfter, now)
    return ledgerResult(row, false)
  }))
  if (result.kind === 'metered_debit') await publishMeteredUsage(host, input.accountId, result.idempotencyKey)
  return result
}

export async function balanceView(store: PayvoraStore, accountId: string, nowIsoValue: string) {
  const lots = (await store.listCreditLots(accountId)).filter((lot) => lot.remainingAmount > 0 && (!lot.expiresAt || lot.expiresAt > nowIsoValue))
  const byBucket = { rollover: 0, plan: 0, promo: 0, topup: 0, trial: 0 }
  let frozen = 0
  for (const lot of lots) {
    byBucket[lot.bucket] += lot.remainingAmount
    if (lot.frozen) frozen += lot.remainingAmount
  }
  const available = lots.reduce((sum, lot) => sum + (lot.frozen ? 0 : lot.remainingAmount), 0)
  return {
    total: available + frozen,
    available,
    frozen,
    byBucket,
    lots: lots.map((lot) => ({ id: lot.id, bucket: lot.bucket, remainingAmount: lot.remainingAmount, initialAmount: lot.initialAmount, expiresAt: lot.expiresAt, frozen: lot.frozen, sourceType: lot.sourceType })),
  }
}

async function expireDueLots(store: PayvoraStore, host: ModuleHost): Promise<{ expired: number }> {
  const nowValue = host.config.now().toISOString()
  const due = await store.listDueCreditLots(nowValue)
  let expired = 0
  for (const lot of due) {
    const key = `lot-expire:${lot.id}`
    if (await store.getLedger(key)) continue
    await host.withEvents(() => store.transaction(async () => {
      const current = (await store.listCreditLots(lot.accountId)).find((item) => item.id === lot.id)
      if (!current || current.remainingAmount <= 0 || current.frozen) return
      const amount = current.remainingAmount
      await store.updateCreditLot(current.id, { remainingAmount: 0 })
      const balanceAfter = await store.refreshCreditBalance(current.accountId, nowValue)
      await store.insertLedger({
        accountId: current.accountId,
        kind: 'expire',
        amount,
        balanceAfter,
        idempotencyKey: key,
        reason: 'lot_expired',
        metadata: { bucket: current.bucket, lotId: current.id, sourceType: 'expiry' },
      })
      await host.recordEvent({
        type: 'credit.expired',
        accountId: current.accountId,
        correlationId: key,
        data: { amount, balanceAfter, reason: 'lot_expired', idempotencyKey: key },
      })
      expired += 1
    }))
  }
  return { expired }
}

async function ensureOpeningLot(store: PayvoraStore, account: AccountRow, nowIsoValue: string): Promise<void> {
  const lots = await store.listCreditLots(account.accountId)
  if (lots.length || account.creditsBalance <= 0) return
  await store.insertCreditLot({ accountId: account.accountId, bucket: 'plan', amount: account.creditsBalance, sourceType: 'backfill', sourceId: nowIsoValue })
}

async function rollPlanLots(store: PayvoraStore, account: AccountRow, now: Date): Promise<void> {
  const lots = await store.listCreditLots(account.accountId)
  const planLots = lots.filter((lot) => lot.bucket === 'plan' && lot.remainingAmount > 0 && !lot.frozen)
  const sum = planLots.reduce((total, lot) => total + lot.remainingAmount, 0)
  for (const lot of planLots) await store.updateCreditLot(lot.id, { remainingAmount: 0 })
  if (sum <= 0) return
  const plan = account.planId ? await store.getPlan(account.planId) : null
  const policy = plan?.rolloverPolicy ?? { enabled: true, maxRolloverCredits: null, expiresAfterPeriods: null }
  if (!policy.enabled) return
  const cap = policy.maxRolloverCredits
  const keep = cap == null ? sum : Math.min(sum, Math.max(0, cap))
  if (keep <= 0) return
  const periods = policy.expiresAfterPeriods
  if (periods != null && periods <= 0) return
  const length = (account.billingInterval === 'year' ? 365 : 30) * 24 * 60 * 60 * 1000
  const expiresAt = periods == null ? null : new Date(now.getTime() + periods * length).toISOString()
  await store.insertCreditLot({ accountId: account.accountId, bucket: 'rollover', amount: keep, expiresAt, sourceType: 'rollover', sourceId: account.planId })
}

export async function closePlanCredits(host: ModuleHost, accountId: string, idempotencyKey: string): Promise<void> {
  const store = await host.use()
  await host.withEvents(() => store.transaction(async () => {
    if (await store.getLedger(idempotencyKey)) return
    const settled = await settleSubscriptionLots(store, accountId)
    const balanceAfter = await store.refreshCreditBalance(accountId, host.config.now().toISOString())
    if (settled.expired <= 0) return
    await store.insertLedger({ accountId, kind: 'expire', amount: settled.expired, balanceAfter, idempotencyKey, reason: 'manual_plan_expired', metadata: { frozen: settled.frozen } })
    await host.recordEvent({
      type: 'credit.expired',
      accountId,
      correlationId: idempotencyKey,
      data: { amount: settled.expired, balanceAfter, reason: 'manual_plan_expired', idempotencyKey },
    })
  }))
}

async function settleSubscriptionLots(store: PayvoraStore, accountId: string): Promise<{ expired: number; frozen: number }> {
  const lots = await store.listCreditLots(accountId)
  let expired = 0
  let frozen = 0
  for (const lot of lots) {
    if ((lot.bucket === 'plan' || lot.bucket === 'rollover') && lot.remainingAmount > 0) {
      expired += lot.remainingAmount
      await store.updateCreditLot(lot.id, { remainingAmount: 0 })
    }
    if (lot.bucket === 'topup' && lot.remainingAmount > 0 && !lot.frozen) {
      frozen += lot.remainingAmount
      await store.updateCreditLot(lot.id, { frozen: true })
    }
  }
  return { expired, frozen }
}

async function allocateDebit(store: PayvoraStore, accountId: string, amount: number, nowIsoValue: string): Promise<Array<{ lotId: string; bucket: CreditBucket; amount: number }>> {
  const lots = sortForSpend((await store.listCreditLots(accountId)).filter((lot) => spendable(lot, nowIsoValue)))
  const available = lots.reduce((sum, lot) => sum + lot.remainingAmount, 0)
  if (available < amount) throw new PayvoraError('INSUFFICIENT_CREDITS', { balance: available, amount })
  let left = amount
  const allocations: Array<{ lotId: string; bucket: CreditBucket; amount: number }> = []
  for (const lot of lots) {
    if (left <= 0) break
    const take = Math.min(lot.remainingAmount, left)
    await store.updateCreditLot(lot.id, { remainingAmount: lot.remainingAmount - take })
    allocations.push({ lotId: lot.id, bucket: lot.bucket, amount: take })
    left -= take
  }
  return allocations
}

export async function applyClawback(store: PayvoraStore, host: ModuleHost, input: { accountId: string | null; sourceIds: string[]; mode?: string; idempotencyKey: string }): Promise<number> {
  const mode = input.mode ?? 'none'
  if (!input.accountId || mode === 'none' || input.sourceIds.length === 0) return 0
  const existing = await store.getLedger(input.idempotencyKey)
  if (existing) return existing.amount
  const lots = await store.listCreditLots(input.accountId)
  let amount = 0
  const allocations: Array<{ lotId: string; bucket: string; amount: number }> = []
  for (const lot of lots) {
    if (!lot.sourceId || !input.sourceIds.includes(lot.sourceId) || lot.remainingAmount <= 0) continue
    if (mode === 'unspent_bonus_only' && lot.bucket !== 'promo' && lot.bucket !== 'trial') continue
    if (mode !== 'unspent_full' && mode !== 'unspent_bonus_only') continue
    amount += lot.remainingAmount
    allocations.push({ lotId: lot.id, bucket: lot.bucket, amount: lot.remainingAmount })
    await store.updateCreditLot(lot.id, { remainingAmount: 0 })
  }
  if (amount <= 0) return 0
  const balanceAfter = await store.refreshCreditBalance(input.accountId, host.config.now().toISOString())
  await store.insertLedger({
    accountId: input.accountId,
    kind: 'debit',
    amount,
    balanceAfter,
    idempotencyKey: input.idempotencyKey,
    reason: 'refund_clawback',
    metadata: { allocations, sourceType: 'refund_clawback' },
  })
  await host.recordEvent({
    type: 'credit.debited',
    accountId: input.accountId,
    correlationId: input.idempotencyKey,
    data: { amount, balanceAfter, reason: 'refund_clawback', idempotencyKey: input.idempotencyKey },
  })
  return amount
}

async function restoreDebit(store: PayvoraStore, accountId: string, originalDebitKey: string, amount: number): Promise<void> {
  const found = await store.getLedger(originalDebitKey)
  const original = found && found.accountId === accountId && found.kind === 'debit' ? found : null
  const allocations = allocationsFrom(original)
  if (!allocations.length) {
    await store.insertCreditLot({ accountId, bucket: 'promo', amount, sourceType: 'refund', sourceId: originalDebitKey })
    return
  }
  let left = amount
  const lots = await store.listCreditLots(accountId)
  for (const allocation of allocations) {
    if (left <= 0) break
    const give = Math.min(allocation.amount, left)
    const lot = lots.find((item) => item.id === allocation.lotId)
    if (!lot) {
      await store.insertCreditLot({ accountId, bucket: allocation.bucket, amount: give, sourceType: 'refund', sourceId: originalDebitKey })
    } else {
      const room = Math.max(0, lot.initialAmount - lot.remainingAmount)
      const restored = Math.min(room, give)
      await store.updateCreditLot(lot.id, { remainingAmount: lot.remainingAmount + restored, frozen: false })
      if (give > restored) await store.insertCreditLot({ accountId, bucket: allocation.bucket, amount: give - restored, sourceType: 'refund', sourceId: originalDebitKey })
    }
    left -= give
  }
  if (left > 0) await store.insertCreditLot({ accountId, bucket: 'promo', amount: left, sourceType: 'refund', sourceId: originalDebitKey })
}

async function assertSpendingLimit(store: PayvoraStore, account: AccountRow, amount: number, now: Date): Promise<void> {
  if (account.spendingLimitCredits == null) return
  const period = account.spendingLimitPeriod === 'day' || account.spendingLimitPeriod === 'week' || account.spendingLimitPeriod === 'month' ? account.spendingLimitPeriod : 'month'
  const used = await store.sumDebitsSince(account.accountId, windowStart(now, period))
  if (used + amount > account.spendingLimitCredits) {
    throw new PayvoraError('SPENDING_LIMIT_REACHED', { limit: account.spendingLimitCredits, period, used, amount })
  }
}

async function recordMilestones(host: ModuleHost, store: PayvoraStore, account: AccountRow, balanceAfter: number, now: Date): Promise<void> {
  if (!account.planId || !account.currentPeriodEnd) return
  const plan = await store.getPlan(account.planId)
  if (!plan) return
  const yearly = account.billingInterval === 'year'
  const allowance = yearly ? plan.creditsPerPeriod * 12 : plan.creditsPerPeriod
  if (allowance <= 0) return
  const length = (yearly ? 365 : 30) * 24 * 60 * 60 * 1000
  const start = new Date(Date.parse(account.currentPeriodEnd) - length).toISOString()
  const used = await store.sumDebitsSince(account.accountId, start)
  const percent = Math.floor((used / allowance) * 100)
  for (const threshold of host.config.creditThresholdPercents) {
    if (percent < threshold) continue
    const inserted = await store.insertCreditMilestone(account.accountId, account.currentPeriodEnd, threshold, now.toISOString())
    if (!inserted) continue
    await host.recordEvent({
      type: 'credit.threshold_crossed',
      accountId: account.accountId,
      correlationId: `${account.accountId}:${account.currentPeriodEnd}:${threshold}`,
      data: { balanceAfter, threshold, periodEnd: account.currentPeriodEnd },
    })
  }
}

function bucketFor(input: { reason: string; kind: string; metadata?: Record<string, unknown> }): CreditBucket {
  const requested = input.metadata?.bucket
  if (typeof requested === 'string' && BUCKETS.includes(requested as CreditBucket)) return requested as CreditBucket
  if (input.kind === 'topup' || input.reason === 'auto_top_up' || input.reason === 'credit_package') return 'topup'
  if (input.reason === 'subscription_checkout' || input.reason === 'subscription_renewal' || input.reason === 'subscription_upgrade') return 'plan'
  return 'promo'
}

function spendable(lot: CreditLotRow, nowIsoValue: string): boolean {
  return lot.remainingAmount > 0 && !lot.frozen && (!lot.expiresAt || lot.expiresAt > nowIsoValue)
}

function sortForSpend(lots: CreditLotRow[]): CreditLotRow[] {
  const rank: Record<CreditBucket, number> = { rollover: 0, plan: 1, promo: 2, trial: 2, topup: 3 }
  return [...lots].sort((left, right) => {
    const byRank = rank[left.bucket] - rank[right.bucket]
    if (byRank !== 0) return byRank
    const expiry = (left.expiresAt ?? '9999').localeCompare(right.expiresAt ?? '9999')
    if (expiry !== 0) return expiry
    return left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id)
  })
}

function allocationsFrom(row: LedgerRow | null): Array<{ lotId: string; bucket: CreditBucket; amount: number }> {
  const value = row?.metadata?.allocations
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const record = item as { lotId?: unknown; bucket?: unknown; amount?: unknown }
    if (typeof record.lotId !== 'string' || typeof record.bucket !== 'string' || !BUCKETS.includes(record.bucket as CreditBucket)) return []
    const amount = Number(record.amount)
    if (!Number.isSafeInteger(amount) || amount <= 0) return []
    return [{ lotId: record.lotId, bucket: record.bucket as CreditBucket, amount }]
  })
}

function windowStart(now: Date, period: 'day' | 'week' | 'month'): string {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  if (period === 'month') start.setUTCDate(1)
  if (period === 'week') start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7))
  return start.toISOString()
}

function accountPaused(account: { pauseStartsAt: string | null; pauseEndsAt: string | null }, now: Date): boolean {
  if (!account.pauseStartsAt || !account.pauseEndsAt) return false
  const time = now.getTime()
  return time >= Date.parse(account.pauseStartsAt) && time < Date.parse(account.pauseEndsAt)
}

export async function resetUnbilledMeter(host: ModuleHost, account: AccountRow, identifier: string): Promise<void> {
  if (account.meteredOverageCredits <= 0 || !account.planId || !account.stripeCustomerId) return
  const store = await host.use()
  const plan = await store.getPlan(account.planId)
  if (plan?.stripeMeterEventName && host.stripe) {
    await host.stripe.recordMeterEvent({
      eventName: plan.stripeMeterEventName,
      customerId: account.stripeCustomerId,
      value: -account.meteredOverageCredits,
      identifier,
      timestamp: Math.floor(host.config.now().getTime() / 1000),
    })
  }
  await store.updateAccount(account.accountId, { meteredOverageCredits: 0 })
}

async function publishMeteredUsage(host: ModuleHost, accountId: string, idempotencyKey: string): Promise<void> {
  if (!host.stripe) return
  const store = await host.use()
  const row = await store.getLedger(idempotencyKey)
  const amount = Number(row?.metadata?.meteredAmount ?? 0)
  if (!Number.isSafeInteger(amount) || amount <= 0) return
  const account = await store.getAccount(accountId)
  if (!account?.planId || !account.stripeCustomerId) return
  const plan = await store.getPlan(account.planId)
  if (!plan?.stripeMeterEventName) return
  await host.stripe.recordMeterEvent({
    eventName: plan.stripeMeterEventName,
    customerId: account.stripeCustomerId,
    value: amount,
    identifier: `meter:${idempotencyKey}`,
    timestamp: Math.floor(host.config.now().getTime() / 1000),
  })
}

function creditEventType(kind: string): 'credit.granted' | 'credit.debited' | 'credit.refunded' | 'credit.expired' | 'credit.auto_top_up' {
  if (kind === 'debit' || kind === 'metered_debit') return 'credit.debited'
  if (kind === 'refund') return 'credit.refunded'
  if (kind === 'expire') return 'credit.expired'
  if (kind === 'topup') return 'credit.auto_top_up'
  return 'credit.granted'
}

async function subscriptionCurrency(store: PayvoraStore, stripe: { retrieveSubscription(id: string): Promise<{ items: { data: Array<{ price: { id: string } }> } }> }, account: AccountRow, fallback: string): Promise<string> {
  if (!account.stripeSubscriptionId) return fallback
  try {
    const subscription = await stripe.retrieveSubscription(account.stripeSubscriptionId)
    const priceId = subscription.items.data[0]?.price.id
    if (!priceId) return fallback
    const price = await store.findPlanPriceByStripePriceId(priceId)
    return price?.currency ?? fallback
  } catch {
    return fallback
  }
}
