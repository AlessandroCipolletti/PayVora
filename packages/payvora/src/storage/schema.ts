export type SchemaDialect = 'sqlite' | 'postgres' | 'mysql'

const BASE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS payvora_schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS payvora_plans (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  credits_per_period INTEGER NOT NULL,
  display_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  currency TEXT NOT NULL DEFAULT 'usd',
  full_monthly_list_amount_cents INTEGER NOT NULL DEFAULT 0,
  discounted_monthly_amount_cents INTEGER NOT NULL DEFAULT 0,
  annual_display_monthly_amount_cents INTEGER NOT NULL DEFAULT 0,
  stripe_product_id TEXT,
  top_up_pack_credits INTEGER NOT NULL DEFAULT 1000,
  top_up_pack_amount_cents INTEGER,
  stripe_top_up_price_id TEXT,
  top_up_synced_amount_cents INTEGER,
  rollover_policy_json TEXT,
  overage_mode TEXT NOT NULL DEFAULT 'auto_top_up',
  stripe_meter_id TEXT,
  stripe_meter_event_name TEXT,
  billing_threshold_minor INTEGER,
  visibility TEXT NOT NULL DEFAULT 'public',
  annual_credit_release_mode TEXT NOT NULL DEFAULT 'upfront',
  credits_scale_with_seats INTEGER NOT NULL DEFAULT 0,
  tax_code TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS payvora_plan_prices (
  id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL,
  currency TEXT NOT NULL,
  interval TEXT NOT NULL,
  interval_count INTEGER NOT NULL DEFAULT 1,
  promotional_amount_cents INTEGER NOT NULL,
  list_amount_cents INTEGER NOT NULL,
  stripe_price_id TEXT,
  synced_amount_cents INTEGER,
  active INTEGER NOT NULL DEFAULT 1,
  tax_behavior TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(plan_id, currency, interval)
);
CREATE TABLE IF NOT EXISTS payvora_plan_overage_prices (
  id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL,
  currency TEXT NOT NULL,
  interval TEXT NOT NULL,
  unit_amount_minor INTEGER NOT NULL,
  stripe_price_id TEXT,
  synced_amount_minor INTEGER,
  active INTEGER NOT NULL DEFAULT 1,
  tax_behavior TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(plan_id, currency, interval)
);
CREATE TABLE IF NOT EXISTS payvora_custom_contracts (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  plan_id TEXT,
  name TEXT NOT NULL,
  credits_per_period INTEGER NOT NULL,
  unit_amount_minor INTEGER NOT NULL,
  currency TEXT NOT NULL,
  interval TEXT NOT NULL,
  interval_count INTEGER NOT NULL DEFAULT 1,
  fixed_end_date TEXT,
  overage_unit_amount_minor INTEGER,
  collection_method TEXT NOT NULL,
  days_until_due INTEGER,
  custom_fields_json TEXT,
  send_invoice_email INTEGER NOT NULL DEFAULT 0,
  auto_convert_to_card INTEGER NOT NULL DEFAULT 0,
  tax_behavior TEXT,
  stripe_product_id TEXT,
  stripe_price_id TEXT,
  stripe_metered_price_id TEXT,
  stripe_subscription_id TEXT,
  stripe_invoice_id TEXT,
  checkout_url TEXT,
  hosted_invoice_url TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS payvora_credit_packages (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  credits_amount INTEGER NOT NULL,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'usd',
  is_active INTEGER NOT NULL DEFAULT 1,
  display_order INTEGER NOT NULL DEFAULT 0,
  stripe_product_id TEXT,
  stripe_price_id TEXT,
  synced_amount_cents INTEGER,
  tax_code TEXT,
  tax_behavior TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS payvora_one_time_prices (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL,
  credits_granted INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  stripe_product_id TEXT,
  stripe_price_id TEXT,
  synced_amount_cents INTEGER,
  tax_code TEXT,
  tax_behavior TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS payvora_accounts (
  account_id TEXT PRIMARY KEY,
  stripe_customer_id TEXT,
  stripe_subscription_id TEXT,
  plan_id TEXT,
  status TEXT NOT NULL DEFAULT 'none',
  billing_interval TEXT,
  current_period_end TEXT,
  cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
  credits_balance INTEGER NOT NULL DEFAULT 0,
  auto_purchase_extra_credits INTEGER NOT NULL DEFAULT 1,
  pending_downgrade_plan_id TEXT,
  pending_downgrade_interval TEXT,
  stripe_schedule_id TEXT,
  user_id TEXT,
  email TEXT,
  name TEXT,
  metadata_json TEXT,
  canceled_reason_code TEXT,
  canceled_custom_reason TEXT,
  canceled_at TEXT,
  paused_at TEXT,
  pause_starts_at TEXT,
  pause_ends_at TEXT,
  last_pause_used_at TEXT,
  last_save_offer_at TEXT,
  spending_limit_credits INTEGER,
  spending_limit_period TEXT,
  overage_enabled INTEGER NOT NULL DEFAULT 0,
  metered_overage_credits INTEGER NOT NULL DEFAULT 0,
  manual_plan_label TEXT,
  manual_plan_expires_at TEXT,
  blocked_at TEXT,
  catalog_id TEXT,
  catalog_entry_id TEXT,
  credit_debt INTEGER NOT NULL DEFAULT 0,
  seat_quantity INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS payvora_upgrade_attempts (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  from_plan_id TEXT,
  to_plan_id TEXT,
  to_interval TEXT,
  stripe_invoice_id TEXT,
  failure_code TEXT,
  resolved_at TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS payvora_credit_lots (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  bucket TEXT NOT NULL,
  initial_amount INTEGER NOT NULL,
  remaining_amount INTEGER NOT NULL,
  expires_at TEXT,
  frozen INTEGER NOT NULL DEFAULT 0,
  source_type TEXT,
  source_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS payvora_credit_milestones (
  account_id TEXT NOT NULL,
  period_end TEXT NOT NULL,
  threshold_percent INTEGER NOT NULL,
  crossed_at TEXT NOT NULL,
  UNIQUE(account_id, period_end, threshold_percent)
);
CREATE TABLE IF NOT EXISTS payvora_credit_ledger (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  amount INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  reason TEXT,
  metadata_json TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS payvora_payment_logs (
  id TEXT PRIMARY KEY,
  account_id TEXT,
  order_id TEXT,
  type TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL,
  provider_object_id TEXT,
  metadata_json TEXT,
  plan_id TEXT,
  package_id TEXT,
  one_time_price_id TEXT,
  channel TEXT,
  refunded_amount_cents INTEGER NOT NULL DEFAULT 0,
  disputed_amount_cents INTEGER NOT NULL DEFAULT 0,
  dispute_status TEXT,
  reporting_currency TEXT,
  reporting_amount_cents INTEGER,
  reporting_refunded_cents INTEGER,
  reporting_disputed_cents INTEGER,
  subtotal_minor INTEGER,
  discount_minor INTEGER,
  tax_minor INTEGER,
  total_minor INTEGER,
  tax_behavior TEXT,
  tax_status TEXT,
  tax_estimated INTEGER,
  reporting_total_cents INTEGER,
  reporting_tax_cents INTEGER,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS payvora_audit_logs (
  id TEXT PRIMARY KEY,
  account_id TEXT,
  actor_type TEXT,
  action TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS payvora_webhook_inbox (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  received_at TEXT NOT NULL,
  handled_at TEXT,
  status TEXT NOT NULL DEFAULT 'received',
  error_message TEXT
);
CREATE TABLE IF NOT EXISTS payvora_discount_codes (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  usage_mode TEXT NOT NULL,
  percent_off INTEGER,
  amount_off_cents INTEGER,
  currency TEXT,
  stripe_coupon_id TEXT,
  stripe_promotion_code_id TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  expires_at TEXT,
  max_redemptions INTEGER,
  applies_to_subscription INTEGER NOT NULL DEFAULT 1,
  applies_to_credit_package INTEGER NOT NULL DEFAULT 1,
  restricted_plan_id TEXT,
  duration TEXT NOT NULL DEFAULT 'once',
  duration_in_months INTEGER,
  restricted_plan_ids_json TEXT,
  policy TEXT NOT NULL DEFAULT 'always',
  applies_to_one_time INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS payvora_discount_redemptions (
  id TEXT PRIMARY KEY,
  discount_code_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  user_id TEXT,
  context TEXT NOT NULL,
  stripe_checkout_session_id TEXT NOT NULL UNIQUE,
  subtotal_cents INTEGER NOT NULL,
  discount_amount_cents INTEGER NOT NULL,
  amount_paid_cents INTEGER NOT NULL,
  currency TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS payvora_idempotency (
  scope TEXT NOT NULL,
  key TEXT NOT NULL,
  request_digest TEXT NOT NULL,
  response_json TEXT NOT NULL,
  status INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (scope, key)
);
CREATE TABLE IF NOT EXISTS payvora_services (
  id TEXT PRIMARY KEY,
  version TEXT NOT NULL,
  description TEXT NOT NULL,
  input_schema_json TEXT NOT NULL,
  pricing_json TEXT NOT NULL,
  fulfillment_mode TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS payvora_quotes (
  id TEXT PRIMARY KEY,
  service_id TEXT NOT NULL,
  service_version TEXT NOT NULL,
  input_json TEXT NOT NULL,
  input_digest TEXT NOT NULL,
  amount_subtotal_minor INTEGER NOT NULL,
  tax_minor INTEGER NOT NULL,
  amount_total_minor INTEGER NOT NULL,
  currency TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  consumed_by_order_id TEXT,
  one_time_price_id TEXT,
  account_id TEXT,
  quote_kind TEXT NOT NULL DEFAULT 'service',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS payvora_orders (
  id TEXT PRIMARY KEY,
  quote_id TEXT NOT NULL UNIQUE,
  access_token_hash TEXT NOT NULL,
  idempotency_key TEXT,
  payment_status TEXT NOT NULL,
  fulfillment_status TEXT NOT NULL,
  order_status TEXT NOT NULL,
  total_minor INTEGER NOT NULL,
  currency TEXT NOT NULL,
  result_json TEXT,
  refunded_minor INTEGER NOT NULL DEFAULT 0,
  dispute_status TEXT,
  subtotal_minor INTEGER,
  discount_minor INTEGER,
  tax_minor INTEGER,
  tax_behavior TEXT,
  tax_status TEXT,
  reporting_total_minor INTEGER,
  reporting_tax_minor INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS payvora_payment_attempts (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  channel TEXT NOT NULL,
  state TEXT NOT NULL,
  amount_minor INTEGER NOT NULL,
  currency TEXT NOT NULL,
  stripe_payment_intent_id TEXT,
  checkout_session_id TEXT,
  checkout_url TEXT,
  idempotency_key TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS payvora_challenges (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  attempt_id TEXT NOT NULL,
  purchase_id TEXT,
  binding_digest TEXT NOT NULL,
  amount_minor INTEGER NOT NULL,
  currency TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  state TEXT NOT NULL,
  receipt_json TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS payvora_outbox (
  id TEXT PRIMARY KEY,
  aggregate_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  published_at TEXT,
  account_id TEXT,
  status VARCHAR(32) NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 8,
  next_attempt_at TEXT,
  last_error TEXT,
  lease_until TEXT,
  lease_owner TEXT,
  correlation_id TEXT
);
CREATE TABLE IF NOT EXISTS payvora_jobs (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  lease_until TEXT,
  lease_owner TEXT,
  attempt_token INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS payvora_credit_package_prices (
  id TEXT PRIMARY KEY,
  package_id TEXT NOT NULL,
  currency TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  stripe_price_id TEXT,
  synced_amount_cents INTEGER,
  active INTEGER NOT NULL DEFAULT 1,
  tax_behavior TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(package_id, currency)
);
CREATE TABLE IF NOT EXISTS payvora_one_time_amounts (
  id TEXT PRIMARY KEY,
  offer_id TEXT NOT NULL,
  currency TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  credits_granted INTEGER NOT NULL DEFAULT 0,
  stripe_price_id TEXT,
  synced_amount_cents INTEGER,
  active INTEGER NOT NULL DEFAULT 1,
  tax_behavior TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(offer_id, currency)
);
CREATE TABLE IF NOT EXISTS payvora_plan_topup_prices (
  id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL,
  currency TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  credits INTEGER NOT NULL,
  stripe_price_id TEXT,
  synced_amount_cents INTEGER,
  active INTEGER NOT NULL DEFAULT 1,
  tax_behavior TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(plan_id, currency)
);
CREATE TABLE IF NOT EXISTS payvora_purchases (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  order_id TEXT,
  account_id TEXT,
  target_id TEXT NOT NULL,
  billing_interval TEXT,
  amount_minor INTEGER NOT NULL,
  currency TEXT NOT NULL,
  state TEXT NOT NULL,
  channel TEXT,
  stripe_payment_intent_id TEXT,
  checkout_session_id TEXT,
  checkout_url TEXT,
  idempotency_key TEXT,
  promotion_code TEXT,
  metadata_json TEXT,
  refunded_minor INTEGER NOT NULL DEFAULT 0,
  dispute_status TEXT,
  subtotal_minor INTEGER,
  discount_minor INTEGER,
  tax_minor INTEGER,
  total_minor INTEGER,
  tax_behavior TEXT,
  tax_status TEXT,
  reporting_total_minor INTEGER,
  reporting_tax_minor INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS payvora_trials (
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
);
CREATE TABLE IF NOT EXISTS payvora_trial_signals (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  setup_intent_id TEXT,
  card_fingerprint TEXT,
  decline_code TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payvora_ledger_account ON payvora_credit_ledger(account_id);
CREATE TABLE IF NOT EXISTS payvora_catalogs (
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
);
CREATE TABLE IF NOT EXISTS payvora_catalog_entries (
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
  annual_credit_release_mode TEXT NOT NULL DEFAULT 'upfront',
  tax_code TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(catalog_id, plan_id)
);
CREATE TABLE IF NOT EXISTS payvora_voucher_batches (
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
);
CREATE TABLE IF NOT EXISTS payvora_vouchers (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  max_redemptions INTEGER NOT NULL,
  redemption_count INTEGER NOT NULL DEFAULT 0,
  recipient_hint TEXT,
  disabled_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS payvora_voucher_redemptions (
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
);
CREATE TABLE IF NOT EXISTS payvora_credit_reservations (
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
);
CREATE INDEX IF NOT EXISTS idx_payvora_trials_account ON payvora_trials(account_id);
CREATE INDEX IF NOT EXISTS idx_payvora_trial_signals_account ON payvora_trial_signals(account_id);
CREATE INDEX IF NOT EXISTS idx_payvora_catalog_entries_catalog ON payvora_catalog_entries(catalog_id);
CREATE INDEX IF NOT EXISTS idx_payvora_vouchers_batch ON payvora_vouchers(batch_id);
CREATE INDEX IF NOT EXISTS idx_payvora_voucher_redemptions_batch ON payvora_voucher_redemptions(batch_id);
CREATE INDEX IF NOT EXISTS idx_payvora_voucher_redemptions_account ON payvora_voucher_redemptions(account_id);
CREATE INDEX IF NOT EXISTS idx_payvora_lots_account ON payvora_credit_lots(account_id);
CREATE INDEX IF NOT EXISTS idx_payvora_reservations_account_status ON payvora_credit_reservations(account_id, status);
CREATE INDEX IF NOT EXISTS idx_payvora_reservations_status_expires ON payvora_credit_reservations(status, expires_at);
CREATE TABLE IF NOT EXISTS payvora_credit_drips (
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
);
CREATE INDEX IF NOT EXISTS idx_payvora_drips_status_next ON payvora_credit_drips(status, next_drip_at);
CREATE INDEX IF NOT EXISTS idx_payvora_drips_account_status ON payvora_credit_drips(account_id, status);
CREATE TABLE IF NOT EXISTS payvora_addons (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT,
  credits_per_period INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'usd',
  amount_cents INTEGER NOT NULL,
  interval TEXT NOT NULL,
  interval_count INTEGER NOT NULL DEFAULT 1,
  visibility TEXT NOT NULL DEFAULT 'public',
  stripe_product_id TEXT,
  stripe_price_id TEXT,
  synced_amount_cents INTEGER,
  tax_code TEXT,
  tax_behavior TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS payvora_account_addons (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  addon_id TEXT NOT NULL,
  stripe_subscription_item_id TEXT,
  quantity INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(account_id, addon_id)
);
CREATE INDEX IF NOT EXISTS idx_payvora_account_addons_account ON payvora_account_addons(account_id, status);
CREATE INDEX IF NOT EXISTS idx_payvora_purchases_account ON payvora_purchases(account_id);
CREATE INDEX IF NOT EXISTS idx_payvora_purchases_intent ON payvora_purchases(stripe_payment_intent_id);
CREATE INDEX IF NOT EXISTS idx_payvora_attempts_order ON payvora_payment_attempts(order_id);
CREATE INDEX IF NOT EXISTS idx_payvora_payments_account ON payvora_payment_logs(account_id);
CREATE INDEX IF NOT EXISTS idx_payvora_webhook_inbox_status_handled ON payvora_webhook_inbox(status, handled_at);
CREATE INDEX IF NOT EXISTS idx_payvora_outbox_status_published ON payvora_outbox(status, published_at);
CREATE INDEX IF NOT EXISTS idx_payvora_challenges_expires ON payvora_challenges(expires_at);
CREATE INDEX IF NOT EXISTS idx_payvora_reservations_status_settled ON payvora_credit_reservations(status, settled_at);
`

/** @deprecated Prefer schemaSql(dialect). Kept for callers that assume SQLite/Postgres DDL. */
export const SCHEMA_SQL = BASE_SCHEMA_SQL

export function dialectSql(sql: string, dialect: SchemaDialect = 'sqlite'): string {
  if (dialect === 'sqlite') {
    return sql
  }
  if (dialect === 'postgres') {
    return sql
      .replace(/\binterval TEXT NOT NULL\b/g, '"interval" TEXT NOT NULL')
      .replace(/UNIQUE\(plan_id, currency, interval\)/g, 'UNIQUE(plan_id, currency, "interval")')
  }
  return mysqlIndexedText(sql
    .replace(/CREATE INDEX IF NOT EXISTS/g, 'CREATE INDEX')
    .replace(/DEFAULT '([^']*)'/g, "DEFAULT ('$1')")
    .replace(/\bid TEXT PRIMARY KEY\b/g, 'id VARCHAR(64) PRIMARY KEY')
    .replace(/\baccount_id TEXT PRIMARY KEY\b/g, 'account_id VARCHAR(128) PRIMARY KEY')
    .replace(/\bevent_id TEXT PRIMARY KEY\b/g, 'event_id VARCHAR(191) PRIMARY KEY')
    .replace(/\bslug TEXT NOT NULL UNIQUE\b/g, 'slug VARCHAR(191) NOT NULL UNIQUE')
    .replace(/\bcode TEXT NOT NULL UNIQUE\b/g, 'code VARCHAR(191) NOT NULL UNIQUE')
    .replace(/\bidempotency_key TEXT NOT NULL UNIQUE\b/g, 'idempotency_key VARCHAR(191) NOT NULL UNIQUE')
    .replace(/\bstripe_checkout_session_id TEXT NOT NULL UNIQUE\b/g, 'stripe_checkout_session_id VARCHAR(191) NOT NULL UNIQUE')
    .replace(/\bquote_id TEXT NOT NULL UNIQUE\b/g, 'quote_id VARCHAR(64) NOT NULL UNIQUE')
    .replace(/\border_id TEXT NOT NULL UNIQUE\b/g, 'order_id VARCHAR(64) NOT NULL UNIQUE')
    .replace(/\bscope TEXT NOT NULL\b/g, 'scope VARCHAR(64) NOT NULL')
    .replace(/\bkey TEXT NOT NULL\b/g, '`key` VARCHAR(191) NOT NULL')
    .replace(/PRIMARY KEY \(scope, key\)/g, 'PRIMARY KEY (scope, `key`)')
    .replace(/\bplan_id TEXT NOT NULL\b/g, 'plan_id VARCHAR(64) NOT NULL')
    .replace(/\bcurrency TEXT NOT NULL\b/g, 'currency VARCHAR(16) NOT NULL')
    .replace(/\binterval TEXT NOT NULL\b/g, '`interval` VARCHAR(16) NOT NULL')
    .replace(/UNIQUE\(plan_id, currency, interval\)/g, 'UNIQUE(plan_id, currency, `interval`)')
    .replace(/\baccount_id TEXT NOT NULL\b/g, 'account_id VARCHAR(128) NOT NULL')
    .replace(/\bdiscount_code_id TEXT NOT NULL\b/g, 'discount_code_id VARCHAR(64) NOT NULL'))
}

function mysqlIndexedText(sql: string): string {
  const indexed = new Set<string>()
  for (const match of sql.matchAll(/(?:UNIQUE|INDEX)[^\n(]*\(([^)]+)\)/g)) {
    for (const column of match[1].split(',')) {
      const name = column.trim().replace(/`/g, '').split(/\s+/)[0]
      if (name) {
        indexed.add(name)
      }
    }
  }
  let output = sql
  for (const column of indexed) {
    output = output.replace(new RegExp(`\\b${column.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} TEXT\\b`, 'g'), `${column} VARCHAR(191)`)
  }
  return output
}

export function schemaSql(dialect: SchemaDialect = 'sqlite'): string {
  return dialectSql(BASE_SCHEMA_SQL, dialect)
}
