import { createId } from '../../ids.js'
import { page, mapPayment, clampLimit, decodeCursor, likeTerm } from '../mappers.js'
import type { StoreContext } from '../context.js'
import type { ListQuery, Page } from '../rows.js'

export async function insertPayment(ctx: StoreContext, input: { accountId?: string | null; orderId?: string | null; type: string; amountCents: number; currency: string; providerObjectId?: string | null; metadata?: Record<string, unknown>; planId?: string | null; packageId?: string | null; oneTimePriceId?: string | null; channel?: string | null; subtotalMinor?: number | null; discountMinor?: number | null; taxMinor?: number | null; totalMinor?: number | null; taxBehavior?: string | null; taxStatus?: string | null; taxEstimated?: boolean }): Promise<void> {
    if (input.providerObjectId) {
      const existing = await ctx.db.get('SELECT id FROM payvora_payment_logs WHERE provider_object_id=? AND type=?', [input.providerObjectId, input.type])
      if (existing) return
    }
    const createdAt = ctx.iso()
    const reported = input.amountCents > 0 ? ctx.reportAmount?.(input.currency, input.amountCents, createdAt) ?? null : null
    const reportedTotal = input.totalMinor != null && input.totalMinor >= 0 ? ctx.reportAmount?.(input.currency, input.totalMinor, createdAt) ?? null : null
    const reportedTax = input.taxMinor != null && input.taxMinor >= 0 ? ctx.reportAmount?.(input.currency, input.taxMinor, createdAt) ?? null : null
    await ctx.db.run(
      `INSERT INTO payvora_payment_logs (id, account_id, order_id, type, amount_cents, currency, provider_object_id, metadata_json, plan_id, package_id, one_time_price_id, channel, refunded_amount_cents, disputed_amount_cents, reporting_currency, reporting_amount_cents, subtotal_minor, discount_minor, tax_minor, total_minor, tax_behavior, tax_status, tax_estimated, reporting_total_cents, reporting_tax_cents, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [createId('pay'), input.accountId ?? null, input.orderId ?? null, input.type, input.amountCents, input.currency, input.providerObjectId ?? null, input.metadata ? JSON.stringify(input.metadata) : null, input.planId ?? null, input.packageId ?? null, input.oneTimePriceId ?? null, input.channel ?? null, reported?.currency ?? null, reported?.amountCents ?? null, input.subtotalMinor ?? null, input.discountMinor ?? null, input.taxMinor ?? null, input.totalMinor ?? null, input.taxBehavior ?? null, input.taxStatus ?? null, input.taxStatus ? (input.taxEstimated ? 1 : 0) : null, reportedTotal?.amountCents ?? null, reportedTax?.amountCents ?? null, createdAt],
    )
  
}

export async function getPayment(ctx: StoreContext, id: string): Promise<any | null> {
    const row = await ctx.db.get<any>('SELECT * FROM payvora_payment_logs WHERE id=?', [id])
    return row ? mapPayment(row) : null
  
}

export async function findPaymentByProvider(ctx: StoreContext, providerObjectId: string): Promise<any | null> {
    const row = await ctx.db.get<any>(`SELECT * FROM payvora_payment_logs WHERE provider_object_id=? AND type <> 'refund' ORDER BY created_at DESC LIMIT 1`, [providerObjectId])
    return row ? mapPayment(row) : null
  
}

export async function listPaymentsForOrder(ctx: StoreContext, orderId: string): Promise<any[]> {
    const rows = await ctx.db.all<any>(`SELECT * FROM payvora_payment_logs WHERE order_id=? AND type <> 'refund' AND amount_cents > 0 ORDER BY created_at ASC`, [orderId])
    return rows.map(mapPayment)
  
}

export async function setPaymentRefunded(ctx: StoreContext, id: string, refundedAmountCents: number): Promise<void> {
    const current = await ctx.getPayment(id)
    if (!current) return
    const next = Math.max(0, Math.min(current.amountCents, refundedAmountCents))
    const reported = ctx.reportAmount?.(current.currency, next, current.createdAt) ?? null
    await ctx.db.run('UPDATE payvora_payment_logs SET refunded_amount_cents=?, reporting_refunded_cents=? WHERE id=?', [next, reported?.amountCents ?? null, id])
  
}

export async function setPaymentDispute(ctx: StoreContext, id: string, input: { status: string; disputedAmountCents: number }): Promise<void> {
    const current = await ctx.getPayment(id)
    if (!current) return
    const reported = ctx.reportAmount?.(current.currency, input.disputedAmountCents, current.createdAt) ?? null
    await ctx.db.run('UPDATE payvora_payment_logs SET dispute_status=?, disputed_amount_cents=?, reporting_disputed_cents=? WHERE id=?', [input.status, input.disputedAmountCents, reported?.amountCents ?? null, id])
  
}

export async function listPayments(ctx: StoreContext, query: ListQuery = {}): Promise<Page<any>> {
    const limit = clampLimit(query.limit)
    const cursor = decodeCursor(query.cursor)
    const q = likeTerm(query.q)
    const rows = await ctx.db.all<any>(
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

export async function countUntaxedPayments(ctx: StoreContext, sinceIso: string): Promise<number> {
  const row = await ctx.db.get<{ n?: number | string }>('SELECT COUNT(*) AS n FROM payvora_payment_logs WHERE tax_status=? AND type<>? AND created_at>=?', ['untaxed', 'refund', sinceIso])
  return Number(row?.n ?? 0)
}
