import type { DripSql, LedgerSql, LotSql, ReservationSql } from '../sql-rows.js'
import { createId } from '../../ids.js'
import { page, mapLot, mapReservation, clampLimit, decodeCursor, mapCreditDrip } from '../mappers.js'
import type { StoreContext } from '../context.js'
import type { CreditBucket, CreditLotRow, CreditDripRow, CreditReservationAllocation, CreditReservationStatus, CreditReservationRow, Page, LedgerRow } from '../rows.js'

export async function listCreditLots(ctx: StoreContext, accountId: string): Promise<CreditLotRow[]> {
    const rows = await ctx.db.all<LotSql>('SELECT * FROM payvora_credit_lots WHERE account_id=? ORDER BY created_at, id', [accountId])
    return rows.map(mapLot)
  
}

export async function insertCreditLot(ctx: StoreContext, input: { accountId: string; bucket: CreditBucket; amount: number; expiresAt?: string | null; frozen?: boolean; sourceType?: string | null; sourceId?: string | null }): Promise<CreditLotRow> {
    const id = createId('lot')
    const ts = ctx.iso()
    await ctx.db.run(
      `INSERT INTO payvora_credit_lots (id, account_id, bucket, initial_amount, remaining_amount, expires_at, frozen, source_type, source_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, input.accountId, input.bucket, input.amount, input.amount, input.expiresAt ?? null, input.frozen ? 1 : 0, input.sourceType ?? null, input.sourceId ?? null, ts, ts],
    )
    return (await ctx.listCreditLots(input.accountId)).find((lot) => lot.id === id)!
  
}

export async function updateCreditLot(ctx: StoreContext, id: string, patch: { remainingAmount?: number; frozen?: boolean; expiresAt?: string | null; initialAmount?: number }): Promise<void> {
    const ts = ctx.iso()
    if (patch.remainingAmount !== undefined) await ctx.db.run('UPDATE payvora_credit_lots SET remaining_amount=?, updated_at=? WHERE id=?', [patch.remainingAmount, ts, id])
    if (patch.frozen !== undefined) await ctx.db.run('UPDATE payvora_credit_lots SET frozen=?, updated_at=? WHERE id=?', [patch.frozen ? 1 : 0, ts, id])
    if (patch.initialAmount !== undefined) await ctx.db.run('UPDATE payvora_credit_lots SET initial_amount=?, updated_at=? WHERE id=?', [patch.initialAmount, ts, id])
    if (patch.expiresAt !== undefined) await ctx.db.run('UPDATE payvora_credit_lots SET expires_at=?, updated_at=? WHERE id=?', [patch.expiresAt, ts, id])
  
}

export async function unfreezeCreditLots(ctx: StoreContext, accountId: string): Promise<void> {
    await ctx.db.run('UPDATE payvora_credit_lots SET frozen=0, updated_at=? WHERE account_id=? AND frozen=1', [ctx.iso(), accountId])
  
}

export async function refreshCreditBalance(ctx: StoreContext, accountId: string, nowIsoValue: string): Promise<number> {
    const lots = await ctx.listCreditLots(accountId)
    const available = lots.reduce((sum, lot) => sum + (lot.frozen || lot.remainingAmount <= 0 || (lot.expiresAt && lot.expiresAt <= nowIsoValue) ? 0 : lot.remainingAmount), 0)
    await ctx.updateAccount(accountId, { creditsBalance: available })
    return available
  
}

export async function sumDebitsSince(ctx: StoreContext, accountId: string, fromIso: string): Promise<number> {
    const row = await ctx.db.get<{ total: number | string | null }>("SELECT COALESCE(SUM(amount), 0) AS total FROM payvora_credit_ledger WHERE account_id=? AND kind IN ('debit', 'metered_debit', 'capture') AND created_at>=?", [accountId, fromIso])
    return Number(row?.total ?? 0)
  
}

export async function insertCreditMilestone(ctx: StoreContext, accountId: string, periodEnd: string, thresholdPercent: number, crossedAt: string): Promise<boolean> {
    try {
      await ctx.db.run(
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

export async function listDueCreditLots(ctx: StoreContext, nowIsoValue: string): Promise<CreditLotRow[]> {
    const rows = await ctx.db.all<LotSql>(
      'SELECT * FROM payvora_credit_lots WHERE remaining_amount > 0 AND frozen = 0 AND expires_at IS NOT NULL AND expires_at <= ? ORDER BY expires_at, id',
      [nowIsoValue],
    )
    return rows.map(mapLot)
  
}

export async function listLedger(ctx: StoreContext, query: { accountId: string; kind?: string; bucket?: string; from?: string; to?: string; sourceType?: string; cursor?: string; limit?: number }): Promise<Page<LedgerRow>> {
    const limit = clampLimit(query.limit)
    const cursor = decodeCursor(query.cursor)
    const where: string[] = ['account_id = ?']
    const params: unknown[] = [query.accountId]
    if (query.kind != null) {
      where.push('kind = ?')
      params.push(query.kind)
    }
    if (query.bucket != null) {
      where.push(`COALESCE(metadata_json, '') LIKE ?`)
      params.push(`%"${query.bucket}"%`)
    }
    if (query.sourceType != null) {
      where.push(`COALESCE(metadata_json, '') LIKE ?`)
      params.push(`%"sourceType":"${query.sourceType}"%`)
    }
    if (query.from != null) {
      where.push('created_at >= ?')
      params.push(query.from)
    }
    if (query.to != null) {
      where.push('created_at <= ?')
      params.push(query.to)
    }
    if (cursor) {
      where.push('(created_at < ? OR (created_at = ? AND id < ?))')
      params.push(cursor.createdAt, cursor.createdAt, cursor.id)
    }
    params.push(limit + 1)
    const rows = await ctx.db.all<LedgerSql>(
      `SELECT * FROM payvora_credit_ledger
       WHERE ${where.join(' AND ')}
       ORDER BY created_at DESC, id DESC
       LIMIT ?`,
      params,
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

export async function getLedger(ctx: StoreContext, idempotencyKey: string): Promise<LedgerRow | null> {
    const row = await ctx.db.get<LedgerSql>('SELECT * FROM payvora_credit_ledger WHERE idempotency_key=?', [idempotencyKey])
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

export async function insertLedger(ctx: StoreContext, input: { accountId: string; kind: string; amount: number; balanceAfter: number; idempotencyKey: string; reason?: string; metadata?: Record<string, unknown> }): Promise<LedgerRow> {
    const id = createId('led')
    const createdAt = ctx.iso()
    await ctx.db.run(
      `INSERT INTO payvora_credit_ledger (id, account_id, kind, amount, balance_after, idempotency_key, reason, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, input.accountId, input.kind, input.amount, input.balanceAfter, input.idempotencyKey, input.reason ?? null, input.metadata ? JSON.stringify(input.metadata) : null, createdAt],
    )
    return (await ctx.getLedger(input.idempotencyKey))!
  
}

export async function addMeteredOverage(ctx: StoreContext, accountId: string, amount: number): Promise<void> {
    await ctx.db.run('UPDATE payvora_accounts SET metered_overage_credits = metered_overage_credits + ?, updated_at=? WHERE account_id=?', [amount, ctx.iso(), accountId])
  
}

export async function insertCreditReservation(ctx: StoreContext, input: { accountId: string; amount: number; reason?: string | null; idempotencyKey: string; allocations: CreditReservationAllocation[]; expiresAt?: string | null; metadata?: Record<string, unknown> | null }): Promise<CreditReservationRow> {
    const id = createId('rsv')
    const ts = ctx.iso()
    await ctx.db.run(
      `INSERT INTO payvora_credit_reservations (id, account_id, amount, captured_amount, status, reason, idempotency_key, allocations_json, expires_at, metadata_json, created_at, updated_at) VALUES (?, ?, ?, 0, 'held', ?, ?, ?, ?, ?, ?, ?)`,
      [id, input.accountId, input.amount, input.reason ?? null, input.idempotencyKey, JSON.stringify(input.allocations), input.expiresAt ?? null, input.metadata ? JSON.stringify(input.metadata) : null, ts, ts],
    )
    return (await ctx.getCreditReservation(id))!
  
}

export async function getCreditReservation(ctx: StoreContext, id: string): Promise<CreditReservationRow | null> {
    const row = await ctx.db.get<ReservationSql>('SELECT * FROM payvora_credit_reservations WHERE id=?', [id])
    return row ? mapReservation(row) : null
  
}

export async function getCreditReservationByKey(ctx: StoreContext, idempotencyKey: string): Promise<CreditReservationRow | null> {
    const row = await ctx.db.get<ReservationSql>('SELECT * FROM payvora_credit_reservations WHERE idempotency_key=?', [idempotencyKey])
    return row ? mapReservation(row) : null
  
}

export async function listDueCreditReservations(ctx: StoreContext, nowIsoValue: string): Promise<CreditReservationRow[]> {
    const rows = await ctx.db.all<ReservationSql>(
      `SELECT * FROM payvora_credit_reservations WHERE status='held' AND expires_at IS NOT NULL AND expires_at <= ? ORDER BY expires_at, id`,
      [nowIsoValue],
    )
    return rows.map(mapReservation)
  
}

export async function sumHeldReservations(ctx: StoreContext, accountId: string): Promise<number> {
    const row = await ctx.db.get<{ total: number | string | null }>("SELECT COALESCE(SUM(amount), 0) AS total FROM payvora_credit_reservations WHERE account_id=? AND status='held'", [accountId])
    return Number(row?.total ?? 0)
  
}

export async function updateCreditReservation(ctx: StoreContext, id: string, patch: { status?: CreditReservationStatus; capturedAmount?: number; settledAt?: string | null; allocations?: CreditReservationAllocation[] }): Promise<void> {
    const current = await ctx.getCreditReservation(id)
    if (!current) return
    await ctx.db.run(
      `UPDATE payvora_credit_reservations SET status=?, captured_amount=?, settled_at=?, allocations_json=?, updated_at=? WHERE id=?`,
      [
        patch.status ?? current.status,
        patch.capturedAmount ?? current.capturedAmount,
        patch.settledAt !== undefined ? patch.settledAt : current.settledAt,
        JSON.stringify(patch.allocations ?? current.allocations),
        ctx.iso(),
        id,
      ],
    )
  
}

export async function insertCreditDrip(ctx: StoreContext, input: Omit<CreditDripRow, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): Promise<CreditDripRow> {
    const id = input.id ?? createId('drip')
    const now = ctx.iso()
    await ctx.db.run(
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
    return (await ctx.getCreditDrip(id))!
  
}

export async function getCreditDrip(ctx: StoreContext, id: string): Promise<CreditDripRow | null> {
    const row = await ctx.db.get<DripSql>('SELECT * FROM payvora_credit_drips WHERE id=?', [id])
    return row ? mapCreditDrip(row) : null
  
}

export async function getActiveCreditDrip(ctx: StoreContext, accountId: string): Promise<CreditDripRow | null> {
    const row = await ctx.db.get<DripSql>("SELECT * FROM payvora_credit_drips WHERE account_id=? AND status='active' ORDER BY created_at DESC LIMIT 1", [accountId])
    return row ? mapCreditDrip(row) : null
  
}

export async function listDueCreditDrips(ctx: StoreContext, nowIsoValue: string): Promise<CreditDripRow[]> {
    const rows = await ctx.db.all<DripSql>(
      `SELECT * FROM payvora_credit_drips WHERE status='active' AND drips_issued < total_drips AND next_drip_at <= ? ORDER BY next_drip_at, id`,
      [nowIsoValue],
    )
    return rows.map(mapCreditDrip)
  
}

export async function updateCreditDrip(ctx: StoreContext, id: string, patch: Partial<Pick<CreditDripRow, 'dripsIssued' | 'nextDripAt' | 'status' | 'periodEnd' | 'creditsPerDrip'>>): Promise<CreditDripRow | null> {
    const current = await ctx.getCreditDrip(id)
    if (!current) return null
    await ctx.db.run(
      `UPDATE payvora_credit_drips SET drips_issued=?, next_drip_at=?, status=?, period_end=?, credits_per_drip=?, updated_at=? WHERE id=?`,
      [patch.dripsIssued ?? current.dripsIssued, patch.nextDripAt ?? current.nextDripAt, patch.status ?? current.status, patch.periodEnd !== undefined ? patch.periodEnd : current.periodEnd, patch.creditsPerDrip ?? current.creditsPerDrip, ctx.iso(), id],
    )
    return ctx.getCreditDrip(id)
  
}

export async function cancelAccountCreditDrips(ctx: StoreContext, accountId: string): Promise<number> {
    const rows = await ctx.db.all<{ id: string }>("SELECT id FROM payvora_credit_drips WHERE account_id=? AND status='active'", [accountId])
    if (!rows.length) return 0
    await ctx.db.run("UPDATE payvora_credit_drips SET status='canceled', updated_at=? WHERE account_id=? AND status='active'", [ctx.iso(), accountId])
    return rows.length
  
}
