import type { CatalogEntrySql, CatalogSql } from '../sql-rows.js'
import { createId } from '../../ids.js'
import { mapCatalog, mapCatalogEntry } from '../mappers.js'
import type { StoreContext } from '../context.js'
import type { CatalogStatus, CatalogRow, CatalogEntryRow } from '../rows.js'

export async function nextCatalogVersion(ctx: StoreContext): Promise<number> {
    const row = await ctx.db.get<{ version: number | string | null }>('SELECT MAX(version) AS version FROM payvora_catalogs')
    return Number(row?.version ?? 0) + 1
  
}

export async function insertCatalog(ctx: StoreContext, input: { name: string; parentCatalogId?: string | null; isOverlay?: boolean; overlayStartsAt?: string | null; overlayEndsAt?: string | null; metadata?: Record<string, unknown> | null }): Promise<CatalogRow> {
    const id = createId('cat')
    const version = await ctx.nextCatalogVersion()
    await ctx.db.run(
      `INSERT INTO payvora_catalogs (id, version, name, status, parent_catalog_id, is_overlay, overlay_starts_at, overlay_ends_at, metadata_json, created_at)
       VALUES (?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?)`,
      [id, version, input.name, input.parentCatalogId ?? null, input.isOverlay ? 1 : 0, input.overlayStartsAt ?? null, input.overlayEndsAt ?? null, input.metadata ? JSON.stringify(input.metadata) : null, ctx.iso()],
    )
    return (await ctx.getCatalog(id))!
  
}

export async function getCatalog(ctx: StoreContext, id: string): Promise<CatalogRow | null> {
    const row = await ctx.db.get<CatalogSql>('SELECT * FROM payvora_catalogs WHERE id=?', [id])
    return row ? mapCatalog(row) : null
  
}

export async function updateCatalog(ctx: StoreContext, id: string, patch: { status?: CatalogStatus; configHash?: string | null; publishedAt?: string | null }): Promise<void> {
    const sets: string[] = []
    const values: unknown[] = []
    if (patch.status !== undefined) {
      sets.push('status=?')
      values.push(patch.status)
    }
    if (patch.configHash !== undefined) {
      sets.push('config_hash=?')
      values.push(patch.configHash)
    }
    if (patch.publishedAt !== undefined) {
      sets.push('published_at=?')
      values.push(patch.publishedAt)
    }
    if (!sets.length) return
    values.push(id)
    await ctx.db.run(`UPDATE payvora_catalogs SET ${sets.join(', ')} WHERE id=?`, values)
  
}

export async function archiveOtherDefaults(ctx: StoreContext, exceptId: string): Promise<void> {
    await ctx.db.run(`UPDATE payvora_catalogs SET status='archived' WHERE status='published' AND is_overlay=0 AND id<>?`, [exceptId])
  
}

export async function publishedDefault(ctx: StoreContext): Promise<CatalogRow | null> {
    const row = await ctx.db.get<CatalogSql>(`SELECT * FROM payvora_catalogs WHERE status='published' AND is_overlay=0 ORDER BY version DESC LIMIT 1`)
    return row ? mapCatalog(row) : null
  
}

export async function activeOverlay(ctx: StoreContext, nowIsoValue: string): Promise<CatalogRow | null> {
    const row = await ctx.db.get<CatalogSql>(
      `SELECT * FROM payvora_catalogs WHERE status='published' AND is_overlay=1 AND overlay_starts_at IS NOT NULL AND overlay_ends_at IS NOT NULL AND overlay_starts_at<=? AND overlay_ends_at>=? ORDER BY version DESC LIMIT 1`,
      [nowIsoValue, nowIsoValue],
    )
    return row ? mapCatalog(row) : null
  
}

export async function insertCatalogEntry(ctx: StoreContext, input: Omit<CatalogEntryRow, 'id' | 'configHash' | 'createdAt'>): Promise<CatalogEntryRow> {
    const id = createId('ent')
    await ctx.db.run(
      `INSERT INTO payvora_catalog_entries (
        id, catalog_id, plan_id, display_order, visibility, credits_per_period, prices_json, overage_json, topup_json, rollover_policy_json, discount_rules_json, trial_config_json, annual_credit_release_mode, tax_code, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, input.catalogId, input.planId, input.displayOrder, input.visibility, input.creditsPerPeriod, JSON.stringify(input.prices), input.overage ? JSON.stringify(input.overage) : null, input.topup ? JSON.stringify(input.topup) : null, input.rolloverPolicy ? JSON.stringify(input.rolloverPolicy) : null, input.discountRules ? JSON.stringify(input.discountRules) : null, input.trialConfig ? JSON.stringify(input.trialConfig) : null, input.annualCreditReleaseMode, input.taxCode, ctx.iso()],
    )
    return (await ctx.getCatalogEntry(id))!
  
}

export async function updateCatalogEntry(ctx: StoreContext, id: string, input: Omit<CatalogEntryRow, 'id' | 'catalogId' | 'createdAt'>): Promise<void> {
    await ctx.db.run(
      `UPDATE payvora_catalog_entries SET plan_id=?, display_order=?, visibility=?, credits_per_period=?, prices_json=?, overage_json=?, topup_json=?, rollover_policy_json=?, discount_rules_json=?, trial_config_json=?, annual_credit_release_mode=?, tax_code=?, config_hash=? WHERE id=?`,
      [input.planId, input.displayOrder, input.visibility, input.creditsPerPeriod, JSON.stringify(input.prices), input.overage ? JSON.stringify(input.overage) : null, input.topup ? JSON.stringify(input.topup) : null, input.rolloverPolicy ? JSON.stringify(input.rolloverPolicy) : null, input.discountRules ? JSON.stringify(input.discountRules) : null, input.trialConfig ? JSON.stringify(input.trialConfig) : null, input.annualCreditReleaseMode, input.taxCode, input.configHash, id],
    )
  
}

export async function getCatalogEntry(ctx: StoreContext, id: string): Promise<CatalogEntryRow | null> {
    const row = await ctx.db.get<CatalogEntrySql>('SELECT * FROM payvora_catalog_entries WHERE id=?', [id])
    return row ? mapCatalogEntry(row) : null
  
}

export async function listCatalogEntries(ctx: StoreContext, catalogId: string): Promise<CatalogEntryRow[]> {
    const rows = await ctx.db.all<CatalogEntrySql>('SELECT * FROM payvora_catalog_entries WHERE catalog_id=? ORDER BY display_order ASC, plan_id ASC', [catalogId])
    return rows.map(mapCatalogEntry)
  
}

export async function deleteCatalog(ctx: StoreContext, id: string): Promise<void> {
    await ctx.db.run('DELETE FROM payvora_catalog_entries WHERE catalog_id=?', [id])
    await ctx.db.run('DELETE FROM payvora_catalogs WHERE id=?', [id])
  
}
