import type { AddonSql, CurrencyPriceSql, OneTimeSql, OverageSql, PackageSql, PlanSql, PriceSql } from '../sql-rows.js'
import { createId } from '../../ids.js'
import { bit, mapPlan, mapPrice, mapPackage, mapOneTime, mapAddon } from '../mappers.js'
import { quoteIdent } from '../sql.js'
import type { StoreContext } from '../context.js'
import type { PlanRow, OveragePriceRow, PriceRow, PackageRow, OneTimeRow, AddonRow, CurrencyPriceRow } from '../rows.js'

export async function upsertPlan(ctx: StoreContext, input: Omit<PlanRow, 'id' | 'stripeProductId' | 'stripeTopUpPriceId' | 'topUpSyncedAmountCents' | 'rolloverPolicy' | 'overageMode' | 'stripeMeterId' | 'stripeMeterEventName' | 'billingThresholdMinor' | 'visibility' | 'annualCreditReleaseMode' | 'creditsScaleWithSeats' | 'taxCode' | 'createdAt' | 'updatedAt'> & { id?: string; rolloverPolicy?: PlanRow['rolloverPolicy']; overageMode?: PlanRow['overageMode']; billingThresholdMinor?: number | null; visibility?: PlanRow['visibility']; annualCreditReleaseMode?: PlanRow['annualCreditReleaseMode']; creditsScaleWithSeats?: boolean; taxCode?: string | null }): Promise<PlanRow> {
    const existing = await ctx.db.get<PlanSql>('SELECT * FROM payvora_plans WHERE slug = ?', [input.slug])
    const ts = ctx.iso()
    if (!existing) {
      const id = input.id ?? createId('pln')
      await ctx.db.run(
        `INSERT INTO payvora_plans (
          id, name, slug, credits_per_period, display_order, is_active, currency,
          full_monthly_list_amount_cents, discounted_monthly_amount_cents, annual_display_monthly_amount_cents,
          top_up_pack_credits, top_up_pack_amount_cents, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, input.name, input.slug, input.creditsPerPeriod, input.displayOrder, input.isActive ? 1 : 0, input.currency, input.fullMonthlyListAmountCents, input.discountedMonthlyAmountCents, input.annualDisplayMonthlyAmountCents, input.topUpPackCredits, input.topUpPackAmountCents, ts, ts],
      )
    } else {
      await ctx.db.run(
        `UPDATE payvora_plans SET name=?, credits_per_period=?, display_order=?, is_active=?, currency=?,
          full_monthly_list_amount_cents=?, discounted_monthly_amount_cents=?, annual_display_monthly_amount_cents=?,
          top_up_pack_credits=?, top_up_pack_amount_cents=?, updated_at=? WHERE id=?`,
        [input.name, input.creditsPerPeriod, input.displayOrder, input.isActive ? 1 : 0, input.currency, input.fullMonthlyListAmountCents, input.discountedMonthlyAmountCents, input.annualDisplayMonthlyAmountCents, input.topUpPackCredits, input.topUpPackAmountCents, ts, existing.id],
      )
    }
    if (input.rolloverPolicy !== undefined) {
      await ctx.db.run('UPDATE payvora_plans SET rollover_policy_json=?, updated_at=? WHERE id=?', [input.rolloverPolicy ? JSON.stringify(input.rolloverPolicy) : null, ctx.iso(), (await ctx.getPlanBySlug(input.slug))!.id])
    }
    if (input.overageMode !== undefined || input.billingThresholdMinor !== undefined || input.visibility !== undefined) {
      const current = (await ctx.getPlanBySlug(input.slug))!
      await ctx.db.run('UPDATE payvora_plans SET overage_mode=?, billing_threshold_minor=?, visibility=?, updated_at=? WHERE id=?', [input.overageMode ?? current.overageMode, input.billingThresholdMinor === undefined ? current.billingThresholdMinor : input.billingThresholdMinor, input.visibility ?? current.visibility, ctx.iso(), current.id])
    }
    if (input.annualCreditReleaseMode !== undefined) {
      if (input.annualCreditReleaseMode !== 'upfront' && input.annualCreditReleaseMode !== 'monthly_drip') throw new Error('invalid annual credit release mode')
      await ctx.db.run('UPDATE payvora_plans SET annual_credit_release_mode=?, updated_at=? WHERE id=?', [input.annualCreditReleaseMode, ctx.iso(), (await ctx.getPlanBySlug(input.slug))!.id])
    }
    if (input.creditsScaleWithSeats !== undefined) {
      await ctx.db.run('UPDATE payvora_plans SET credits_scale_with_seats=?, updated_at=? WHERE id=?', [input.creditsScaleWithSeats ? 1 : 0, ctx.iso(), (await ctx.getPlanBySlug(input.slug))!.id])
    }
    if (input.taxCode !== undefined) {
      await ctx.db.run('UPDATE payvora_plans SET tax_code=?, updated_at=? WHERE id=?', [input.taxCode, ctx.iso(), (await ctx.getPlanBySlug(input.slug))!.id])
    }
    const plan = (await ctx.getPlanBySlug(input.slug))!
    await ctx.upsertPriceRow(plan.id, plan.currency, 'month', plan.discountedMonthlyAmountCents, plan.fullMonthlyListAmountCents)
    await ctx.upsertPriceRow(plan.id, plan.currency, 'year', plan.annualDisplayMonthlyAmountCents * 12, plan.fullMonthlyListAmountCents * 12)
      if (plan.topUpPackAmountCents && plan.topUpPackAmountCents > 0) {
        await ctx.upsertPlanTopUp(plan.id, plan.currency, plan.topUpPackAmountCents, plan.topUpPackCredits)
      }
      return (await ctx.getPlanBySlug(input.slug))!
  
}

export async function upsertPriceRow(ctx: StoreContext, planId: string, currency: string, interval: string, promotional: number, list: number, intervalCount = 1, taxBehavior?: string | null): Promise<void> {
    const intervalCol = quoteIdent(ctx.db, 'interval')
    const existing = await ctx.db.get<PriceSql>(`SELECT * FROM payvora_plan_prices WHERE plan_id=? AND currency=? AND ${intervalCol}=?`, [planId, currency, interval])
    const ts = ctx.iso()
    if (!existing) {
      await ctx.db.run(
        `INSERT INTO payvora_plan_prices (id, plan_id, currency, ${intervalCol}, interval_count, promotional_amount_cents, list_amount_cents, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        [createId('prc'), planId, currency, interval, intervalCount, promotional, list, ts, ts],
      )
    } else {
      await ctx.db.run(
        `UPDATE payvora_plan_prices SET promotional_amount_cents=?, list_amount_cents=?, interval_count=?, updated_at=? WHERE id=?`,
        [promotional, list, intervalCount, ts, existing.id],
      )
    }
    if (taxBehavior !== undefined) {
      const row = existing ?? await ctx.db.get<PriceSql>(`SELECT id FROM payvora_plan_prices WHERE plan_id=? AND currency=? AND ${intervalCol}=?`, [planId, currency, interval])
      if (!row) throw new Error('Payvora price row was not stored')
      await ctx.db.run('UPDATE payvora_plan_prices SET tax_behavior=?, updated_at=? WHERE id=?', [taxBehavior, ctx.iso(), row.id])
    }
  
}

export async function getPlanBySlug(ctx: StoreContext, slug: string): Promise<PlanRow | null> {
    const row = await ctx.db.get<PlanSql>('SELECT * FROM payvora_plans WHERE slug=?', [slug])
    return row ? mapPlan(row) : null
  
}

export async function getPlan(ctx: StoreContext, id: string): Promise<PlanRow | null> {
    const row = await ctx.db.get<PlanSql>('SELECT * FROM payvora_plans WHERE id=?', [id])
    return row ? mapPlan(row) : null
  
}

export async function listPlans(ctx: StoreContext): Promise<PlanRow[]> {
    const rows = await ctx.db.all<PlanSql>('SELECT * FROM payvora_plans ORDER BY display_order ASC, name ASC')
    return rows.map(mapPlan)
  
}

export async function markPlanStripe(ctx: StoreContext, planId: string, patch: { stripeProductId?: string; stripeTopUpPriceId?: string | null; topUpSyncedAmountCents?: number | null }): Promise<void> {
    const sets: string[] = []
    const values: unknown[] = []
    if (patch.stripeProductId) {
      sets.push('stripe_product_id=?')
      values.push(patch.stripeProductId)
    }
    if ('stripeTopUpPriceId' in patch) {
      sets.push('stripe_top_up_price_id=?')
      values.push(patch.stripeTopUpPriceId)
    }
    if ('topUpSyncedAmountCents' in patch) {
      sets.push('top_up_synced_amount_cents=?')
      values.push(patch.topUpSyncedAmountCents)
    }
    if (!sets.length) return
    sets.push('updated_at=?')
    values.push(ctx.iso(), planId)
    await ctx.db.run(`UPDATE payvora_plans SET ${sets.join(', ')} WHERE id=?`, values)
  
}

export async function findPlanPriceByStripePriceId(ctx: StoreContext, stripePriceId: string): Promise<PriceRow | null> {
    const row = await ctx.db.get<PriceSql>('SELECT * FROM payvora_plan_prices WHERE stripe_price_id=? LIMIT 1', [stripePriceId])
    return row ? mapPrice(row) : null
  
}

export async function listPrices(ctx: StoreContext, planId: string): Promise<PriceRow[]> {
    const rows = await ctx.db.all<PriceSql>(`SELECT * FROM payvora_plan_prices WHERE plan_id=? ORDER BY ${quoteIdent(ctx.db, 'interval')}`, [planId])
    return rows.map(mapPrice)
  
}

export async function markPriceSynced(ctx: StoreContext, priceId: string, stripePriceId: string, syncedAmountCents: number): Promise<void> {
    await ctx.db.run('UPDATE payvora_plan_prices SET stripe_price_id=?, synced_amount_cents=?, updated_at=? WHERE id=?', [stripePriceId, syncedAmountCents, ctx.iso(), priceId])
  
}

export async function upsertPackage(ctx: StoreContext, input: Omit<PackageRow, 'id' | 'stripeProductId' | 'stripePriceId' | 'syncedAmountCents' | 'taxCode' | 'taxBehavior'> & { taxCode?: string | null; taxBehavior?: string | null }): Promise<PackageRow> {
    const existing = await ctx.db.get<PackageSql>('SELECT * FROM payvora_credit_packages WHERE slug=?', [input.slug])
    const ts = ctx.iso()
    if (!existing) {
      await ctx.db.run(
        `INSERT INTO payvora_credit_packages (id, name, slug, credits_amount, amount_cents, currency, is_active, display_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [createId('pkg'), input.name, input.slug, input.creditsAmount, input.amountCents, input.currency, input.isActive ? 1 : 0, input.displayOrder, ts, ts],
      )
    } else {
      await ctx.db.run(
        `UPDATE payvora_credit_packages SET name=?, credits_amount=?, amount_cents=?, currency=?, is_active=?, display_order=?, updated_at=? WHERE id=?`,
        [input.name, input.creditsAmount, input.amountCents, input.currency, input.isActive ? 1 : 0, input.displayOrder, ts, existing.id],
      )
    }
    const pack = (await ctx.getPackageBySlug(input.slug))!
    if (input.taxCode !== undefined) {
      await ctx.db.run('UPDATE payvora_credit_packages SET tax_code=?, updated_at=? WHERE id=?', [input.taxCode, ctx.iso(), pack.id])
    }
    if (input.taxBehavior !== undefined) {
      await ctx.db.run('UPDATE payvora_credit_packages SET tax_behavior=?, updated_at=? WHERE id=?', [input.taxBehavior, ctx.iso(), pack.id])
    }
    await ctx.upsertPackagePrice(pack.id, pack.currency, pack.amountCents, input.taxBehavior)
    return (await ctx.getPackageBySlug(input.slug))!
  
}

export async function getPackage(ctx: StoreContext, id: string): Promise<PackageRow | null> {
    const row = await ctx.db.get<PackageSql>('SELECT * FROM payvora_credit_packages WHERE id=?', [id])
    return row ? mapPackage(row) : null
  
}

export async function getPackageBySlug(ctx: StoreContext, slug: string): Promise<PackageRow | null> {
    const row = await ctx.db.get<PackageSql>('SELECT * FROM payvora_credit_packages WHERE slug=?', [slug])
    return row ? mapPackage(row) : null
  
}

export async function listPackages(ctx: StoreContext, activeOnly = false): Promise<PackageRow[]> {
    const rows = await ctx.db.all<PackageSql>(activeOnly ? 'SELECT * FROM payvora_credit_packages WHERE is_active=1 ORDER BY display_order' : 'SELECT * FROM payvora_credit_packages ORDER BY display_order')
    return rows.map(mapPackage)
  
}

export async function markPackageStripe(ctx: StoreContext, id: string, stripeProductId: string, stripePriceId: string, syncedAmountCents: number): Promise<void> {
    await ctx.db.run('UPDATE payvora_credit_packages SET stripe_product_id=?, stripe_price_id=?, synced_amount_cents=?, updated_at=? WHERE id=?', [stripeProductId, stripePriceId, syncedAmountCents, ctx.iso(), id])
  
}

export async function upsertOneTime(ctx: StoreContext, input: Omit<OneTimeRow, 'id' | 'stripeProductId' | 'stripePriceId' | 'syncedAmountCents' | 'taxCode' | 'taxBehavior'> & { taxCode?: string | null; taxBehavior?: string | null }): Promise<OneTimeRow> {
    const existing = await ctx.db.get<OneTimeSql>('SELECT * FROM payvora_one_time_prices WHERE slug=?', [input.slug])
    const ts = ctx.iso()
    if (!existing) {
      await ctx.db.run(
        `INSERT INTO payvora_one_time_prices (id, name, slug, amount_cents, currency, credits_granted, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [createId('otp'), input.name, input.slug, input.amountCents, input.currency, input.creditsGranted, input.isActive ? 1 : 0, ts, ts],
      )
    } else {
      await ctx.db.run(
        `UPDATE payvora_one_time_prices SET name=?, amount_cents=?, currency=?, credits_granted=?, is_active=?, updated_at=? WHERE id=?`,
        [input.name, input.amountCents, input.currency, input.creditsGranted, input.isActive ? 1 : 0, ts, existing.id],
      )
    }
    const offer = (await ctx.getOneTimeBySlug(input.slug))!
    if (input.taxCode !== undefined) {
      await ctx.db.run('UPDATE payvora_one_time_prices SET tax_code=?, updated_at=? WHERE id=?', [input.taxCode, ctx.iso(), offer.id])
    }
    if (input.taxBehavior !== undefined) {
      await ctx.db.run('UPDATE payvora_one_time_prices SET tax_behavior=?, updated_at=? WHERE id=?', [input.taxBehavior, ctx.iso(), offer.id])
    }
    await ctx.upsertOneTimeAmount(offer.id, offer.currency, offer.amountCents, offer.creditsGranted, input.taxBehavior)
    return (await ctx.getOneTimeBySlug(input.slug))!
  
}

export async function getOneTime(ctx: StoreContext, id: string): Promise<OneTimeRow | null> {
    const row = await ctx.db.get<OneTimeSql>('SELECT * FROM payvora_one_time_prices WHERE id=?', [id])
    return row ? mapOneTime(row) : null
  
}

export async function getOneTimeBySlug(ctx: StoreContext, slug: string): Promise<OneTimeRow | null> {
    const row = await ctx.db.get<OneTimeSql>('SELECT * FROM payvora_one_time_prices WHERE slug=?', [slug])
    return row ? mapOneTime(row) : null
  
}

export async function listOneTime(ctx: StoreContext, activeOnly = false): Promise<OneTimeRow[]> {
    const rows = await ctx.db.all<OneTimeSql>(activeOnly ? 'SELECT * FROM payvora_one_time_prices WHERE is_active=1 AND stripe_price_id IS NOT NULL ORDER BY name' : 'SELECT * FROM payvora_one_time_prices ORDER BY name')
    return rows.map(mapOneTime)
  
}

export async function markOneTimeStripe(ctx: StoreContext, id: string, stripeProductId: string, stripePriceId: string, syncedAmountCents: number): Promise<void> {
    await ctx.db.run('UPDATE payvora_one_time_prices SET stripe_product_id=?, stripe_price_id=?, synced_amount_cents=?, updated_at=? WHERE id=?', [stripeProductId, stripePriceId, syncedAmountCents, ctx.iso(), id])
  
}

export async function upsertPackagePrice(ctx: StoreContext, packageId: string, currency: string, amountCents: number, taxBehavior?: string | null): Promise<CurrencyPriceRow> {
    return upsertCurrencyPrice(ctx, 'payvora_credit_package_prices', 'package_id', 'pkgp', packageId, currency, amountCents, 0, taxBehavior)
  
}

export async function listPackagePrices(ctx: StoreContext, packageId: string): Promise<CurrencyPriceRow[]> {
    return listCurrencyPrices(ctx, 'payvora_credit_package_prices', 'package_id', packageId)
  
}

export async function markPackagePriceSynced(ctx: StoreContext, id: string, stripePriceId: string, syncedAmountCents: number): Promise<void> {
    await markCurrencyPriceSynced(ctx, 'payvora_credit_package_prices', id, stripePriceId, syncedAmountCents)
  
}

export async function upsertOneTimeAmount(ctx: StoreContext, offerId: string, currency: string, amountCents: number, creditsGranted = 0, taxBehavior?: string | null): Promise<CurrencyPriceRow> {
    return upsertCurrencyPrice(ctx, 'payvora_one_time_amounts', 'offer_id', 'otpa', offerId, currency, amountCents, creditsGranted, taxBehavior)
  
}

export async function listOneTimeAmounts(ctx: StoreContext, offerId: string): Promise<CurrencyPriceRow[]> {
    return listCurrencyPrices(ctx, 'payvora_one_time_amounts', 'offer_id', offerId)
  
}

export async function markOneTimeAmountSynced(ctx: StoreContext, id: string, stripePriceId: string, syncedAmountCents: number): Promise<void> {
    await markCurrencyPriceSynced(ctx, 'payvora_one_time_amounts', id, stripePriceId, syncedAmountCents)
  
}

export async function upsertPlanTopUp(ctx: StoreContext, planId: string, currency: string, amountCents: number, credits: number, taxBehavior?: string | null): Promise<CurrencyPriceRow> {
    return upsertCurrencyPrice(ctx, 'payvora_plan_topup_prices', 'plan_id', 'ptop', planId, currency, amountCents, credits, taxBehavior)
  
}

export async function listPlanTopUps(ctx: StoreContext, planId: string): Promise<CurrencyPriceRow[]> {
    return listCurrencyPrices(ctx, 'payvora_plan_topup_prices', 'plan_id', planId)
  
}

export async function markPlanTopUpSynced(ctx: StoreContext, id: string, stripePriceId: string, syncedAmountCents: number): Promise<void> {
    await markCurrencyPriceSynced(ctx, 'payvora_plan_topup_prices', id, stripePriceId, syncedAmountCents)
  
}

export async function markPlanMeter(ctx: StoreContext, planId: string, stripeMeterId: string, eventName: string): Promise<void> {
    await ctx.db.run('UPDATE payvora_plans SET stripe_meter_id=?, stripe_meter_event_name=?, updated_at=? WHERE id=?', [stripeMeterId, eventName, ctx.iso(), planId])
  
}

export async function upsertPlanOveragePrice(ctx: StoreContext, planId: string, currency: string, interval: string, unitAmountMinor: number, taxBehavior?: string | null): Promise<OveragePriceRow> {
    const intervalCol = quoteIdent(ctx.db, 'interval')
    const existing = await ctx.db.get<OverageSql>(`SELECT * FROM payvora_plan_overage_prices WHERE plan_id=? AND currency=? AND ${intervalCol}=?`, [planId, currency, interval])
    const ts = ctx.iso()
    if (!existing) {
      const id = createId('ovg')
      await ctx.db.run(
        `INSERT INTO payvora_plan_overage_prices (id, plan_id, currency, ${intervalCol}, unit_amount_minor, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
        [id, planId, currency, interval, unitAmountMinor, ts, ts],
      )
    } else {
      await ctx.db.run(`UPDATE payvora_plan_overage_prices SET unit_amount_minor=?, active=1, updated_at=? WHERE id=?`, [unitAmountMinor, ts, existing.id])
    }
    if (taxBehavior !== undefined) {
      const row = existing ?? await ctx.db.get<OverageSql>(`SELECT id FROM payvora_plan_overage_prices WHERE plan_id=? AND currency=? AND ${intervalCol}=?`, [planId, currency, interval])
      if (!row) throw new Error('Payvora overage price row was not stored')
      await ctx.db.run('UPDATE payvora_plan_overage_prices SET tax_behavior=? WHERE id=?', [taxBehavior, row.id])
    }
    return (await ctx.listPlanOveragePrices(planId)).find((price) => price.currency === currency && price.interval === interval)!
  
}

export async function listPlanOveragePrices(ctx: StoreContext, planId: string): Promise<OveragePriceRow[]> {
    const rows = await ctx.db.all<OverageSql>('SELECT * FROM payvora_plan_overage_prices WHERE plan_id=? ORDER BY currency', [planId])
    return rows.map((row) => ({
      id: row.id,
      planId: row.plan_id,
      currency: row.currency,
      interval: row.interval,
      unitAmountMinor: Number(row.unit_amount_minor),
      stripePriceId: row.stripe_price_id ?? null,
      syncedAmountMinor: row.synced_amount_minor == null ? null : Number(row.synced_amount_minor),
      taxBehavior: row.tax_behavior ?? null,
      active: bit(row.active),
    }))
  
}

export async function markPlanOverageSynced(ctx: StoreContext, id: string, stripePriceId: string, syncedAmountMinor: number): Promise<void> {
    await ctx.db.run('UPDATE payvora_plan_overage_prices SET stripe_price_id=?, synced_amount_minor=?, updated_at=? WHERE id=?', [stripePriceId, syncedAmountMinor, ctx.iso(), id])
  
}

export async function setPlanActive(ctx: StoreContext, id: string, active: boolean): Promise<void> {
    await ctx.db.run('UPDATE payvora_plans SET is_active=?, updated_at=? WHERE id=?', [active ? 1 : 0, ctx.iso(), id])
  
}

export async function setPackageActive(ctx: StoreContext, id: string, active: boolean): Promise<void> {
    await ctx.db.run('UPDATE payvora_credit_packages SET is_active=?, updated_at=? WHERE id=?', [active ? 1 : 0, ctx.iso(), id])
  
}

export async function setOneTimeActive(ctx: StoreContext, id: string, active: boolean): Promise<void> {
    await ctx.db.run('UPDATE payvora_one_time_prices SET is_active=?, updated_at=? WHERE id=?', [active ? 1 : 0, ctx.iso(), id])
  
}

async function upsertCurrencyPrice(ctx: StoreContext, table: string, parentColumn: string, prefix: string, parentId: string, currency: string, amountCents: number, creditsGranted: number, taxBehavior?: string | null): Promise<CurrencyPriceRow> {
    const existing = await ctx.db.get<CurrencyPriceSql>(`SELECT * FROM ${table} WHERE ${parentColumn}=? AND currency=?`, [parentId, currency])
    const ts = ctx.iso()
    const creditColumn = table === 'payvora_plan_topup_prices' ? 'credits' : table === 'payvora_one_time_amounts' ? 'credits_granted' : null
    if (!existing) {
      const id = createId(prefix)
      if (creditColumn) {
        await ctx.db.run(
          `INSERT INTO ${table} (id, ${parentColumn}, currency, amount_cents, ${creditColumn}, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
          [id, parentId, currency, amountCents, creditsGranted, ts, ts],
        )
      } else {
        await ctx.db.run(
          `INSERT INTO ${table} (id, ${parentColumn}, currency, amount_cents, active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)`,
          [id, parentId, currency, amountCents, ts, ts],
        )
      }
    } else if (creditColumn) {
      await ctx.db.run(`UPDATE ${table} SET amount_cents=?, ${creditColumn}=?, active=1, updated_at=? WHERE id=?`, [amountCents, creditsGranted, ts, existing.id])
    } else {
      await ctx.db.run(`UPDATE ${table} SET amount_cents=?, active=1, updated_at=? WHERE id=?`, [amountCents, ts, existing.id])
    }
    if (taxBehavior !== undefined) {
      const row = existing ?? await ctx.db.get<CurrencyPriceSql>(`SELECT id FROM ${table} WHERE ${parentColumn}=? AND currency=?`, [parentId, currency])
      if (!row) throw new Error('Payvora currency price row was not stored')
      await ctx.db.run(`UPDATE ${table} SET tax_behavior=? WHERE id=?`, [taxBehavior, row.id])
    }
    const rows = await listCurrencyPrices(ctx, table, parentColumn, parentId)
    return rows.find((row) => row.currency === currency)!
  
}

async function listCurrencyPrices(ctx: StoreContext, table: string, parentColumn: string, parentId: string): Promise<CurrencyPriceRow[]> {
    const creditColumn = table === 'payvora_plan_topup_prices' ? 'credits' : table === 'payvora_one_time_amounts' ? 'credits_granted' : null
    const creditSelect = creditColumn ? `${creditColumn} AS credits_granted` : '0 AS credits_granted'
    const rows = await ctx.db.all<CurrencyPriceSql>(`SELECT id, ${parentColumn} AS parent_id, currency, amount_cents, ${creditSelect}, stripe_price_id, synced_amount_cents, tax_behavior, active FROM ${table} WHERE ${parentColumn}=? ORDER BY currency`, [parentId])
    return rows.map((row) => ({
      id: row.id,
      parentId: row.parent_id,
      currency: row.currency,
      amountCents: Number(row.amount_cents),
      creditsGranted: Number(row.credits_granted ?? 0),
      stripePriceId: row.stripe_price_id,
      syncedAmountCents: row.synced_amount_cents == null ? null : Number(row.synced_amount_cents),
      taxBehavior: row.tax_behavior ?? null,
      active: bit(row.active),
    }))
  
}

async function markCurrencyPriceSynced(ctx: StoreContext, table: string, id: string, stripePriceId: string, syncedAmountCents: number): Promise<void> {
    await ctx.db.run(`UPDATE ${table} SET stripe_price_id=?, synced_amount_cents=?, updated_at=? WHERE id=?`, [stripePriceId, syncedAmountCents, ctx.iso(), id])
  
}

export async function upsertAddon(ctx: StoreContext, input: { id?: string; slug: string; name: string; description?: string | null; creditsPerPeriod: number; currency: string; amountCents: number; interval: string; intervalCount?: number; visibility?: 'public' | 'private'; isActive?: boolean; taxCode?: string | null; taxBehavior?: string | null }): Promise<AddonRow> {
    const intervalCol = quoteIdent(ctx.db, 'interval')
    const existing = await ctx.getAddonBySlug(input.slug)
    const now = ctx.iso()
    const visibility = input.visibility ?? existing?.visibility ?? 'public'
    const intervalCount = input.intervalCount ?? existing?.intervalCount ?? 1
    if (!existing) {
      const id = input.id ?? createId('add')
      await ctx.db.run(
        `INSERT INTO payvora_addons (id, slug, name, description, credits_per_period, currency, amount_cents, ${intervalCol}, interval_count, visibility, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, input.slug, input.name, input.description ?? null, input.creditsPerPeriod, input.currency, input.amountCents, input.interval, intervalCount, visibility, input.isActive === false ? 0 : 1, now, now],
      )
    } else {
      await ctx.db.run(
        `UPDATE payvora_addons SET name=?, description=?, credits_per_period=?, currency=?, amount_cents=?, ${intervalCol}=?, interval_count=?, visibility=?, is_active=?, updated_at=? WHERE id=?`,
        [input.name, input.description === undefined ? existing.description : input.description, input.creditsPerPeriod, input.currency, input.amountCents, input.interval, intervalCount, visibility, input.isActive === undefined ? (existing.isActive ? 1 : 0) : input.isActive ? 1 : 0, now, existing.id],
      )
    }
    const saved = (await ctx.getAddonBySlug(input.slug))!
    if (input.taxCode !== undefined) {
      await ctx.db.run('UPDATE payvora_addons SET tax_code=?, updated_at=? WHERE id=?', [input.taxCode, ctx.iso(), saved.id])
    }
    if (input.taxBehavior !== undefined) {
      await ctx.db.run('UPDATE payvora_addons SET tax_behavior=?, updated_at=? WHERE id=?', [input.taxBehavior, ctx.iso(), saved.id])
    }
    return (await ctx.getAddonBySlug(input.slug))!
  
}

export async function getAddon(ctx: StoreContext, id: string): Promise<AddonRow | null> {
    const row = await ctx.db.get<AddonSql>('SELECT * FROM payvora_addons WHERE id=?', [id])
    return row ? mapAddon(row) : null
  
}

export async function getAddonBySlug(ctx: StoreContext, slug: string): Promise<AddonRow | null> {
    const row = await ctx.db.get<AddonSql>('SELECT * FROM payvora_addons WHERE slug=?', [slug])
    return row ? mapAddon(row) : null
  
}

export async function findAddonByStripePriceId(ctx: StoreContext, priceId: string): Promise<AddonRow | null> {
    const row = await ctx.db.get<AddonSql>('SELECT * FROM payvora_addons WHERE stripe_price_id=?', [priceId])
    return row ? mapAddon(row) : null
  
}

export async function listAddons(ctx: StoreContext, activeOnly = false): Promise<AddonRow[]> {
    const rows = await ctx.db.all<AddonSql>(activeOnly ? 'SELECT * FROM payvora_addons WHERE is_active=1 ORDER BY name, id' : 'SELECT * FROM payvora_addons ORDER BY name, id')
    return rows.map(mapAddon)
  
}

export type SyncedPriceRef = { stripePriceId: string; kind: 'plan' | 'package' | 'one_time' | 'addon' | 'contract'; parentId: string; field: 'price' | 'metered' }

export async function listSyncedPriceRefs(ctx: StoreContext, owners: { catalog?: boolean; overage?: boolean; topup?: boolean; addons?: boolean; contracts?: boolean } = {}): Promise<SyncedPriceRef[]> {
  const refs: SyncedPriceRef[] = []
  const include = (value: boolean | undefined) => value === true
  const push = (rows: Array<{ stripe_price_id?: string | null; parent_id?: string | null }>, kind: SyncedPriceRef['kind'], field: SyncedPriceRef['field'] = 'price') => {
    for (const row of rows) {
      if (row.stripe_price_id && row.parent_id) refs.push({ stripePriceId: row.stripe_price_id, kind, parentId: row.parent_id, field })
    }
  }
  if (include(owners.catalog)) {
    push(await ctx.db.all('SELECT stripe_price_id, plan_id AS parent_id FROM payvora_plan_prices WHERE stripe_price_id IS NOT NULL'), 'plan')
    push(await ctx.db.all('SELECT stripe_price_id, package_id AS parent_id FROM payvora_credit_package_prices WHERE stripe_price_id IS NOT NULL'), 'package')
    push(await ctx.db.all('SELECT stripe_price_id, id AS parent_id FROM payvora_credit_packages WHERE stripe_price_id IS NOT NULL'), 'package')
    push(await ctx.db.all('SELECT stripe_price_id, offer_id AS parent_id FROM payvora_one_time_amounts WHERE stripe_price_id IS NOT NULL'), 'one_time')
    push(await ctx.db.all('SELECT stripe_price_id, id AS parent_id FROM payvora_one_time_prices WHERE stripe_price_id IS NOT NULL'), 'one_time')
  }
  if (include(owners.overage)) {
    push(await ctx.db.all('SELECT stripe_price_id, plan_id AS parent_id FROM payvora_plan_overage_prices WHERE stripe_price_id IS NOT NULL'), 'plan')
  }
  if (include(owners.topup)) {
    push(await ctx.db.all('SELECT stripe_price_id, plan_id AS parent_id FROM payvora_plan_topup_prices WHERE stripe_price_id IS NOT NULL'), 'plan')
  }
  if (include(owners.addons)) {
    push(await ctx.db.all('SELECT stripe_price_id, id AS parent_id FROM payvora_addons WHERE stripe_price_id IS NOT NULL'), 'addon')
  }
  if (include(owners.contracts)) {
    push(await ctx.db.all('SELECT stripe_price_id, id AS parent_id FROM payvora_custom_contracts WHERE stripe_price_id IS NOT NULL'), 'contract')
    push(await ctx.db.all('SELECT stripe_metered_price_id AS stripe_price_id, id AS parent_id FROM payvora_custom_contracts WHERE stripe_metered_price_id IS NOT NULL'), 'contract', 'metered')
  }
  return refs
}

export async function markAddonStripe(ctx: StoreContext, id: string, patch: { stripeProductId?: string | null; stripePriceId?: string | null; syncedAmountCents?: number | null }): Promise<void> {
    const current = await ctx.getAddon(id)
    if (!current) return
    await ctx.db.run('UPDATE payvora_addons SET stripe_product_id=?, stripe_price_id=?, synced_amount_cents=?, updated_at=? WHERE id=?', [patch.stripeProductId === undefined ? current.stripeProductId : patch.stripeProductId, patch.stripePriceId === undefined ? current.stripePriceId : patch.stripePriceId, patch.syncedAmountCents === undefined ? current.syncedAmountCents : patch.syncedAmountCents, ctx.iso(), id])
  
}
