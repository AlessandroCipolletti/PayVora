import type { VoucherBatchSql, VoucherRedemptionSql, VoucherSql } from '../sql-rows.js'
import { createId } from '../../ids.js'
import { mapVoucherBatch, mapVoucher, mapVoucherRedemption } from '../mappers.js'
import type { StoreContext } from '../context.js'
import type { VoucherKind, VoucherGrantMode, VoucherBatchRow, VoucherRow, VoucherRedemptionRow } from '../rows.js'

export async function insertVoucherBatch(ctx: StoreContext, input: { name: string; kind: VoucherKind; creditsAmount: number; grantMode: VoucherGrantMode; expiresAt?: string | null; metadata?: Record<string, unknown> | null }): Promise<VoucherBatchRow> {
    const id = createId('vba')
    const ts = ctx.iso()
    await ctx.db.run(
      `INSERT INTO payvora_voucher_batches (id, name, kind, credits_amount, grant_mode, expires_at, metadata_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, input.name, input.kind, input.creditsAmount, input.grantMode, input.expiresAt ?? null, input.metadata ? JSON.stringify(input.metadata) : null, ts, ts],
    )
    return (await ctx.getVoucherBatch(id))!
  
}

export async function getVoucherBatch(ctx: StoreContext, id: string): Promise<VoucherBatchRow | null> {
    const row = await ctx.db.get<VoucherBatchSql>('SELECT * FROM payvora_voucher_batches WHERE id=?', [id])
    return row ? mapVoucherBatch(row) : null
  
}

export async function updateVoucherBatch(ctx: StoreContext, id: string, patch: { creditsAmount?: number; expiresAt?: string | null; disabledAt?: string | null; revokedAt?: string | null; metadata?: Record<string, unknown> | null }): Promise<VoucherBatchRow | null> {
    const current = await ctx.getVoucherBatch(id)
    if (!current) return null
    const ts = ctx.iso()
    await ctx.db.run(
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
    return ctx.getVoucherBatch(id)
  
}

export async function insertVoucher(ctx: StoreContext, input: { batchId: string; code: string; maxRedemptions: number; recipientHint?: string | null }): Promise<VoucherRow> {
    const id = createId('vch')
    await ctx.db.run(
      `INSERT INTO payvora_vouchers (id, batch_id, code, max_redemptions, redemption_count, recipient_hint, created_at) VALUES (?, ?, ?, ?, 0, ?, ?)`,
      [id, input.batchId, input.code, input.maxRedemptions, input.recipientHint ?? null, ctx.iso()],
    )
    return (await ctx.getVoucher(id))!
  
}

export async function getVoucher(ctx: StoreContext, id: string): Promise<VoucherRow | null> {
    const row = await ctx.db.get<VoucherSql>('SELECT * FROM payvora_vouchers WHERE id=?', [id])
    return row ? mapVoucher(row) : null
  
}

export async function getVoucherByCode(ctx: StoreContext, code: string): Promise<VoucherRow | null> {
    const row = await ctx.db.get<VoucherSql>('SELECT * FROM payvora_vouchers WHERE code=?', [code])
    return row ? mapVoucher(row) : null
  
}

export async function listVouchers(ctx: StoreContext, batchId: string): Promise<VoucherRow[]> {
    const rows = await ctx.db.all<VoucherSql>('SELECT * FROM payvora_vouchers WHERE batch_id=? ORDER BY created_at, id', [batchId])
    return rows.map(mapVoucher)
  
}

export async function updateVoucher(ctx: StoreContext, id: string, patch: { disabledAt?: string | null; revokedAt?: string | null }): Promise<void> {
    if (patch.disabledAt !== undefined) await ctx.db.run('UPDATE payvora_vouchers SET disabled_at=? WHERE id=?', [patch.disabledAt, id])
    if (patch.revokedAt !== undefined) await ctx.db.run('UPDATE payvora_vouchers SET revoked_at=? WHERE id=?', [patch.revokedAt, id])
  
}

export async function claimVoucherSlot(ctx: StoreContext, voucherId: string): Promise<boolean> {
    const result = await ctx.db.run(
      `UPDATE payvora_vouchers SET redemption_count = redemption_count + 1 WHERE id=? AND redemption_count < max_redemptions AND disabled_at IS NULL AND revoked_at IS NULL`,
      [voucherId],
    )
    return result.changes === 1
  
}

export async function voucherBatchUsage(ctx: StoreContext, batchId: string): Promise<{ capacity: number; redeemed: number }> {
    const row = await ctx.db.get<{ capacity: number | string | null; redeemed: number | string | null }>(
      'SELECT COALESCE(SUM(max_redemptions), 0) AS capacity, COALESCE(SUM(redemption_count), 0) AS redeemed FROM payvora_vouchers WHERE batch_id=?',
      [batchId],
    )
    return { capacity: Number(row?.capacity ?? 0), redeemed: Number(row?.redeemed ?? 0) }
  
}

export async function insertVoucherRedemption(ctx: StoreContext, input: { id: string; voucherId: string; batchId: string; accountId: string; lotId: string | null; creditsGranted: number }): Promise<VoucherRedemptionRow> {
    await ctx.db.run(
      `INSERT INTO payvora_voucher_redemptions (id, voucher_id, batch_id, account_id, lot_id, credits_granted, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [input.id, input.voucherId, input.batchId, input.accountId, input.lotId, input.creditsGranted, ctx.iso()],
    )
    return (await ctx.getVoucherRedemption(input.id))!
  
}

export async function getVoucherRedemption(ctx: StoreContext, id: string): Promise<VoucherRedemptionRow | null> {
    const row = await ctx.db.get<VoucherRedemptionSql>('SELECT * FROM payvora_voucher_redemptions WHERE id=?', [id])
    return row ? mapVoucherRedemption(row) : null
  
}

export async function getVoucherRedemptionForAccount(ctx: StoreContext, batchId: string, accountId: string): Promise<VoucherRedemptionRow | null> {
    const row = await ctx.db.get<VoucherRedemptionSql>('SELECT * FROM payvora_voucher_redemptions WHERE batch_id=? AND account_id=?', [batchId, accountId])
    return row ? mapVoucherRedemption(row) : null
  
}

export async function listVoucherRedemptions(ctx: StoreContext, batchId: string): Promise<VoucherRedemptionRow[]> {
    const rows = await ctx.db.all<VoucherRedemptionSql>('SELECT * FROM payvora_voucher_redemptions WHERE batch_id=? ORDER BY created_at, id', [batchId])
    return rows.map(mapVoucherRedemption)
  
}

export async function listVoucherRedemptionsForCode(ctx: StoreContext, voucherId: string): Promise<VoucherRedemptionRow[]> {
    const rows = await ctx.db.all<VoucherRedemptionSql>('SELECT * FROM payvora_voucher_redemptions WHERE voucher_id=? ORDER BY created_at, id', [voucherId])
    return rows.map(mapVoucherRedemption)
  
}

export async function listDueVoucherRedemptions(ctx: StoreContext, nowIsoValue: string): Promise<VoucherRedemptionRow[]> {
    const rows = await ctx.db.all<VoucherRedemptionSql>(
      `SELECT r.* FROM payvora_voucher_redemptions r
       JOIN payvora_voucher_batches b ON b.id = r.batch_id
       WHERE r.ended_at IS NULL AND r.revoked_at IS NULL AND b.revoked_at IS NULL
         AND b.expires_at IS NOT NULL AND b.expires_at <= ?
       ORDER BY r.created_at, r.id`,
      [nowIsoValue],
    )
    return rows.map(mapVoucherRedemption)
  
}

export async function updateVoucherRedemption(ctx: StoreContext, id: string, patch: { endedAt?: string | null; revokedAt?: string | null; creditsGranted?: number }): Promise<void> {
    if (patch.endedAt !== undefined) await ctx.db.run('UPDATE payvora_voucher_redemptions SET ended_at=? WHERE id=?', [patch.endedAt, id])
    if (patch.revokedAt !== undefined) await ctx.db.run('UPDATE payvora_voucher_redemptions SET revoked_at=? WHERE id=?', [patch.revokedAt, id])
    if (patch.creditsGranted !== undefined) await ctx.db.run('UPDATE payvora_voucher_redemptions SET credits_granted=? WHERE id=?', [patch.creditsGranted, id])
  
}
