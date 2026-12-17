import type { TrialSql } from '../sql-rows.js'
import { createId } from '../../ids.js'
import { mapTrial } from '../mappers.js'
import type { StoreContext } from '../context.js'
import type { TrialRow } from '../rows.js'

export async function insertTrial(ctx: StoreContext, input: { accountId: string; status: string; setupIntentId?: string | null; targetPlanId?: string | null; targetInterval?: string | null; currency?: string | null; trialCredits?: number; stepDownPlanId?: string | null; autoChargeDiscountCode?: string | null }): Promise<TrialRow> {
    const id = createId('trl')
    const ts = ctx.iso()
    await ctx.db.run(
      `INSERT INTO payvora_trials (
        id, account_id, status, setup_intent_id, target_plan_id, target_interval, currency, trial_credits,
        step_down_plan_id, auto_charge_discount_code, charge_attempts, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      [id, input.accountId, input.status, input.setupIntentId ?? null, input.targetPlanId ?? null, input.targetInterval ?? null, input.currency ?? null, input.trialCredits ?? 0, input.stepDownPlanId ?? null, input.autoChargeDiscountCode ?? null, ts, ts],
    )
    return (await ctx.getTrial(id))!
  
}

export async function updateTrial(ctx: StoreContext, id: string, patch: Partial<TrialRow>): Promise<void> {
    const columns: Array<[keyof TrialRow, string]> = [
      ['status', 'status'],
      ['setupIntentId', 'setup_intent_id'],
      ['paymentMethodId', 'payment_method_id'],
      ['cardFingerprint', 'card_fingerprint'],
      ['cardFunding', 'card_funding'],
      ['targetPlanId', 'target_plan_id'],
      ['targetInterval', 'target_interval'],
      ['currency', 'currency'],
      ['trialCredits', 'trial_credits'],
      ['startsAt', 'starts_at'],
      ['endsAt', 'ends_at'],
      ['reminderSentAt', 'reminder_sent_at'],
      ['chargeAttempts', 'charge_attempts'],
      ['nextChargeAt', 'next_charge_at'],
      ['lastDeclineCode', 'last_decline_code'],
      ['stepDownPlanId', 'step_down_plan_id'],
      ['autoChargeDiscountCode', 'auto_charge_discount_code'],
      ['cancelReason', 'cancel_reason'],
    ]
    const sets: string[] = []
    const params: unknown[] = []
    for (const [key, column] of columns) {
      if (patch[key] !== undefined) {
        sets.push(`${column}=?`)
        params.push(patch[key])
      }
    }
    if (!sets.length) return
    sets.push('updated_at=?')
    params.push(ctx.iso(), id)
    await ctx.db.run(`UPDATE payvora_trials SET ${sets.join(', ')} WHERE id=?`, params)
  
}

export async function getTrial(ctx: StoreContext, id: string): Promise<TrialRow | null> {
    const row = await ctx.db.get<TrialSql>('SELECT * FROM payvora_trials WHERE id=?', [id])
    return row ? mapTrial(row) : null
  
}

export async function getTrialBySetupIntent(ctx: StoreContext, setupIntentId: string): Promise<TrialRow | null> {
    const row = await ctx.db.get<TrialSql>('SELECT * FROM payvora_trials WHERE setup_intent_id=? ORDER BY created_at DESC LIMIT 1', [setupIntentId])
    return row ? mapTrial(row) : null
  
}

export async function findOpenTrial(ctx: StoreContext, accountId: string): Promise<TrialRow | null> {
    const row = await ctx.db.get<TrialSql>("SELECT * FROM payvora_trials WHERE account_id=? AND status IN ('pending_card', 'active', 'converting') ORDER BY created_at DESC LIMIT 1", [accountId])
    return row ? mapTrial(row) : null
  
}

export async function listTrialsForAccount(ctx: StoreContext, accountId: string): Promise<TrialRow[]> {
    const rows = await ctx.db.all<TrialSql>('SELECT * FROM payvora_trials WHERE account_id=? ORDER BY created_at DESC, id DESC', [accountId])
    return rows.map(mapTrial)
  
}

export async function listTrialsNeedingReminder(ctx: StoreContext, reminderBeforeIso: string, nowIsoValue: string): Promise<TrialRow[]> {
    const rows = await ctx.db.all<TrialSql>(
      "SELECT * FROM payvora_trials WHERE status='active' AND reminder_sent_at IS NULL AND ends_at IS NOT NULL AND ends_at <= ? AND ends_at > ? ORDER BY ends_at, id",
      [reminderBeforeIso, nowIsoValue],
    )
    return rows.map(mapTrial)
  
}

export async function listTrialsDueForCharge(ctx: StoreContext, nowIsoValue: string): Promise<TrialRow[]> {
    const rows = await ctx.db.all<TrialSql>(
      `SELECT * FROM payvora_trials WHERE (
        (status='active' AND ends_at IS NOT NULL AND ends_at <= ?)
        OR (status='converting' AND next_charge_at IS NOT NULL AND next_charge_at <= ?)
      ) ORDER BY ends_at, id`,
      [nowIsoValue, nowIsoValue],
    )
    return rows.map(mapTrial)
  
}

export async function insertTrialSignal(ctx: StoreContext, input: { accountId: string; setupIntentId?: string | null; cardFingerprint?: string | null; declineCode?: string | null }): Promise<void> {
    await ctx.db.run(
      'INSERT INTO payvora_trial_signals (id, account_id, setup_intent_id, card_fingerprint, decline_code, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [createId('sig'), input.accountId, input.setupIntentId ?? null, input.cardFingerprint ?? null, input.declineCode ?? null, ctx.iso()],
    )
  
}

export async function countTrialSignals(ctx: StoreContext, accountId: string): Promise<number> {
    const row = await ctx.db.get<{ total: number | string | null }>('SELECT COUNT(*) AS total FROM payvora_trial_signals WHERE account_id=?', [accountId])
    return Number(row?.total ?? 0)
  
}
