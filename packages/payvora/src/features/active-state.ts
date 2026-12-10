import type { SqlDriver } from '../storage/driver.js'
import { readMigrationStatus } from '../storage/migrations.js'
import { FEATURE_IDS, FEATURES, type FeatureId } from './registry.js'

export interface DormantFeature {
  feature: FeatureId
  active: boolean
  liveState: string
}

function total(row: Record<string, unknown> | undefined): number {
  if (!row) {
    return 0
  }
  const found = Object.entries(row).find(([key]) => key.toLowerCase() === 'total')
  return found ? Number(found[1]) : 0
}

async function count(db: SqlDriver, sql: string, params: unknown[] = []): Promise<number> {
  try {
    const row = await db.get<Record<string, unknown>>(sql, params)
    return total(row)
  } catch {
    return 0
  }
}

export async function activeDataCount(db: SqlDriver, feature: FeatureId, now: string): Promise<number> {
  if (feature === 'credit-reservations') {
    return count(db, "SELECT COUNT(*) AS total FROM payvora_credit_reservations WHERE status = 'held'")
  }
  if (feature === 'credit-debt') {
    return count(db, 'SELECT COUNT(*) AS total FROM payvora_accounts WHERE credit_debt > 0')
  }
  if (feature === 'guest-orders') {
    return count(db, "SELECT COUNT(*) AS total FROM payvora_orders WHERE payment_status = 'unpaid'")
  }
  if (feature === 'custom-contracts') {
    return count(db, "SELECT COUNT(*) AS total FROM payvora_custom_contracts WHERE status IN ('pending', 'active')")
  }
  if (feature === 'trials') {
    return count(db, "SELECT COUNT(*) AS total FROM payvora_trials WHERE status IN ('active', 'pending_card', 'converting')")
  }
  if (feature === 'vouchers') {
    return count(db, `SELECT COUNT(*) AS total
      FROM payvora_voucher_redemptions r
      JOIN payvora_voucher_batches b ON b.id = r.batch_id
      WHERE r.ended_at IS NULL AND r.revoked_at IS NULL AND b.revoked_at IS NULL AND b.disabled_at IS NULL
        AND (b.expires_at IS NULL OR b.expires_at > ?)`, [now])
  }
  if (feature === 'credit-drips') {
    return count(db, "SELECT COUNT(*) AS total FROM payvora_credit_drips WHERE status = 'active'")
  }
  if (feature === 'addons') {
    return count(db, "SELECT COUNT(*) AS total FROM payvora_account_addons WHERE status = 'active'")
  }
  if (feature === 'seats') {
    return count(db, 'SELECT COUNT(*) AS total FROM payvora_accounts WHERE seat_quantity > 1')
  }
  return 0
}

async function hasActiveData(db: SqlDriver, feature: FeatureId, now: string): Promise<boolean> {
  const rows = await activeDataCount(db, feature, now)
  return rows > 0
}

export async function dormantFeatures(db: SqlDriver, configured: readonly FeatureId[], now: string): Promise<DormantFeature[]> {
  const selected = new Set<string>(configured)
  const report = await readMigrationStatus(db, 'all')
  const dormant: DormantFeature[] = []
  for (const row of report.features) {
    if (row.feature === 'core' || !row.applied || selected.has(row.feature)) {
      continue
    }
    const feature = row.feature as FeatureId
    const definition = FEATURES[feature]
    if (!definition || definition.liveState === 'Nothing blocks disable.') {
      dormant.push({ feature, active: false, liveState: definition?.liveState ?? 'Nothing blocks disable.' })
      continue
    }
    const active = await hasActiveData(db, feature, now)
    dormant.push({ feature, active, liveState: definition.liveState })
  }
  return dormant
}

export function activeStateMessage(items: readonly DormantFeature[]): string {
  return items
    .filter((item) => item.active)
    .map((item) => `"${item.feature}" is migrated but not configured and still has active data. ${item.liveState} Add '${item.feature}' to PAYVORA_FEATURES or features, or remove that data.`)
    .join(' ')
}

function field(row: Record<string, unknown>, key: string): string {
  const found = Object.entries(row).find(([name]) => name.toLowerCase() === key)
  return found ? String(found[1]) : ''
}

export async function incompleteActivations(db: SqlDriver): Promise<FeatureId[]> {
  try {
    const rows = await db.all<Record<string, unknown>>('SELECT feature, activation_status FROM payvora_features')
    const incomplete: FeatureId[] = []
    for (const row of rows) {
      const feature = field(row, 'feature')
      const status = field(row, 'activation_status')
      if (feature === 'core' || status === 'complete') {
        continue
      }
      if ((FEATURE_IDS as readonly string[]).includes(feature)) {
        incomplete.push(feature as FeatureId)
      }
    }
    return incomplete
  } catch {
    return []
  }
}

export function incompleteActivationMessage(features: readonly FeatureId[]): string {
  return features
    .map((feature) => `Feature "${feature}" activation is incomplete. Run payvora features enable ${feature} --apply.`)
    .join(' ')
}
