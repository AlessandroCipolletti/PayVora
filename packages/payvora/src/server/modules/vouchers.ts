import { randomBytes } from 'node:crypto'
import { PayvoraError } from '../../errors.js'
import { recordCreditDebt } from './credits.js'
import { createId } from '../../ids.js'
import type { VoucherBatchRow, VoucherRedemptionRow, VoucherRow } from '../../storage/store.js'
import type { ModuleHost } from './host.js'

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const THRESHOLDS = [50, 80, 100] as const

type GrantMode = 'credits_only' | 'standalone_access_or_credits'

export interface VoucherBatchInput {
  name: string
  kind: 'shared' | 'personal'
  creditsAmount: number
  grantMode?: GrantMode
  expiresAt?: string | null
  maxRedemptions?: number
  code?: string
  count?: number
  recipientHint?: string | null
  recipientHints?: Array<string | null>
  metadata?: Record<string, unknown>
}

export function createVouchers(host: ModuleHost) {
  const admin = {
    createBatch: (input: VoucherBatchInput) => createBatch(host, input),
    disableBatch: (batchId: string) => host.withLock(`voucher-batch:${batchId}`, () => disableBatch(host, batchId)),
    disableCode: async (codeId: string) => {
      const voucher = await (await host.use()).getVoucher(codeId)
      if (!voucher) throw new PayvoraError('VOUCHER_NOT_FOUND')
      return host.withLock(`voucher-batch:${voucher.batchId}`, () => disableCode(host, codeId))
    },
    extendExpiry: (batchId: string, newExpiresAt: string) => host.withLock(`voucher-batch:${batchId}`, () => extendExpiry(host, batchId, newExpiresAt)),
    topUpBatch: (batchId: string, additionalCredits: number, options?: { applyRetroactively?: boolean }) => host.withLock(`voucher-batch:${batchId}`, () => topUpBatch(host, batchId, additionalCredits, options?.applyRetroactively === true)),
    revokeBatch: (batchId: string) => host.withLock(`voucher-batch:${batchId}`, () => revokeBatch(host, batchId)),
    revokeCode: async (codeId: string) => {
      const voucher = await (await host.use()).getVoucher(codeId)
      if (!voucher) throw new PayvoraError('VOUCHER_NOT_FOUND')
      return host.withLock(`voucher-batch:${voucher.batchId}`, () => revokeCode(host, codeId))
    },
  }
  return {
    admin,
    redeem: async (input: { accountId: string; code: string; recipientHint?: string | null; idempotencyKey: string }) => {
      const voucher = await (await host.use()).getVoucherByCode(normalizeCode(input.code))
      if (!voucher) throw new PayvoraError('VOUCHER_NOT_FOUND')
      return host.withLock(`voucher-batch:${voucher.batchId}`, () => redeem(host, input))
    },
    expireDue: () => expireDue(host),
  }
}

async function createBatch(host: ModuleHost, input: VoucherBatchInput) {
  const name = input.name?.trim()
  if (!name) throw new PayvoraError('INVALID_INPUT', { field: 'name' })
  if (input.kind !== 'shared' && input.kind !== 'personal') throw new PayvoraError('INVALID_INPUT', { field: 'kind' })
  if (!Number.isSafeInteger(input.creditsAmount) || input.creditsAmount <= 0) throw new PayvoraError('INVALID_AMOUNT', { amount: input.creditsAmount })
  const grantMode: GrantMode = input.grantMode ?? 'credits_only'
  if (grantMode !== 'credits_only' && grantMode !== 'standalone_access_or_credits') throw new PayvoraError('INVALID_INPUT', { field: 'grantMode' })
  const expiresAt = input.expiresAt ? parseTime(input.expiresAt, 'expiresAt') : null
  const store = await host.use()
  const specs = await codeSpecs(store, input)
  return host.withEvents(() => store.transaction(async () => {
    const batch = await store.insertVoucherBatch({
      name,
      kind: input.kind,
      creditsAmount: input.creditsAmount,
      grantMode,
      expiresAt,
      metadata: input.metadata ?? null,
    })
    const codes = []
    for (const spec of specs) {
      codes.push(await store.insertVoucher({ batchId: batch.id, code: spec.code, maxRedemptions: spec.maxRedemptions, recipientHint: spec.recipientHint }))
    }
    await store.audit({ action: 'voucher_batch_created', actorType: 'admin', payload: { batchId: batch.id, kind: input.kind, count: codes.length, creditsAmount: input.creditsAmount, grantMode } })
    await host.recordEvent({
      type: 'voucher.created',
      accountId: null,
      correlationId: batch.id,
      data: { batchId: batch.id, code: input.kind === 'shared' ? codes[0]?.code ?? null : null, kind: input.kind, count: codes.length },
    })
    return { batch: presentBatch(batch), codes: codes.map(presentCode) }
  }))
}

async function codeSpecs(store: Awaited<ReturnType<ModuleHost['use']>>, input: VoucherBatchInput): Promise<Array<{ code: string; maxRedemptions: number; recipientHint: string | null }>> {
  if (input.kind === 'shared') {
    if (!Number.isSafeInteger(input.maxRedemptions) || (input.maxRedemptions ?? 0) <= 0) throw new PayvoraError('INVALID_INPUT', { field: 'maxRedemptions' })
    const code = input.code ? normalizeCode(input.code) : await uniqueCode(store, new Set())
    if (!/^[A-Z0-9-]{4,64}$/.test(code)) throw new PayvoraError('INVALID_INPUT', { field: 'code' })
    if (await store.getVoucherByCode(code)) throw new PayvoraError('INVALID_INPUT', { field: 'code' })
    return [{ code, maxRedemptions: input.maxRedemptions ?? 0, recipientHint: cleanHint(input.recipientHint) }]
  }
  const count = input.count ?? 1
  if (!Number.isSafeInteger(count) || count <= 0 || count > 1000) throw new PayvoraError('INVALID_INPUT', { field: 'count' })
  const hints = input.recipientHints
  if (hints && hints.length !== count) throw new PayvoraError('INVALID_INPUT', { field: 'recipientHints' })
  const seen = new Set<string>()
  const specs = []
  for (let index = 0; index < count; index += 1) {
    const code = await uniqueCode(store, seen)
    seen.add(code)
    const hint = hints ? hints[index] : input.recipientHint
    specs.push({ code, maxRedemptions: 1, recipientHint: cleanHint(hint) })
  }
  return specs
}

async function uniqueCode(store: Awaited<ReturnType<ModuleHost['use']>>, seen: Set<string>): Promise<string> {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const code = generatedCode()
    if (seen.has(code)) continue
    if (!(await store.getVoucherByCode(code))) return code
  }
  throw new PayvoraError('INVALID_INPUT', { field: 'code' })
}

function generatedCode(): string {
  const bytes = randomBytes(8)
  const chunk = (start: number) => Array.from(bytes.subarray(start, start + 4), (byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join('')
  return `INV-${chunk(0)}-${chunk(4)}`
}

async function disableBatch(host: ModuleHost, batchId: string) {
  const store = await host.use()
  return store.transaction(async () => {
    const batch = await store.getVoucherBatch(batchId)
    if (!batch) throw new PayvoraError('VOUCHER_NOT_FOUND')
    const now = host.config.now().toISOString()
    const updated = await store.updateVoucherBatch(batchId, { disabledAt: batch.disabledAt ?? now })
    await store.audit({ action: 'voucher_batch_disabled', actorType: 'admin', payload: { batchId } })
    return presentBatch(updated ?? batch)
  })
}

async function disableCode(host: ModuleHost, codeId: string) {
  const store = await host.use()
  return store.transaction(async () => {
    const voucher = await store.getVoucher(codeId)
    if (!voucher) throw new PayvoraError('VOUCHER_NOT_FOUND')
    await store.updateVoucher(codeId, { disabledAt: voucher.disabledAt ?? host.config.now().toISOString() })
    await store.audit({ action: 'voucher_code_disabled', actorType: 'admin', payload: { codeId, batchId: voucher.batchId } })
    return presentCode((await store.getVoucher(codeId)) ?? voucher)
  })
}

async function extendExpiry(host: ModuleHost, batchId: string, newExpiresAt: string) {
  const expiresAt = parseTime(newExpiresAt, 'expiresAt')
  const store = await host.use()
  return host.withEvents(() => store.transaction(async () => {
    const batch = await store.getVoucherBatch(batchId)
    if (!batch) throw new PayvoraError('VOUCHER_NOT_FOUND')
    if (batch.revokedAt) throw new PayvoraError('VOUCHER_REVOKED')
    const updated = await store.updateVoucherBatch(batchId, { expiresAt })
    const redemptions = await store.listVoucherRedemptions(batchId)
    for (const redemption of redemptions) {
      if (!openGrant(redemption) || !redemption.lotId) continue
      const lot = (await store.listCreditLots(redemption.accountId)).find((item) => item.id === redemption.lotId)
      if (!lot || lot.remainingAmount <= 0) continue
      await store.updateCreditLot(lot.id, { expiresAt })
    }
    await store.audit({ action: 'voucher_expiry_extended', actorType: 'admin', payload: { batchId, expiresAt } })
    return presentBatch(updated ?? batch)
  }))
}

async function topUpBatch(host: ModuleHost, batchId: string, additionalCredits: number, applyRetroactively: boolean) {
  if (!Number.isSafeInteger(additionalCredits) || additionalCredits <= 0) throw new PayvoraError('INVALID_AMOUNT', { amount: additionalCredits })
  const store = await host.use()
  return host.withEvents(() => store.transaction(async () => {
    const batch = await store.getVoucherBatch(batchId)
    if (!batch) throw new PayvoraError('VOUCHER_NOT_FOUND')
    if (batch.revokedAt) throw new PayvoraError('VOUCHER_REVOKED')
    const creditsAmount = batch.creditsAmount + additionalCredits
    const updated = await store.updateVoucherBatch(batchId, { creditsAmount })
    let toppedUp = 0
    if (applyRetroactively) {
      const nowValue = host.config.now().toISOString()
      for (const redemption of await store.listVoucherRedemptions(batchId)) {
        if (!openGrant(redemption) || !redemption.lotId) continue
        const lot = (await store.listCreditLots(redemption.accountId)).find((item) => item.id === redemption.lotId)
        if (!lot || (lot.expiresAt && lot.expiresAt <= nowValue)) continue
        const key = `voucher-topup:${redemption.id}:${creditsAmount}`
        if (await store.getLedger(key)) continue
        await store.updateCreditLot(lot.id, { remainingAmount: lot.remainingAmount + additionalCredits, initialAmount: lot.initialAmount + additionalCredits })
        await store.updateVoucherRedemption(redemption.id, { creditsGranted: redemption.creditsGranted + additionalCredits })
        const balanceAfter = await store.refreshCreditBalance(redemption.accountId, nowValue)
        await store.insertLedger({
          accountId: redemption.accountId,
          kind: 'grant',
          amount: additionalCredits,
          balanceAfter,
          idempotencyKey: key,
          reason: 'voucher_top_up',
          metadata: { batchId, redemptionId: redemption.id, lotId: lot.id, bucket: 'promo' },
        })
        await host.recordEvent({
          type: 'credit.granted',
          accountId: redemption.accountId,
          correlationId: key,
          data: { amount: additionalCredits, balanceAfter, reason: 'voucher_top_up', idempotencyKey: key },
        })
        toppedUp += 1
      }
    }
    await store.audit({ action: 'voucher_batch_topped_up', actorType: 'admin', payload: { batchId, additionalCredits, applyRetroactively, toppedUp } })
    return { batch: presentBatch(updated ?? batch), additionalCredits, toppedUp }
  }))
}

async function revokeBatch(host: ModuleHost, batchId: string) {
  const store = await host.use()
  return host.withEvents(() => store.transaction(async () => {
    const batch = await store.getVoucherBatch(batchId)
    if (!batch) throw new PayvoraError('VOUCHER_NOT_FOUND')
    const now = host.config.now().toISOString()
    if (!batch.revokedAt) await store.updateVoucherBatch(batchId, { revokedAt: now })
    let clawedBack = 0
    for (const voucher of await store.listVouchers(batchId)) {
      if (!voucher.revokedAt) await store.updateVoucher(voucher.id, { revokedAt: now })
      clawedBack += await clawVoucher(host, voucher, now)
    }
    await store.audit({ action: 'voucher_batch_revoked', actorType: 'admin', payload: { batchId, clawedBack } })
    return { batchId, clawedBack }
  }))
}

async function revokeCode(host: ModuleHost, codeId: string) {
  const store = await host.use()
  return host.withEvents(() => store.transaction(async () => {
    const voucher = await store.getVoucher(codeId)
    if (!voucher) throw new PayvoraError('VOUCHER_NOT_FOUND')
    const now = host.config.now().toISOString()
    if (!voucher.revokedAt) await store.updateVoucher(voucher.id, { revokedAt: now })
    const clawedBack = await clawVoucher(host, voucher, now)
    await store.audit({ action: 'voucher_code_revoked', actorType: 'admin', payload: { codeId, batchId: voucher.batchId, clawedBack } })
    return { codeId, batchId: voucher.batchId, clawedBack }
  }))
}

async function clawVoucher(host: ModuleHost, voucher: VoucherRow, nowValue: string): Promise<number> {
  const store = await host.use()
  let clawedBack = 0
  for (const redemption of await store.listVoucherRedemptionsForCode(voucher.id)) {
    if (redemption.revokedAt || redemption.endedAt) continue
    const removed = await removeUnspent(host, redemption, 'voucher_revoked', nowValue)
    await store.updateVoucherRedemption(redemption.id, { revokedAt: nowValue })
    await host.recordEvent({
      type: 'voucher.revoked',
      accountId: redemption.accountId,
      correlationId: `voucher-revoked:${redemption.id}`,
      data: { batchId: redemption.batchId, code: voucher.code, accountId: redemption.accountId, redemptionId: redemption.id, creditsRemoved: removed },
    })
    clawedBack += removed
  }
  return clawedBack
}

async function redeem(host: ModuleHost, input: { accountId: string; code: string; recipientHint?: string | null; idempotencyKey: string }) {
  if (!input.accountId) throw new PayvoraError('INVALID_INPUT', { field: 'accountId' })
  if (!input.idempotencyKey) throw new PayvoraError('INVALID_INPUT', { field: 'idempotencyKey' })
  const code = normalizeCode(input.code)
  const store = await host.use()
  return host.withEvents(() => store.transaction(async () => {
    const prior = await store.getLedger(input.idempotencyKey)
    if (prior) {
      const redemptionId = typeof prior.metadata?.redemptionId === 'string' ? prior.metadata.redemptionId : null
      const existing = redemptionId ? await store.getVoucherRedemption(redemptionId) : null
      if (!existing || existing.accountId !== input.accountId || prior.reason !== 'voucher_redeemed') throw new PayvoraError('INVALID_INPUT', { field: 'idempotencyKey' })
      const voucher = await store.getVoucher(existing.voucherId)
      const batch = await store.getVoucherBatch(existing.batchId)
      return presentRedemption(existing, voucher?.code ?? code, batch?.expiresAt ?? null, true)
    }
    const voucher = await store.getVoucherByCode(code)
    if (!voucher) throw new PayvoraError('VOUCHER_NOT_FOUND')
    const batch = await store.getVoucherBatch(voucher.batchId)
    if (!batch) throw new PayvoraError('VOUCHER_NOT_FOUND')
    const now = host.config.now()
    const nowValue = now.toISOString()
    if (batch.revokedAt || voucher.revokedAt) throw new PayvoraError('VOUCHER_REVOKED')
    if (batch.disabledAt || voucher.disabledAt) throw new PayvoraError('VOUCHER_DISABLED')
    if (batch.expiresAt && batch.expiresAt <= nowValue) throw new PayvoraError('VOUCHER_EXPIRED')
    if (!hintMatches(voucher.recipientHint, input.recipientHint)) throw new PayvoraError('VOUCHER_RECIPIENT_MISMATCH')
    const duplicate = await store.getVoucherRedemptionForAccount(batch.id, input.accountId)
    if (duplicate) throw new PayvoraError('VOUCHER_ALREADY_REDEEMED')
    const account = await store.ensureAccount(input.accountId)
    await store.lockAccount(account.accountId)
    const current = (await store.getAccount(account.accountId)) ?? account
    if (current.blockedAt) throw new PayvoraError('ACCOUNT_BLOCKED')
    const claimed = await store.claimVoucherSlot(voucher.id)
    if (!claimed) throw new PayvoraError('VOUCHER_EXHAUSTED')
    const existingLots = await store.listCreditLots(current.accountId)
    if (!existingLots.length && current.creditsBalance > 0) {
      await store.insertCreditLot({ accountId: current.accountId, bucket: 'plan', amount: current.creditsBalance, sourceType: 'backfill', sourceId: nowValue })
    }
    const redemptionId = createId('vrd')
    let netCredits = batch.creditsAmount
    if (current.creditDebt > 0) {
      const repaid = Math.min(current.creditDebt, batch.creditsAmount)
      const debtAfter = current.creditDebt - repaid
      netCredits = batch.creditsAmount - repaid
      await store.updateAccount(current.accountId, { creditDebt: debtAfter })
      const debtBalance = await store.refreshCreditBalance(current.accountId, nowValue)
      await store.insertLedger({
        accountId: current.accountId,
        kind: 'debt_repaid',
        amount: repaid,
        balanceAfter: debtBalance,
        idempotencyKey: `${input.idempotencyKey}:repay`,
        reason: 'debt_repaid',
        metadata: { sourceKey: input.idempotencyKey, batchId: batch.id, redemptionId },
      })
      await host.recordEvent({
        type: 'credit.debt_repaid',
        accountId: current.accountId,
        correlationId: `${input.idempotencyKey}:repay`,
        data: { amount: repaid, debtAfter, balanceAfter: debtBalance, idempotencyKey: `${input.idempotencyKey}:repay` },
      })
    }
    const lot = netCredits > 0
      ? await store.insertCreditLot({
        accountId: current.accountId,
        bucket: 'promo',
        amount: netCredits,
        expiresAt: batch.expiresAt,
        sourceType: 'voucher',
        sourceId: redemptionId,
      })
      : null
    const redemption = await store.insertVoucherRedemption({
      id: redemptionId,
      voucherId: voucher.id,
      batchId: batch.id,
      accountId: current.accountId,
      lotId: lot?.id ?? null,
      creditsGranted: netCredits,
    })
    const balanceAfter = await store.refreshCreditBalance(current.accountId, nowValue)
    await store.insertLedger({
      accountId: current.accountId,
      kind: 'grant',
      amount: netCredits,
      balanceAfter,
      idempotencyKey: input.idempotencyKey,
      reason: 'voucher_redeemed',
      metadata: { batchId: batch.id, redemptionId, lotId: lot?.id ?? null, bucket: 'promo', code: voucher.code },
    })
    if (netCredits > 0) {
      await host.recordEvent({
        type: 'credit.granted',
        accountId: current.accountId,
        correlationId: input.idempotencyKey,
        data: { amount: netCredits, balanceAfter, reason: 'voucher_redeemed', idempotencyKey: input.idempotencyKey },
      })
    }
    await host.recordEvent({
      type: 'voucher.redeemed',
      accountId: current.accountId,
      correlationId: redemptionId,
      data: { batchId: batch.id, code: voucher.code, accountId: current.accountId, redemptionId, creditsGranted: netCredits, lotId: lot?.id ?? '' },
    })
    await emitThresholds(host, batch, current.accountId)
    await store.audit({ accountId: current.accountId, action: 'voucher_redeemed', payload: { batchId: batch.id, codeId: voucher.id, redemptionId, creditsGranted: batch.creditsAmount } })
    return presentRedemption(redemption, voucher.code, batch.expiresAt, false)
  }))
}

async function emitThresholds(host: ModuleHost, batch: VoucherBatchRow, accountId: string) {
  const store = await host.use()
  const usage = await store.voucherBatchUsage(batch.id)
  if (usage.capacity <= 0) return
  const crossed = new Set(readThresholds(batch.metadata))
  const next = [...crossed]
  for (const threshold of THRESHOLDS) {
    if (crossed.has(threshold)) continue
    if (usage.redeemed * 100 < usage.capacity * threshold) continue
    next.push(threshold)
    await host.recordEvent({
      type: 'voucher.batch_threshold_crossed',
      accountId,
      correlationId: `${batch.id}:${threshold}`,
      data: { batchId: batch.id, threshold, redeemed: usage.redeemed, capacity: usage.capacity },
    })
  }
  if (next.length === crossed.size) return
  await store.updateVoucherBatch(batch.id, { metadata: { ...(batch.metadata ?? {}), _crossedThresholds: next } })
}

async function expireDue(host: ModuleHost): Promise<{ expired: number }> {
  const store = await host.use()
  const nowValue = host.config.now().toISOString()
  const due = await store.listDueVoucherRedemptions(nowValue)
  let expired = 0
  for (const redemption of due) {
    const ended = await host.withLock(`voucher-batch:${redemption.batchId}`, () => endExpired(host, redemption.id, nowValue))
    if (ended) expired += 1
  }
  return { expired }
}

async function endExpired(host: ModuleHost, redemptionId: string, nowValue: string): Promise<boolean> {
  const store = await host.use()
  return host.withEvents(() => store.transaction(async () => {
    const redemption = await store.getVoucherRedemption(redemptionId)
    if (!redemption || redemption.endedAt || redemption.revokedAt) return false
    const batch = await store.getVoucherBatch(redemption.batchId)
    if (!batch?.expiresAt || batch.expiresAt > nowValue || batch.revokedAt) return false
    const voucher = await store.getVoucher(redemption.voucherId)
    const removed = await removeUnspent(host, redemption, 'voucher_expired', nowValue)
    await store.updateVoucherRedemption(redemption.id, { endedAt: nowValue })
    await host.recordEvent({
      type: 'voucher.expired',
      accountId: redemption.accountId,
      correlationId: `voucher-expired:${redemption.id}`,
      data: { batchId: redemption.batchId, code: voucher?.code ?? null, accountId: redemption.accountId, redemptionId: redemption.id, creditsRemoved: removed },
    })
    return true
  }))
}

async function removeUnspent(host: ModuleHost, redemption: VoucherRedemptionRow, reason: 'voucher_expired' | 'voucher_revoked', nowValue: string): Promise<number> {
  const store = await host.use()
  const key = `${reason}:${redemption.id}`
  if (await store.getLedger(key) || await store.getLedger(`${key}:debt`)) return 0
  await store.lockAccount(redemption.accountId)
  const lot = redemption.lotId ? (await store.listCreditLots(redemption.accountId)).find((item) => item.id === redemption.lotId) : null
  const amount = lot && lot.remainingAmount > 0 ? lot.remainingAmount : 0
  if (lot && amount > 0) await store.updateCreditLot(lot.id, { remainingAmount: 0 })
  const target = lot ? lot.initialAmount : redemption.creditsGranted
  const shortfall = reason === 'voucher_revoked' && host.config.allowNegativeCreditBalance ? Math.max(0, target - amount) : 0
  if (shortfall > 0) {
    await recordCreditDebt(store, host, {
      accountId: redemption.accountId,
      amount: shortfall,
      idempotencyKey: `${key}:debt`,
      reason: 'voucher_revoked',
      metadata: { batchId: redemption.batchId, redemptionId: redemption.id, lotId: redemption.lotId },
    })
  }
  const balanceAfter = await store.refreshCreditBalance(redemption.accountId, nowValue)
  if (amount <= 0) return 0
  await store.insertLedger({
    accountId: redemption.accountId,
    kind: reason === 'voucher_expired' ? 'expire' : 'voucher_revoked',
    amount,
    balanceAfter,
    idempotencyKey: key,
    reason,
    metadata: { batchId: redemption.batchId, redemptionId: redemption.id, lotId: redemption.lotId, bucket: 'promo' },
  })
  if (reason === 'voucher_expired') {
    await host.recordEvent({
      type: 'credit.expired',
      accountId: redemption.accountId,
      correlationId: key,
      data: { amount, balanceAfter, reason, idempotencyKey: key },
    })
  }
  return amount
}

function openGrant(redemption: VoucherRedemptionRow): boolean {
  return !redemption.endedAt && !redemption.revokedAt
}

function presentBatch(batch: VoucherBatchRow) {
  return {
    id: batch.id,
    name: batch.name,
    kind: batch.kind,
    creditsAmount: batch.creditsAmount,
    grantMode: batch.grantMode,
    expiresAt: batch.expiresAt,
    disabledAt: batch.disabledAt,
    revokedAt: batch.revokedAt,
    metadata: visibleMetadata(batch.metadata),
    createdAt: batch.createdAt,
    updatedAt: batch.updatedAt,
  }
}

function presentCode(voucher: VoucherRow) {
  return {
    id: voucher.id,
    batchId: voucher.batchId,
    code: voucher.code,
    maxRedemptions: voucher.maxRedemptions,
    redemptionCount: voucher.redemptionCount,
    recipientHint: voucher.recipientHint,
    disabledAt: voucher.disabledAt,
    revokedAt: voucher.revokedAt,
    createdAt: voucher.createdAt,
  }
}

function presentRedemption(redemption: VoucherRedemptionRow, code: string, expiresAt: string | null, replayed: boolean) {
  return {
    redemptionId: redemption.id,
    batchId: redemption.batchId,
    voucherId: redemption.voucherId,
    accountId: redemption.accountId,
    code,
    lotId: redemption.lotId,
    creditsGranted: redemption.creditsGranted,
    expiresAt,
    endedAt: redemption.endedAt,
    revokedAt: redemption.revokedAt,
    replayed,
  }
}

function visibleMetadata(metadata: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!metadata) return null
  const copy = { ...metadata }
  delete copy._crossedThresholds
  return Object.keys(copy).length ? copy : null
}

function readThresholds(metadata: Record<string, unknown> | null): number[] {
  const value = metadata?._crossedThresholds
  if (!Array.isArray(value)) return []
  return value.filter((item) => item === 50 || item === 80 || item === 100)
}

function hintMatches(expected: string | null, given: string | null | undefined): boolean {
  if (!expected) return true
  if (!given) return false
  const left = expected.trim()
  const right = given.trim()
  if (left === right) return true
  return left.includes('@') && right.includes('@') && left.toLowerCase() === right.toLowerCase()
}

function cleanHint(value: string | null | undefined): string | null {
  const hint = value?.trim()
  return hint ? hint : null
}

function normalizeCode(value: string): string {
  return value.trim().toUpperCase()
}

function parseTime(value: string, field: string): string {
  const parsed = Date.parse(value)
  if (!Number.isFinite(parsed)) throw new PayvoraError('INVALID_INPUT', { field })
  return new Date(parsed).toISOString()
}
