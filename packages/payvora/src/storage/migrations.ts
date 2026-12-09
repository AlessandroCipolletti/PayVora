import { createId } from '../ids.js'
import type { CurrencyPriceRow } from './rows.js'
import { schemaSql } from './schema.js'
import type { SqlDriver } from './driver.js'
import { addColumn, ensureIndex, jsonText, quoteIdent } from './sql.js'

export interface MigrationHost {
  db: SqlDriver
  migrated: boolean
  iso(): string
  schemaVersion(): Promise<number>
  upsertPackagePrice(packageId: string, currency: string, amountCents: number): Promise<CurrencyPriceRow>
  upsertOneTimeAmount(offerId: string, currency: string, amountCents: number, creditsGranted?: number): Promise<CurrencyPriceRow>
  upsertPlanTopUp(planId: string, currency: string, amountCents: number, credits: number): Promise<CurrencyPriceRow>
}

export async function runMigrations(host: MigrationHost): Promise<void> {
    await host.db.exec(schemaSql(host.db.dialect))
    let version = await host.schemaVersion()
    if (version < 1) {
      await host.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [1, host.iso()])
      version = 1
    }
    if (version < 2) {
      await addColumn(host.db, 'payvora_accounts', 'stripe_schedule_id', host.db.dialect === 'mysql' ? 'VARCHAR(64)' : 'TEXT')
      await host.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [2, host.iso()])
      version = 2
    }
    if (version < 3) {
      await addColumn(host.db, 'payvora_payment_attempts', 'checkout_url', 'TEXT')
      await host.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [3, host.iso()])
      version = 3
    }
    if (version < 4) {
      await addColumn(host.db, 'payvora_jobs', 'lease_until', 'TEXT')
      await addColumn(host.db, 'payvora_jobs', 'lease_owner', 'TEXT')
      await addColumn(host.db, 'payvora_jobs', 'attempt_token', 'INTEGER NOT NULL DEFAULT 0')
      await addColumn(host.db, 'payvora_orders', 'dispute_status', 'TEXT')
      await addColumn(host.db, 'payvora_payment_logs', 'plan_id', 'TEXT')
      await addColumn(host.db, 'payvora_payment_logs', 'package_id', 'TEXT')
      await addColumn(host.db, 'payvora_payment_logs', 'one_time_price_id', 'TEXT')
      await addColumn(host.db, 'payvora_payment_logs', 'channel', 'TEXT')
      await host.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [4, host.iso()])
      version = 4
    }
    if (version < 5) {
      await addColumn(host.db, 'payvora_quotes', 'one_time_price_id', 'TEXT')
      await addColumn(host.db, 'payvora_quotes', 'account_id', 'TEXT')
      await addColumn(host.db, 'payvora_quotes', 'quote_kind', 'TEXT')
      await addColumn(host.db, 'payvora_challenges', 'purchase_id', 'TEXT')
      await host.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [5, host.iso()])
      version = 5
    }
    if (version < 6) {
      await addColumn(host.db, 'payvora_webhook_inbox', 'status', "VARCHAR(32) NOT NULL DEFAULT 'received'")
      await addColumn(host.db, 'payvora_webhook_inbox', 'error_message', 'TEXT')
      await addColumn(host.db, 'payvora_accounts', 'email', 'TEXT')
      await addColumn(host.db, 'payvora_accounts', 'name', 'TEXT')
      await addColumn(host.db, 'payvora_accounts', 'metadata_json', 'TEXT')
      await host.db.run(`UPDATE payvora_webhook_inbox SET status = CASE WHEN handled_at IS NULL THEN 'received' ELSE 'handled' END WHERE status IS NULL OR status = ''`)
      await host.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [6, host.iso()])
      version = 6
    }
    if (version < 7) {
      await addColumn(host.db, 'payvora_outbox', 'account_id', 'TEXT')
      await addColumn(host.db, 'payvora_outbox', 'status', "VARCHAR(32) NOT NULL DEFAULT 'pending'")
      await addColumn(host.db, 'payvora_outbox', 'attempts', 'INTEGER NOT NULL DEFAULT 0')
      await addColumn(host.db, 'payvora_outbox', 'max_attempts', 'INTEGER NOT NULL DEFAULT 8')
      await addColumn(host.db, 'payvora_outbox', 'next_attempt_at', 'TEXT')
      await addColumn(host.db, 'payvora_outbox', 'last_error', 'TEXT')
      await addColumn(host.db, 'payvora_outbox', 'lease_until', 'TEXT')
      await addColumn(host.db, 'payvora_outbox', 'lease_owner', 'TEXT')
      await addColumn(host.db, 'payvora_outbox', 'correlation_id', 'TEXT')
      await host.db.run(`UPDATE payvora_outbox SET status='published' WHERE published_at IS NOT NULL AND (status IS NULL OR status='' OR status='pending')`)
      await host.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [7, host.iso()])
      version = 7
    }
    if (version < 8) {
      await addColumn(host.db, 'payvora_accounts', 'canceled_reason_code', 'TEXT')
      await addColumn(host.db, 'payvora_accounts', 'canceled_custom_reason', 'TEXT')
      await addColumn(host.db, 'payvora_accounts', 'canceled_at', 'TEXT')
      await addColumn(host.db, 'payvora_accounts', 'paused_at', 'TEXT')
      await addColumn(host.db, 'payvora_accounts', 'pause_starts_at', 'TEXT')
      await addColumn(host.db, 'payvora_accounts', 'pause_ends_at', 'TEXT')
      await addColumn(host.db, 'payvora_accounts', 'last_pause_used_at', 'TEXT')
      await addColumn(host.db, 'payvora_accounts', 'last_save_offer_at', 'TEXT')
      await host.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [8, host.iso()])
      version = 8
    }
    if (version < 9) {
      await addColumn(host.db, 'payvora_plans', 'rollover_policy_json', 'TEXT')
      await addColumn(host.db, 'payvora_accounts', 'spending_limit_credits', 'INTEGER')
      await addColumn(host.db, 'payvora_accounts', 'spending_limit_period', 'TEXT')
      const balances = await host.db.all<{ account_id: string; credits_balance: number }>('SELECT account_id, credits_balance FROM payvora_accounts WHERE credits_balance > 0')
      for (const row of balances) {
        const existing = await host.db.get('SELECT id FROM payvora_credit_lots WHERE account_id=? LIMIT 1', [row.account_id])
        if (existing) continue
        const ts = host.iso()
        await host.db.run(
          `INSERT INTO payvora_credit_lots (id, account_id, bucket, initial_amount, remaining_amount, frozen, source_type, created_at, updated_at) VALUES (?, ?, 'plan', ?, ?, 0, 'backfill', ?, ?)`,
          [createId('lot'), row.account_id, Number(row.credits_balance), Number(row.credits_balance), ts, ts],
        )
      }
      await host.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [9, host.iso()])
      version = 9
    }
    if (version < 10) {
      await addColumn(host.db, 'payvora_payment_logs', 'refunded_amount_cents', 'INTEGER NOT NULL DEFAULT 0')
      await addColumn(host.db, 'payvora_payment_logs', 'disputed_amount_cents', 'INTEGER NOT NULL DEFAULT 0')
      await addColumn(host.db, 'payvora_payment_logs', 'dispute_status', 'TEXT')
      await addColumn(host.db, 'payvora_payment_logs', 'reporting_currency', 'TEXT')
      await addColumn(host.db, 'payvora_payment_logs', 'reporting_amount_cents', 'INTEGER')
      await addColumn(host.db, 'payvora_payment_logs', 'reporting_refunded_cents', 'INTEGER')
      await addColumn(host.db, 'payvora_payment_logs', 'reporting_disputed_cents', 'INTEGER')
      await addColumn(host.db, 'payvora_purchases', 'dispute_status', 'TEXT')
      await addColumn(host.db, 'payvora_discount_codes', 'duration', "TEXT NOT NULL DEFAULT 'once'")
      await addColumn(host.db, 'payvora_discount_codes', 'duration_in_months', 'INTEGER')
      await addColumn(host.db, 'payvora_discount_codes', 'restricted_plan_ids_json', 'TEXT')
      await addColumn(host.db, 'payvora_discount_codes', 'policy', "TEXT NOT NULL DEFAULT 'always'")
      await addColumn(host.db, 'payvora_discount_codes', 'applies_to_one_time', 'INTEGER NOT NULL DEFAULT 0')
      await host.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [10, host.iso()])
      version = 10
    }
    if (version < 11) {
      await addColumn(host.db, 'payvora_plans', 'overage_mode', "TEXT NOT NULL DEFAULT 'auto_top_up'")
      await addColumn(host.db, 'payvora_plans', 'stripe_meter_id', 'TEXT')
      await addColumn(host.db, 'payvora_plans', 'stripe_meter_event_name', 'TEXT')
      await addColumn(host.db, 'payvora_plans', 'billing_threshold_minor', 'INTEGER')
      await addColumn(host.db, 'payvora_accounts', 'overage_enabled', 'INTEGER NOT NULL DEFAULT 0')
      await addColumn(host.db, 'payvora_accounts', 'metered_overage_credits', 'INTEGER NOT NULL DEFAULT 0')
      await host.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [11, host.iso()])
      version = 11
    }
    if (version < 12) {
      await addColumn(host.db, 'payvora_plans', 'visibility', "TEXT NOT NULL DEFAULT 'public'")
      await addColumn(host.db, 'payvora_plan_prices', 'interval_count', 'INTEGER NOT NULL DEFAULT 1')
      await addColumn(host.db, 'payvora_accounts', 'manual_plan_label', 'TEXT')
      await addColumn(host.db, 'payvora_accounts', 'manual_plan_expires_at', 'TEXT')
      await addColumn(host.db, 'payvora_accounts', 'blocked_at', 'TEXT')
      await host.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [12, host.iso()])
      version = 12
    }
    if (version < 13) {
      await host.db.exec(`CREATE TABLE IF NOT EXISTS payvora_trials (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        status TEXT NOT NULL,
        setup_intent_id TEXT,
        payment_method_id TEXT,
        card_fingerprint TEXT,
        card_funding TEXT,
        target_plan_id TEXT,
        target_interval TEXT,
        currency TEXT,
        trial_credits INTEGER NOT NULL DEFAULT 0,
        starts_at TEXT,
        ends_at TEXT,
        reminder_sent_at TEXT,
        charge_attempts INTEGER NOT NULL DEFAULT 0,
        next_charge_at TEXT,
        last_decline_code TEXT,
        step_down_plan_id TEXT,
        auto_charge_discount_code TEXT,
        cancel_reason TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`)
      await host.db.exec(`CREATE TABLE IF NOT EXISTS payvora_trial_signals (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        setup_intent_id TEXT,
        card_fingerprint TEXT,
        decline_code TEXT,
        created_at TEXT NOT NULL
      )`)
      await host.db.exec('CREATE INDEX IF NOT EXISTS idx_payvora_trials_account ON payvora_trials(account_id)')
      await host.db.exec('CREATE INDEX IF NOT EXISTS idx_payvora_trial_signals_account ON payvora_trial_signals(account_id)')
      await host.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [13, host.iso()])
      version = 13
    }
    if (version < 14) {
      await addColumn(host.db, 'payvora_accounts', 'catalog_id', 'TEXT')
      await addColumn(host.db, 'payvora_accounts', 'catalog_entry_id', 'TEXT')
      await host.db.exec(`CREATE TABLE IF NOT EXISTS payvora_catalogs (
        id TEXT PRIMARY KEY,
        version INTEGER NOT NULL UNIQUE,
        name TEXT NOT NULL,
        status TEXT NOT NULL,
        parent_catalog_id TEXT,
        is_overlay INTEGER NOT NULL DEFAULT 0,
        overlay_starts_at TEXT,
        overlay_ends_at TEXT,
        config_hash TEXT,
        metadata_json TEXT,
        created_at TEXT NOT NULL,
        published_at TEXT
      )`)
      await host.db.exec(`CREATE TABLE IF NOT EXISTS payvora_catalog_entries (
        id TEXT PRIMARY KEY,
        catalog_id TEXT NOT NULL,
        plan_id TEXT NOT NULL,
        display_order INTEGER NOT NULL DEFAULT 0,
        visibility TEXT NOT NULL DEFAULT 'public',
        credits_per_period INTEGER NOT NULL,
        prices_json TEXT NOT NULL,
        overage_json TEXT,
        topup_json TEXT,
        rollover_policy_json TEXT,
        discount_rules_json TEXT,
        trial_config_json TEXT,
        config_hash TEXT,
        created_at TEXT NOT NULL,
        UNIQUE(catalog_id, plan_id)
      )`)
      await host.db.exec('CREATE INDEX IF NOT EXISTS idx_payvora_catalog_entries_catalog ON payvora_catalog_entries(catalog_id)')
      await host.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [14, host.iso()])
      version = 14
    }
    if (version < 15) {
      await host.db.exec(`CREATE TABLE IF NOT EXISTS payvora_voucher_batches (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        credits_amount INTEGER NOT NULL,
        grant_mode TEXT NOT NULL,
        expires_at TEXT,
        disabled_at TEXT,
        revoked_at TEXT,
        metadata_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`)
      await host.db.exec(`CREATE TABLE IF NOT EXISTS payvora_vouchers (
        id TEXT PRIMARY KEY,
        batch_id TEXT NOT NULL,
        code TEXT NOT NULL UNIQUE,
        max_redemptions INTEGER NOT NULL,
        redemption_count INTEGER NOT NULL DEFAULT 0,
        recipient_hint TEXT,
        disabled_at TEXT,
        revoked_at TEXT,
        created_at TEXT NOT NULL
      )`)
      await host.db.exec(`CREATE TABLE IF NOT EXISTS payvora_voucher_redemptions (
        id TEXT PRIMARY KEY,
        voucher_id TEXT NOT NULL,
        batch_id TEXT NOT NULL,
        account_id TEXT NOT NULL,
        lot_id TEXT,
        credits_granted INTEGER NOT NULL,
        ended_at TEXT,
        revoked_at TEXT,
        created_at TEXT NOT NULL,
        UNIQUE(batch_id, account_id)
      )`)
      await host.db.exec('CREATE INDEX IF NOT EXISTS idx_payvora_vouchers_batch ON payvora_vouchers(batch_id)')
      await host.db.exec('CREATE INDEX IF NOT EXISTS idx_payvora_voucher_redemptions_batch ON payvora_voucher_redemptions(batch_id)')
      await host.db.exec('CREATE INDEX IF NOT EXISTS idx_payvora_voucher_redemptions_account ON payvora_voucher_redemptions(account_id)')
      await host.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [15, host.iso()])
      version = 15
    }
    if (version < 16) {
      await host.db.exec(`CREATE TABLE IF NOT EXISTS payvora_credit_reservations (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        amount INTEGER NOT NULL,
        captured_amount INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL,
        reason TEXT,
        idempotency_key TEXT NOT NULL UNIQUE,
        allocations_json TEXT NOT NULL,
        expires_at TEXT,
        settled_at TEXT,
        metadata_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`)
      await host.db.exec('CREATE INDEX IF NOT EXISTS idx_payvora_reservations_account_status ON payvora_credit_reservations(account_id, status)')
      await host.db.exec('CREATE INDEX IF NOT EXISTS idx_payvora_reservations_status_expires ON payvora_credit_reservations(status, expires_at)')
      await host.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [16, host.iso()])
      version = 16
    }
    if (version < 17) {
      await addColumn(host.db, 'payvora_accounts', 'credit_debt', 'INTEGER NOT NULL DEFAULT 0')
      await host.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [17, host.iso()])
      version = 17
    }
    if (version < 18) {
      await addColumn(host.db, 'payvora_plans', 'annual_credit_release_mode', "TEXT NOT NULL DEFAULT 'upfront'")
      await addColumn(host.db, 'payvora_catalog_entries', 'annual_credit_release_mode', "TEXT NOT NULL DEFAULT 'upfront'")
      await host.db.exec(`CREATE TABLE IF NOT EXISTS payvora_credit_drips (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        stripe_subscription_id TEXT,
        plan_id TEXT NOT NULL,
        catalog_entry_id TEXT,
        credits_per_drip INTEGER NOT NULL,
        total_drips INTEGER NOT NULL,
        drips_issued INTEGER NOT NULL DEFAULT 0,
        period_start TEXT NOT NULL,
        period_end TEXT,
        next_drip_at TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`)
      await host.db.exec('CREATE INDEX IF NOT EXISTS idx_payvora_drips_status_next ON payvora_credit_drips(status, next_drip_at)')
      await host.db.exec('CREATE INDEX IF NOT EXISTS idx_payvora_drips_account_status ON payvora_credit_drips(account_id, status)')
      await host.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [18, host.iso()])
      version = 18
    }
    if (version < 19) {
      await addColumn(host.db, 'payvora_accounts', 'seat_quantity', 'INTEGER NOT NULL DEFAULT 1')
      await addColumn(host.db, 'payvora_plans', 'credits_scale_with_seats', 'INTEGER NOT NULL DEFAULT 0')
      const intervalCol = quoteIdent(host.db, 'interval')
      await host.db.exec(`CREATE TABLE IF NOT EXISTS payvora_addons (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        description TEXT,
        credits_per_period INTEGER NOT NULL DEFAULT 0,
        currency TEXT NOT NULL DEFAULT 'usd',
        amount_cents INTEGER NOT NULL,
        ${intervalCol} TEXT NOT NULL,
        interval_count INTEGER NOT NULL DEFAULT 1,
        visibility TEXT NOT NULL DEFAULT 'public',
        stripe_product_id TEXT,
        stripe_price_id TEXT,
        synced_amount_cents INTEGER,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`)
      await host.db.exec(`CREATE TABLE IF NOT EXISTS payvora_account_addons (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        addon_id TEXT NOT NULL,
        stripe_subscription_item_id TEXT,
        quantity INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(account_id, addon_id)
      )`)
      await host.db.exec('CREATE INDEX IF NOT EXISTS idx_payvora_account_addons_account ON payvora_account_addons(account_id, status)')
      await host.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [19, host.iso()])
      version = 19
    }
    if (version < 20) {
      await ensureIndex(host.db, 'payvora_webhook_inbox', 'CREATE INDEX IF NOT EXISTS idx_payvora_webhook_inbox_status_handled ON payvora_webhook_inbox(status, handled_at)')
      await ensureIndex(host.db, 'payvora_outbox', 'CREATE INDEX IF NOT EXISTS idx_payvora_outbox_status_published ON payvora_outbox(status, published_at)')
      await ensureIndex(host.db, 'payvora_challenges', 'CREATE INDEX IF NOT EXISTS idx_payvora_challenges_expires ON payvora_challenges(expires_at)')
      await ensureIndex(host.db, 'payvora_credit_reservations', 'CREATE INDEX IF NOT EXISTS idx_payvora_reservations_status_settled ON payvora_credit_reservations(status, settled_at)')
      await host.db.run('INSERT INTO payvora_schema_migrations (version, applied_at) VALUES (?, ?)', [20, host.iso()])
      version = 20
    }
    await backfillPaymentLogKeys(host)
    await backfillCatalogPrices(host)
    host.migrated = true
}

async function backfillPaymentLogKeys(host: MigrationHost): Promise<void> {
    const plan = jsonText(host.db, 'planId')
    const pack = jsonText(host.db, 'packageId')
    const price = jsonText(host.db, 'priceId')
    const channelFromType = host.db.dialect === 'postgres' ? `substring(type from 7)` : `substr(type, 7)`
    await host.db.run(
      `UPDATE payvora_payment_logs SET plan_id = ${plan} WHERE plan_id IS NULL AND metadata_json IS NOT NULL AND ${plan} IS NOT NULL`,
    )
    await host.db.run(
      `UPDATE payvora_payment_logs SET package_id = ${pack} WHERE package_id IS NULL AND metadata_json IS NOT NULL AND ${pack} IS NOT NULL`,
    )
    await host.db.run(
      `UPDATE payvora_payment_logs SET one_time_price_id = ${price} WHERE one_time_price_id IS NULL AND metadata_json IS NOT NULL AND ${price} IS NOT NULL`,
    )
    await host.db.run(
      `UPDATE payvora_payment_logs SET channel = CASE
         WHEN type LIKE 'order_%' THEN ${channelFromType}
         WHEN type = 'auto_top_up' THEN 'auto_top_up'
         WHEN type IN ('initial', 'credit_package', 'one_time') THEN 'checkout'
         WHEN type IN ('renewal', 'upgrade') THEN 'invoice'
         ELSE channel
       END
       WHERE channel IS NULL AND type IS NOT NULL`,
    )
}

async function backfillCatalogPrices(host: MigrationHost): Promise<void> {
    const packs = await host.db.all<any>('SELECT id, currency, amount_cents FROM payvora_credit_packages')
    for (const pack of packs) {
      const existing = await host.db.get('SELECT id FROM payvora_credit_package_prices WHERE package_id=? AND currency=?', [pack.id, pack.currency])
      if (!existing) await host.upsertPackagePrice(pack.id, pack.currency, Number(pack.amount_cents))
    }
    const offers = await host.db.all<any>('SELECT id, currency, amount_cents, credits_granted FROM payvora_one_time_prices')
    for (const offer of offers) {
      const existing = await host.db.get('SELECT id FROM payvora_one_time_amounts WHERE offer_id=? AND currency=?', [offer.id, offer.currency])
      if (!existing) await host.upsertOneTimeAmount(offer.id, offer.currency, Number(offer.amount_cents), Number(offer.credits_granted ?? 0))
    }
    const plans = await host.db.all<any>('SELECT id, currency, top_up_pack_amount_cents, top_up_pack_credits FROM payvora_plans WHERE top_up_pack_amount_cents IS NOT NULL AND top_up_pack_amount_cents > 0')
    for (const plan of plans) {
      const existing = await host.db.get('SELECT id FROM payvora_plan_topup_prices WHERE plan_id=? AND currency=?', [plan.id, plan.currency])
      if (!existing) await host.upsertPlanTopUp(plan.id, plan.currency, Number(plan.top_up_pack_amount_cents), Number(plan.top_up_pack_credits ?? 0))
    }
}
