import type { AttemptSql, ChallengeSql, OrderSql, PurchaseSql, QuoteSql, ServiceSql } from '../sql-rows.js'
import { createId } from '../../ids.js'
import { mapPurchase, mapService, mapOrder, mapAttempt } from '../mappers.js'
import type { StoreContext } from '../context.js'
import type { AttemptRow, AttemptWrite, ChallengeRow, ChallengeWrite, OrderRow, OrderWrite, PurchaseRow, QuoteRow, QuoteWrite, ServiceRow, StaleAttemptRow } from '../rows.js'

export async function upsertService(ctx: StoreContext, input: { id: string; version: string; description: string; inputSchema: unknown; pricing: unknown; fulfillmentMode: string }): Promise<void> {
    const existing = await ctx.db.get('SELECT id FROM payvora_services WHERE id=?', [input.id])
    const ts = ctx.iso()
    if (!existing) {
      await ctx.db.run(
        `INSERT INTO payvora_services (id, version, description, input_schema_json, pricing_json, fulfillment_mode, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        [input.id, input.version, input.description, JSON.stringify(input.inputSchema), JSON.stringify(input.pricing), input.fulfillmentMode, ts, ts],
      )
    } else {
      await ctx.db.run(
        `UPDATE payvora_services SET version=?, description=?, input_schema_json=?, pricing_json=?, fulfillment_mode=?, updated_at=? WHERE id=?`,
        [input.version, input.description, JSON.stringify(input.inputSchema), JSON.stringify(input.pricing), input.fulfillmentMode, ts, input.id],
      )
    }
  
}

export async function listServices(ctx: StoreContext): Promise<ServiceRow[]> {
    const rows = await ctx.db.all<ServiceSql>('SELECT * FROM payvora_services WHERE active=1 ORDER BY id')
    return rows.map(mapService)
  
}

export async function getService(ctx: StoreContext, id: string): Promise<ServiceRow | null> {
    const row = await ctx.db.get<ServiceSql>('SELECT * FROM payvora_services WHERE id=?', [id])
    return row ? mapService(row) : null
  
}

export async function insertQuote(ctx: StoreContext, input: QuoteWrite): Promise<void> {
    await ctx.db.run(
      `INSERT INTO payvora_quotes (id, service_id, service_version, input_json, input_digest, amount_subtotal_minor, tax_minor, amount_total_minor, currency, expires_at, one_time_price_id, account_id, quote_kind, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [input.id, input.serviceId, input.serviceVersion, JSON.stringify(input.input), input.inputDigest, input.subtotal, input.tax, input.total, input.currency, input.expiresAt, input.oneTimePriceId ?? null, input.accountId ?? null, input.quoteKind ?? 'service', ctx.iso()],
    )
  
}

export async function getQuote(ctx: StoreContext, id: string): Promise<QuoteRow | null> {
    const row = await ctx.db.get<QuoteSql>('SELECT * FROM payvora_quotes WHERE id=?', [id])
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

export async function consumeQuote(ctx: StoreContext, quoteId: string, orderId: string): Promise<boolean> {
    const updated = await ctx.db.run('UPDATE payvora_quotes SET consumed_by_order_id=? WHERE id=? AND consumed_by_order_id IS NULL', [orderId, quoteId])
    return updated.changes === 1
  
}

export async function insertOrder(ctx: StoreContext, input: OrderWrite): Promise<void> {
    const ts = ctx.iso()
    await ctx.db.run(
      `INSERT INTO payvora_orders (id, quote_id, access_token_hash, idempotency_key, payment_status, fulfillment_status, order_status, total_minor, currency, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'unpaid', 'not_started', 'open', ?, ?, ?, ?)`,
      [input.id, input.quoteId, input.accessTokenHash, input.idempotencyKey ?? null, input.total, input.currency, ts, ts],
    )
  
}

export async function getOrder(ctx: StoreContext, id: string): Promise<OrderRow | null> {
    const row = await ctx.db.get<OrderSql>('SELECT * FROM payvora_orders WHERE id=?', [id])
    return row ? mapOrder(row) : null
  
}

export async function updateOrder(ctx: StoreContext, id: string, patch: Record<string, unknown>): Promise<void> {
    const columns: Record<string, string> = {
      paymentStatus: 'payment_status',
      fulfillmentStatus: 'fulfillment_status',
      orderStatus: 'order_status',
      result: 'result_json',
      refundedMinor: 'refunded_minor',
      disputeStatus: 'dispute_status',
      totalMinor: 'total_minor',
      subtotalMinor: 'subtotal_minor',
      discountMinor: 'discount_minor',
      taxMinor: 'tax_minor',
      taxBehavior: 'tax_behavior',
      taxStatus: 'tax_status',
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
    if ('taxMinor' in patch || 'totalMinor' in patch) {
      const current = await ctx.db.get<OrderSql>('SELECT currency, total_minor FROM payvora_orders WHERE id=?', [id])
      const total = patch.totalMinor == null ? Number(current?.total_minor ?? 0) : Number(patch.totalMinor)
      const reportedTotal = current ? ctx.reportAmount?.(current.currency, total, ctx.iso()) ?? null : null
      const reportedTax = patch.taxMinor == null || !current ? null : ctx.reportAmount?.(current.currency, Number(patch.taxMinor), ctx.iso()) ?? null
      sets.push('reporting_total_minor=?')
      values.push(reportedTotal?.amountCents ?? null)
      sets.push('reporting_tax_minor=?')
      values.push(reportedTax?.amountCents ?? null)
    }
    sets.push('updated_at=?')
    values.push(ctx.iso(), id)
    await ctx.db.run(`UPDATE payvora_orders SET ${sets.join(', ')} WHERE id=?`, values)
  
}

export async function insertAttempt(ctx: StoreContext, input: AttemptWrite): Promise<void> {
    const ts = ctx.iso()
    await ctx.db.run(
      `INSERT INTO payvora_payment_attempts (id, order_id, channel, state, amount_minor, currency, stripe_payment_intent_id, checkout_session_id, idempotency_key, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [input.id, input.orderId, input.channel, input.state, input.amount, input.currency, input.paymentIntentId ?? null, input.checkoutSessionId ?? null, input.idempotencyKey ?? null, ts, ts],
    )
  
}

export async function listAttempts(ctx: StoreContext, orderId: string): Promise<AttemptRow[]> {
    const rows = await ctx.db.all<AttemptSql>('SELECT * FROM payvora_payment_attempts WHERE order_id=? ORDER BY created_at', [orderId])
    return rows.map(mapAttempt)
  
}

export async function updateAttempt(ctx: StoreContext, id: string, patch: { state?: string; paymentIntentId?: string; checkoutSessionId?: string; checkoutUrl?: string }): Promise<void> {
    await ctx.db.run(
      `UPDATE payvora_payment_attempts SET state=COALESCE(?, state), stripe_payment_intent_id=COALESCE(?, stripe_payment_intent_id), checkout_session_id=COALESCE(?, checkout_session_id), checkout_url=COALESCE(?, checkout_url), updated_at=? WHERE id=?`,
      [patch.state ?? null, patch.paymentIntentId ?? null, patch.checkoutSessionId ?? null, patch.checkoutUrl ?? null, ctx.iso(), id],
    )
  
}

export async function insertChallenge(ctx: StoreContext, input: ChallengeWrite): Promise<void> {
    await ctx.db.run(
      `INSERT INTO payvora_challenges (id, order_id, attempt_id, purchase_id, binding_digest, amount_minor, currency, expires_at, state, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [input.id, input.orderId, input.attemptId, input.purchaseId ?? null, input.bindingDigest, input.amount, input.currency, input.expiresAt, input.state, ctx.iso()],
    )
  
}

export async function getChallenge(ctx: StoreContext, id: string): Promise<ChallengeRow | null> {
    const row = await ctx.db.get<ChallengeSql>('SELECT * FROM payvora_challenges WHERE id=?', [id])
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

export async function latestChallenge(ctx: StoreContext, orderId: string): Promise<ChallengeRow | null> {
    const row = await ctx.db.get<ChallengeSql>('SELECT * FROM payvora_challenges WHERE order_id=? ORDER BY created_at DESC LIMIT 1', [orderId])
    if (!row) return null
    return ctx.getChallenge(row.id)
  
}

export async function findOpenChallenge(ctx: StoreContext, orderId: string): Promise<ChallengeRow | null> {
    const row = await ctx.db.get<ChallengeSql>(`SELECT id FROM payvora_challenges WHERE order_id=? AND state='open' ORDER BY created_at DESC LIMIT 1`, [orderId])
    if (!row) return null
    return ctx.getChallenge(row.id)
  
}

export async function updateChallenge(ctx: StoreContext, id: string, patch: { state?: string; receipt?: unknown }): Promise<void> {
    await ctx.db.run('UPDATE payvora_challenges SET state=COALESCE(?, state), receipt_json=COALESCE(?, receipt_json) WHERE id=?', [patch.state ?? null, patch.receipt ? JSON.stringify(patch.receipt) : null, id])
  
}

export async function countStaleAttempts(ctx: StoreContext, olderThanIso: string): Promise<StaleAttemptRow[]> {
    return ctx.db.all<StaleAttemptRow>(
      `SELECT id, order_id, channel, state, updated_at, checkout_session_id FROM payvora_payment_attempts WHERE state IN ('attempting', 'processing') AND updated_at <= ?`,
      [olderThanIso],
    )
  
}

export async function findAttemptByPaymentIntent(ctx: StoreContext, paymentIntentId: string): Promise<AttemptRow | null> {
    const row = await ctx.db.get<AttemptSql>('SELECT * FROM payvora_payment_attempts WHERE stripe_payment_intent_id=? ORDER BY created_at DESC LIMIT 1', [paymentIntentId])
    return row ? mapAttempt(row) : null
  
}

export async function listAttemptsWithIntent(ctx: StoreContext, olderThanIso: string): Promise<AttemptRow[]> {
    const rows = await ctx.db.all<AttemptSql>(
      `SELECT * FROM payvora_payment_attempts WHERE state IN ('attempting', 'processing') AND stripe_payment_intent_id IS NOT NULL AND updated_at <= ?`,
      [olderThanIso],
    )
    return rows.map(mapAttempt)
  
}

export async function expireStaleAttempts(ctx: StoreContext, olderThanIso: string): Promise<string[]> {
    const stale = await ctx.db.all<AttemptSql>(
      `SELECT id FROM payvora_payment_attempts WHERE state='attempting' AND stripe_payment_intent_id IS NULL AND updated_at <= ?`,
      [olderThanIso],
    )
    const expired: string[] = []
    for (const row of stale) {
      const updated = await ctx.db.run(
        `UPDATE payvora_payment_attempts SET state='expired', updated_at=? WHERE id=? AND state='attempting' AND stripe_payment_intent_id IS NULL`,
        [ctx.iso(), row.id],
      )
      if (updated.changes === 1) expired.push(row.id)
    }
    return expired
  
}

export async function insertPurchase(ctx: StoreContext, input: { id?: string; kind: string; accountId?: string | null; orderId?: string | null; targetId: string; billingInterval?: string | null; amountMinor: number; currency: string; state: string; channel?: string | null; idempotencyKey?: string | null; promotionCode?: string | null; metadata?: Record<string, unknown> }): Promise<PurchaseRow> {
    const id = input.id ?? createId('pur')
    const ts = ctx.iso()
    await ctx.db.run(
      `INSERT INTO payvora_purchases (id, kind, order_id, account_id, target_id, billing_interval, amount_minor, currency, state, channel, idempotency_key, promotion_code, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, input.kind, input.orderId ?? null, input.accountId ?? null, input.targetId, input.billingInterval ?? null, input.amountMinor, input.currency, input.state, input.channel ?? null, input.idempotencyKey ?? null, input.promotionCode ?? null, input.metadata ? JSON.stringify(input.metadata) : null, ts, ts],
    )
    const purchase = await ctx.getPurchase(id)
    if (!purchase) throw new Error('Payvora purchase was not stored')
    return purchase
  
}

export async function getPurchase(ctx: StoreContext, id: string): Promise<PurchaseRow | null> {
    const row = await ctx.db.get<PurchaseSql>('SELECT * FROM payvora_purchases WHERE id=?', [id])
    return row ? mapPurchase(row) : null
  
}

export async function findOpenPurchase(ctx: StoreContext, accountId: string): Promise<PurchaseRow | null> {
    const row = await ctx.db.get<PurchaseSql>(`SELECT * FROM payvora_purchases WHERE account_id=? AND state IN ('attempting', 'processing') ORDER BY created_at DESC LIMIT 1`, [accountId])
    return row ? mapPurchase(row) : null
  
}

export async function findPurchaseByOrder(ctx: StoreContext, orderId: string): Promise<PurchaseRow | null> {
    const row = await ctx.db.get<PurchaseSql>('SELECT * FROM payvora_purchases WHERE order_id=? ORDER BY created_at DESC LIMIT 1', [orderId])
    return row ? mapPurchase(row) : null
  
}

export async function findPurchaseByIdempotency(ctx: StoreContext, accountId: string, idempotencyKey: string): Promise<PurchaseRow | null> {
    const row = await ctx.db.get<PurchaseSql>('SELECT * FROM payvora_purchases WHERE account_id=? AND idempotency_key=? ORDER BY created_at DESC LIMIT 1', [accountId, idempotencyKey])
    return row ? mapPurchase(row) : null
  
}

export async function findPurchaseByPaymentIntent(ctx: StoreContext, paymentIntentId: string): Promise<PurchaseRow | null> {
    const row = await ctx.db.get<PurchaseSql>('SELECT * FROM payvora_purchases WHERE stripe_payment_intent_id=? ORDER BY created_at DESC LIMIT 1', [paymentIntentId])
    return row ? mapPurchase(row) : null
  
}

export async function updatePurchase(ctx: StoreContext, id: string, patch: { state?: string; paymentIntentId?: string | null; checkoutSessionId?: string | null; checkoutUrl?: string | null; amountMinor?: number; refundedMinor?: number; disputeStatus?: string | null; subtotalMinor?: number | null; discountMinor?: number | null; taxMinor?: number | null; totalMinor?: number | null; taxBehavior?: string | null; taxStatus?: string | null }): Promise<void> {
    const current = patch.taxMinor !== undefined || patch.totalMinor !== undefined ? await ctx.db.get<PurchaseSql>('SELECT currency FROM payvora_purchases WHERE id=?', [id]) : null
    const reportedTotal = current && patch.totalMinor != null ? ctx.reportAmount?.(current.currency, patch.totalMinor, ctx.iso()) ?? null : null
    const reportedTax = current && patch.taxMinor != null ? ctx.reportAmount?.(current.currency, patch.taxMinor, ctx.iso()) ?? null : null
    await ctx.db.run(
      `UPDATE payvora_purchases SET
         state=COALESCE(?, state),
         stripe_payment_intent_id=COALESCE(?, stripe_payment_intent_id),
         checkout_session_id=COALESCE(?, checkout_session_id),
         checkout_url=COALESCE(?, checkout_url),
         amount_minor=COALESCE(?, amount_minor),
         refunded_minor=COALESCE(?, refunded_minor),
         dispute_status=COALESCE(?, dispute_status),
         subtotal_minor=COALESCE(?, subtotal_minor),
         discount_minor=COALESCE(?, discount_minor),
         tax_minor=COALESCE(?, tax_minor),
         total_minor=COALESCE(?, total_minor),
         tax_behavior=COALESCE(?, tax_behavior),
         tax_status=COALESCE(?, tax_status),
         reporting_total_minor=COALESCE(?, reporting_total_minor),
         reporting_tax_minor=COALESCE(?, reporting_tax_minor),
         updated_at=?
       WHERE id=?`,
      [patch.state ?? null, patch.paymentIntentId ?? null, patch.checkoutSessionId ?? null, patch.checkoutUrl ?? null, patch.amountMinor ?? null, patch.refundedMinor ?? null, patch.disputeStatus ?? null, patch.subtotalMinor ?? null, patch.discountMinor ?? null, patch.taxMinor ?? null, patch.totalMinor ?? null, patch.taxBehavior ?? null, patch.taxStatus ?? null, reportedTotal?.amountCents ?? null, reportedTax?.amountCents ?? null, ctx.iso(), id],
    )
  
}

export async function listPurchasesWithIntent(ctx: StoreContext, olderThanIso: string): Promise<PurchaseRow[]> {
    const rows = await ctx.db.all<PurchaseSql>(
      `SELECT * FROM payvora_purchases WHERE state IN ('attempting', 'processing') AND stripe_payment_intent_id IS NOT NULL AND updated_at <= ?`,
      [olderThanIso],
    )
    return rows.map(mapPurchase)
  
}
