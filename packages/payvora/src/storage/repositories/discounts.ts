import type { CountSql, DiscountSql, RedemptionSql } from '../sql-rows.js'
import { createId } from '../../ids.js'
import { page, mapRedemption, clampLimit, decodeCursor, likeTerm, mapDiscount } from '../mappers.js'
import type { StoreContext } from '../context.js'
import type { DiscountRedemptionRow, DiscountRow, DiscountWrite, ListQuery, Page, RedemptionWrite } from '../rows.js'

export async function upsertDiscount(ctx: StoreContext, input: DiscountWrite): Promise<DiscountRow | null> {
    const existing = await ctx.getDiscountByCode(input.code)
    const ts = ctx.iso()
    if (!existing) {
      const id = createId('dsc')
      await ctx.db.run(
        `INSERT INTO payvora_discount_codes (id, code, kind, usage_mode, percent_off, amount_off_cents, currency, is_active, expires_at, max_redemptions, applies_to_subscription, applies_to_credit_package, restricted_plan_id, duration, duration_in_months, restricted_plan_ids_json, policy, applies_to_one_time, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, input.code, input.kind, input.usageMode, input.percentOff ?? null, input.amountOffCents ?? null, input.currency ?? null, input.isActive === false ? 0 : 1, input.expiresAt ?? null, input.maxRedemptions ?? null, input.appliesToSubscription === false ? 0 : 1, input.appliesToCreditPackage === false ? 0 : 1, input.restrictedPlanId ?? null, input.duration ?? 'once', input.durationInMonths ?? null, input.restrictedPlanIds ? JSON.stringify(input.restrictedPlanIds) : null, input.policy ?? 'always', input.appliesToOneTime ? 1 : 0, ts, ts],
      )
    } else {
      await ctx.db.run(
        `UPDATE payvora_discount_codes SET kind=?, usage_mode=?, percent_off=?, amount_off_cents=?, currency=?, is_active=?, expires_at=?, max_redemptions=?, applies_to_subscription=?, applies_to_credit_package=?, restricted_plan_id=?, duration=?, duration_in_months=?, restricted_plan_ids_json=?, policy=?, applies_to_one_time=?, updated_at=? WHERE id=?`,
        [input.kind, input.usageMode, input.percentOff ?? null, input.amountOffCents ?? null, input.currency ?? null, input.isActive === false ? 0 : 1, input.expiresAt ?? null, input.maxRedemptions ?? null, input.appliesToSubscription === false ? 0 : 1, input.appliesToCreditPackage === false ? 0 : 1, input.restrictedPlanId ?? null, input.duration ?? existing.duration ?? 'once', input.durationInMonths ?? null, input.restrictedPlanIds ? JSON.stringify(input.restrictedPlanIds) : null, input.policy ?? existing.policy ?? 'always', input.appliesToOneTime ? 1 : 0, ts, existing.id],
      )
    }
    return ctx.getDiscountByCode(input.code)
  
}

export async function getDiscountByCode(ctx: StoreContext, code: string): Promise<DiscountRow | null> {
    const row = await ctx.db.get<DiscountSql>('SELECT * FROM payvora_discount_codes WHERE code=?', [code])
    return row ? mapDiscount(row) : null
  
}

export async function getDiscount(ctx: StoreContext, id: string): Promise<DiscountRow | null> {
    const row = await ctx.db.get<DiscountSql>('SELECT * FROM payvora_discount_codes WHERE id=?', [id])
    return row ? mapDiscount(row) : null
  
}

export async function listDiscounts(ctx: StoreContext): Promise<DiscountRow[]> {
    const rows = await ctx.db.all<DiscountSql>('SELECT * FROM payvora_discount_codes ORDER BY created_at DESC')
    return rows.map(mapDiscount)
  
}

export async function markDiscountStripe(ctx: StoreContext, id: string, couponId: string, promotionCodeId: string): Promise<void> {
    await ctx.db.run('UPDATE payvora_discount_codes SET stripe_coupon_id=?, stripe_promotion_code_id=?, updated_at=? WHERE id=?', [couponId, promotionCodeId, ctx.iso(), id])
  
}

export async function clearDiscountStripe(ctx: StoreContext, id: string): Promise<void> {
    await ctx.db.run('UPDATE payvora_discount_codes SET stripe_coupon_id=NULL, stripe_promotion_code_id=NULL, updated_at=? WHERE id=?', [ctx.iso(), id])
  
}

export async function deactivateDiscount(ctx: StoreContext, id: string): Promise<void> {
    await ctx.db.run('UPDATE payvora_discount_codes SET is_active=0, updated_at=? WHERE id=?', [ctx.iso(), id])
  
}

export async function redemptionCount(ctx: StoreContext, discountId: string, userId?: string): Promise<number> {
    const row = userId
      ? await ctx.db.get<CountSql>('SELECT COUNT(*) AS count FROM payvora_discount_redemptions WHERE discount_code_id=? AND user_id=?', [discountId, userId])
      : await ctx.db.get<CountSql>('SELECT COUNT(*) AS count FROM payvora_discount_redemptions WHERE discount_code_id=?', [discountId])
    return Number(row?.count ?? 0)
  
}

export async function insertRedemption(ctx: StoreContext, input: RedemptionWrite): Promise<void> {
    await ctx.db.run(
      `INSERT INTO payvora_discount_redemptions (id, discount_code_id, account_id, user_id, context, stripe_checkout_session_id, subtotal_cents, discount_amount_cents, amount_paid_cents, currency, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [createId('red'), input.discountCodeId, input.accountId, input.userId ?? null, input.context, input.sessionId, input.subtotalCents, input.discountAmountCents, input.amountPaidCents, input.currency, ctx.iso()],
    )
  
}

export async function redemptionBySession(ctx: StoreContext, sessionId: string): Promise<boolean> {
    const row = await ctx.db.get('SELECT id FROM payvora_discount_redemptions WHERE stripe_checkout_session_id=?', [sessionId])
    return Boolean(row)
  
}

export async function listRedemptions(ctx: StoreContext, discountId: string, query: ListQuery = {}): Promise<Page<DiscountRedemptionRow>> {
    const limit = clampLimit(query.limit)
    const cursor = decodeCursor(query.cursor)
    const q = likeTerm(query.q)
    const where: string[] = ['discount_code_id=?']
    const params: unknown[] = [discountId]
    if (q != null) {
      where.push(`(account_id LIKE ? OR COALESCE(user_id, '') LIKE ? OR context LIKE ?)`)
      params.push(q, q, q)
    }
    if (cursor) {
      where.push('(created_at < ? OR (created_at = ? AND id < ?))')
      params.push(cursor.createdAt, cursor.createdAt, cursor.id)
    }
    params.push(limit + 1)
    const rows = await ctx.db.all<RedemptionSql>(
      `SELECT * FROM payvora_discount_redemptions
       WHERE ${where.join(' AND ')}
       ORDER BY created_at DESC, id DESC
       LIMIT ?`,
      params,
    )
    return page(rows, limit, mapRedemption, (row) => row.id)
  
}
