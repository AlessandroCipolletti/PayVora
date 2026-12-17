import type { AccountAddonSql, AccountSql, ContractSql } from '../sql-rows.js'
import { createId } from '../../ids.js'
import { page, bit, mapAccount, clampLimit, decodeCursor, likeTerm, mapAccountAddon } from '../mappers.js'
import { quoteIdent } from '../sql.js'
import type { StoreContext } from '../context.js'
import type { AccountAddonRow, AccountAddonStatus, AccountRow, ListQuery, Page, UpgradeAttemptRow } from '../rows.js'

export async function findAccountByScheduleId(ctx: StoreContext, scheduleId: string): Promise<AccountRow | null> {
    const row = await ctx.db.get<AccountSql>('SELECT * FROM payvora_accounts WHERE stripe_schedule_id=? LIMIT 1', [scheduleId])
    return row ? mapAccount(row) : null
  
}

export async function insertUpgradeAttempt(ctx: StoreContext, input: { accountId: string; fromPlanId: string | null; toPlanId: string; toInterval: string; stripeInvoiceId: string | null; failureCode: string }): Promise<string> {
    const id = createId('upg')
    await ctx.db.run(
      `INSERT INTO payvora_upgrade_attempts (id, account_id, from_plan_id, to_plan_id, to_interval, stripe_invoice_id, failure_code, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, input.accountId, input.fromPlanId, input.toPlanId, input.toInterval, input.stripeInvoiceId, input.failureCode, ctx.iso()],
    )
    return id
  
}

export async function resolveUpgradeAttempts(ctx: StoreContext, accountId: string): Promise<void> {
    await ctx.db.run(`UPDATE payvora_upgrade_attempts SET resolved_at=? WHERE account_id=? AND resolved_at IS NULL`, [ctx.iso(), accountId])
  
}

export async function listUpgradeAttempts(ctx: StoreContext, accountId: string): Promise<UpgradeAttemptRow[]> {
    return ctx.db.all<UpgradeAttemptRow>(`SELECT * FROM payvora_upgrade_attempts WHERE account_id=? ORDER BY created_at`, [accountId])
  
}

export async function ensureAccount(ctx: StoreContext, accountId: string, userId?: string): Promise<AccountRow> {
    const existing = await ctx.getAccount(accountId)
    if (existing) {
      if (userId && existing.userId !== userId) await ctx.updateAccount(accountId, { userId })
      return (await ctx.getAccount(accountId))!
    }
    const ts = ctx.iso()
    await ctx.db.run('INSERT INTO payvora_accounts (account_id, user_id, created_at, updated_at) VALUES (?, ?, ?, ?)', [accountId, userId ?? null, ts, ts])
    return (await ctx.getAccount(accountId))!
  
}

export async function getAccount(ctx: StoreContext, accountId: string): Promise<AccountRow | null> {
    const row = await ctx.db.get<AccountSql>('SELECT * FROM payvora_accounts WHERE account_id=?', [accountId])
    return row ? mapAccount(row) : null
  
}

export async function updateAccount(ctx: StoreContext, accountId: string, patch: Partial<AccountRow>): Promise<void> {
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
    for (const key of Object.keys(columns) as Array<keyof AccountRow>) {
      const column = columns[key]
      if (column && key in patch) {
        let value: unknown = patch[key]
        if (typeof value === 'boolean') value = value ? 1 : 0
        if (key === 'metadata') value = value == null ? null : JSON.stringify(value)
        sets.push(`${column}=?`)
        values.push(value)
      }
    }
    if (!sets.length) return
    sets.push('updated_at=?')
    values.push(ctx.iso(), accountId)
    await ctx.db.run(`UPDATE payvora_accounts SET ${sets.join(', ')} WHERE account_id=?`, values)
  
}

export async function listAccounts(ctx: StoreContext, query: ListQuery = {}): Promise<Page<AccountRow>> {
    const limit = clampLimit(query.limit)
    const cursor = decodeCursor(query.cursor)
    const q = likeTerm(query.q)
    const where: string[] = []
    const params: unknown[] = []
    if (q != null) {
      where.push(`(account_id LIKE ? OR COALESCE(user_id, '') LIKE ? OR COALESCE(email, '') LIKE ? OR COALESCE(name, '') LIKE ?)`)
      params.push(q, q, q, q)
    }
    if (cursor) {
      where.push('(created_at < ? OR (created_at = ? AND account_id < ?))')
      params.push(cursor.createdAt, cursor.createdAt, cursor.id)
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : ''
    params.push(limit + 1)
    const rows = await ctx.db.all<AccountSql>(
      `SELECT * FROM payvora_accounts
       ${clause}
       ORDER BY created_at DESC, account_id DESC
       LIMIT ?`,
      params,
    )
    return page(rows, limit, mapAccount, (row) => row.account_id)
  
}

export async function listBillingAccounts(ctx: StoreContext): Promise<AccountRow[]> {
  const rows = await ctx.db.all<AccountSql>('SELECT * FROM payvora_accounts WHERE stripe_subscription_id IS NOT NULL OR stripe_customer_id IS NOT NULL')
  return rows.map(mapAccount)
}

export async function listAccountsDueDowngrade(ctx: StoreContext, nowIsoValue: string): Promise<AccountRow[]> {
    const rows = await ctx.db.all<AccountSql>(
      `SELECT * FROM payvora_accounts WHERE pending_downgrade_plan_id IS NOT NULL AND current_period_end IS NOT NULL AND current_period_end <= ?`,
      [nowIsoValue],
    )
    return rows.map(mapAccount)
  
}

export async function lockAccount(ctx: StoreContext, accountId: string): Promise<void> {
    if (ctx.db.dialect === 'sqlite') return
    await ctx.db.get('SELECT account_id FROM payvora_accounts WHERE account_id=? FOR UPDATE', [accountId])
  
}

export async function listExpiredManualPlans(ctx: StoreContext, nowIso: string): Promise<AccountRow[]> {
    const rows = await ctx.db.all<AccountSql>('SELECT * FROM payvora_accounts WHERE manual_plan_expires_at IS NOT NULL AND manual_plan_expires_at <= ?', [nowIso])
    return rows.map(mapAccount)
  
}

export async function insertCustomContract(ctx: StoreContext, input: {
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
    const ts = ctx.iso()
    const intervalCol = quoteIdent(ctx.db, 'interval')
    await ctx.db.run(
      `INSERT INTO payvora_custom_contracts (
        id, account_id, plan_id, name, credits_per_period, unit_amount_minor, currency, ${intervalCol}, interval_count,
        fixed_end_date, overage_unit_amount_minor, collection_method, days_until_due, custom_fields_json,
        send_invoice_email, auto_convert_to_card, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      [id, input.accountId, input.planId, input.name, input.creditsPerPeriod, input.unitAmountMinor, input.currency, input.interval, input.intervalCount, input.fixedEndDate, input.overageUnitAmountMinor, input.collectionMethod, input.daysUntilDue, input.customFields ? JSON.stringify(input.customFields) : null, input.sendInvoiceEmail ? 1 : 0, input.autoConvertToCard ? 1 : 0, ts, ts],
    )
    return id
  
}

export async function updateCustomContract(ctx: StoreContext, id: string, patch: Record<string, unknown>): Promise<void> {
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
      taxBehavior: 'tax_behavior',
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
    values.push(ctx.iso(), id)
    await ctx.db.run(`UPDATE payvora_custom_contracts SET ${sets.join(', ')} WHERE id=?`, values)
  
}

export async function getCustomContract(ctx: StoreContext, id: string): Promise<Record<string, unknown> | null> {
    const row = await ctx.db.get<ContractSql>('SELECT * FROM payvora_custom_contracts WHERE id=?', [id])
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
      taxBehavior: row.tax_behavior ?? null,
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

export async function findCustomProductId(ctx: StoreContext): Promise<string | null> {
    const row = await ctx.db.get<ContractSql>('SELECT stripe_product_id FROM payvora_custom_contracts WHERE stripe_product_id IS NOT NULL LIMIT 1')
    return row?.stripe_product_id ?? null
  
}

export async function upsertAccountAddon(ctx: StoreContext, input: { accountId: string; addonId: string; stripeSubscriptionItemId?: string | null; quantity: number; status: AccountAddonStatus }): Promise<AccountAddonRow> {
    const existing = await ctx.getAccountAddon(input.accountId, input.addonId)
    const now = ctx.iso()
    if (!existing) {
      const id = createId('aad')
      await ctx.db.run(
        `INSERT INTO payvora_account_addons (id, account_id, addon_id, stripe_subscription_item_id, quantity, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, input.accountId, input.addonId, input.stripeSubscriptionItemId ?? null, input.quantity, input.status, now, now],
      )
    } else {
      await ctx.db.run(
        `UPDATE payvora_account_addons SET stripe_subscription_item_id=?, quantity=?, status=?, updated_at=? WHERE id=?`,
        [input.stripeSubscriptionItemId === undefined ? existing.stripeSubscriptionItemId : input.stripeSubscriptionItemId, input.quantity, input.status, now, existing.id],
      )
    }
    return (await ctx.getAccountAddon(input.accountId, input.addonId))!
  
}

export async function getAccountAddon(ctx: StoreContext, accountId: string, addonId: string): Promise<AccountAddonRow | null> {
    const row = await ctx.db.get<AccountAddonSql>('SELECT * FROM payvora_account_addons WHERE account_id=? AND addon_id=?', [accountId, addonId])
    return row ? mapAccountAddon(row) : null
  
}

export async function listAccountAddons(ctx: StoreContext, accountId: string, status?: AccountAddonStatus): Promise<AccountAddonRow[]> {
    const rows = await ctx.db.all<AccountAddonSql>(status ? 'SELECT * FROM payvora_account_addons WHERE account_id=? AND status=? ORDER BY created_at, id' : 'SELECT * FROM payvora_account_addons WHERE account_id=? ORDER BY created_at, id', status ? [accountId, status] : [accountId])
    return rows.map(mapAccountAddon)
  
}

export async function removeAccountAddons(ctx: StoreContext, accountId: string): Promise<void> {
    await ctx.db.run("UPDATE payvora_account_addons SET status='removed', updated_at=? WHERE account_id=? AND status='active'", [ctx.iso(), accountId])
  
}
