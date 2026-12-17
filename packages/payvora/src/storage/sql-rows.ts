import type { CatalogStatus, CreditBucket, CreditReservationStatus, TrialStatus, VoucherGrantMode, VoucherKind } from './rows.js'

/** Driver cell for amounts and flags. SQLite, Postgres, and MySQL do not agree on number vs string. */
export type SqlNum = string | number | null
export type SqlBit = string | number | boolean | null

export interface PlanSql {
  id: string
  name: string
  slug: string
  credits_per_period: SqlNum
  display_order: SqlNum
  is_active: SqlBit
  currency: string
  full_monthly_list_amount_cents: SqlNum
  discounted_monthly_amount_cents: SqlNum
  annual_display_monthly_amount_cents: SqlNum
  stripe_product_id: string | null
  top_up_pack_credits: SqlNum
  top_up_pack_amount_cents: SqlNum
  stripe_top_up_price_id: string | null
  top_up_synced_amount_cents: SqlNum
  rollover_policy_json: string | null
  overage_mode: string | null
  stripe_meter_id: string | null
  stripe_meter_event_name: string | null
  billing_threshold_minor: SqlNum
  visibility: string | null
  annual_credit_release_mode: string | null
  credits_scale_with_seats: SqlBit
  tax_code: string | null
  created_at: string
  updated_at: string
}

export interface PriceSql {
  id: string
  plan_id: string
  currency: string
  interval: string
  interval_count: SqlNum
  promotional_amount_cents: SqlNum
  list_amount_cents: SqlNum
  stripe_price_id: string | null
  synced_amount_cents: SqlNum
  tax_behavior: string | null
  active: SqlBit
  created_at: string
}

export interface PackageSql {
  id: string
  name: string
  slug: string
  credits_amount: SqlNum
  amount_cents: SqlNum
  currency: string
  is_active: SqlBit
  display_order: SqlNum
  stripe_product_id: string | null
  stripe_price_id: string | null
  synced_amount_cents: SqlNum
  tax_code: string | null
  tax_behavior: string | null
}

export interface OneTimeSql {
  id: string
  name: string
  slug: string
  amount_cents: SqlNum
  currency: string
  credits_granted: SqlNum
  is_active: SqlBit
  stripe_product_id: string | null
  stripe_price_id: string | null
  synced_amount_cents: SqlNum
  tax_code: string | null
  tax_behavior: string | null
}

export interface AccountSql {
  account_id: string
  stripe_customer_id: string | null
  stripe_subscription_id: string | null
  plan_id: string | null
  status: string
  billing_interval: string | null
  current_period_end: string | null
  cancel_at_period_end: SqlBit
  credits_balance: SqlNum
  auto_purchase_extra_credits: SqlBit
  pending_downgrade_plan_id: string | null
  pending_downgrade_interval: string | null
  stripe_schedule_id: string | null
  user_id: string | null
  email: string | null
  name: string | null
  metadata_json: string | null
  canceled_reason_code: string | null
  canceled_custom_reason: string | null
  canceled_at: string | null
  paused_at: string | null
  pause_starts_at: string | null
  pause_ends_at: string | null
  last_pause_used_at: string | null
  last_save_offer_at: string | null
  spending_limit_credits: SqlNum
  spending_limit_period: string | null
  overage_enabled: SqlBit
  metered_overage_credits: SqlNum
  manual_plan_label: string | null
  manual_plan_expires_at: string | null
  blocked_at: string | null
  catalog_id: string | null
  catalog_entry_id: string | null
  credit_debt: SqlNum
  seat_quantity: SqlNum
  created_at: string
  updated_at: string
}

export interface CatalogSql {
  id: string
  version: SqlNum
  name: string
  status: CatalogStatus
  parent_catalog_id: string | null
  is_overlay: SqlBit
  overlay_starts_at: string | null
  overlay_ends_at: string | null
  config_hash: string | null
  metadata_json: string | null
  created_at: string
  published_at: string | null
}

export interface CatalogEntrySql {
  id: string
  catalog_id: string
  plan_id: string
  display_order: SqlNum
  visibility: string | null
  credits_per_period: SqlNum
  prices_json: string | null
  overage_json: string | null
  topup_json: string | null
  rollover_policy_json: string | null
  discount_rules_json: string | null
  trial_config_json: string | null
  annual_credit_release_mode: string | null
  tax_code: string | null
  config_hash: string | null
  created_at: string
}

export interface LotSql {
  id: string
  account_id: string
  bucket: CreditBucket
  initial_amount: SqlNum
  remaining_amount: SqlNum
  expires_at: string | null
  frozen: SqlBit
  source_type: string | null
  source_id: string | null
  created_at: string
  updated_at: string
}

export interface ReservationSql {
  id: string
  account_id: string
  amount: SqlNum
  captured_amount: SqlNum
  status: CreditReservationStatus
  reason: string | null
  idempotency_key: string
  allocations_json: string | null
  expires_at: string | null
  settled_at: string | null
  metadata_json: string | null
  created_at: string
  updated_at: string
}

export interface VoucherBatchSql {
  id: string
  name: string
  kind: VoucherKind
  credits_amount: SqlNum
  grant_mode: VoucherGrantMode
  expires_at: string | null
  disabled_at: string | null
  revoked_at: string | null
  metadata_json: string | null
  created_at: string
  updated_at: string
}

export interface VoucherSql {
  id: string
  batch_id: string
  code: string
  max_redemptions: SqlNum
  redemption_count: SqlNum
  recipient_hint: string | null
  disabled_at: string | null
  revoked_at: string | null
  created_at: string
}

export interface VoucherRedemptionSql {
  id: string
  voucher_id: string
  batch_id: string
  account_id: string
  lot_id: string | null
  credits_granted: SqlNum
  ended_at: string | null
  revoked_at: string | null
  created_at: string
}

export interface TrialSql {
  id: string
  account_id: string
  status: TrialStatus
  setup_intent_id: string | null
  payment_method_id: string | null
  card_fingerprint: string | null
  card_funding: string | null
  target_plan_id: string | null
  target_interval: string | null
  currency: string | null
  trial_credits: SqlNum
  starts_at: string | null
  ends_at: string | null
  reminder_sent_at: string | null
  charge_attempts: SqlNum
  next_charge_at: string | null
  last_decline_code: string | null
  step_down_plan_id: string | null
  auto_charge_discount_code: string | null
  cancel_reason: string | null
  created_at: string
  updated_at: string
}

export interface AddonSql {
  id: string
  slug: string
  name: string
  description: string | null
  credits_per_period: SqlNum
  currency: string
  amount_cents: SqlNum
  interval: string
  interval_count: SqlNum
  visibility: string | null
  stripe_product_id: string | null
  stripe_price_id: string | null
  synced_amount_cents: SqlNum
  tax_code: string | null
  tax_behavior: string | null
  is_active: SqlBit
  created_at: string
  updated_at: string
}

export interface AccountAddonSql {
  id: string
  account_id: string
  addon_id: string
  stripe_subscription_item_id: string | null
  quantity: SqlNum
  status: string | null
  created_at: string
  updated_at: string
}

export interface DripSql {
  id: string
  account_id: string
  stripe_subscription_id: string | null
  plan_id: string
  catalog_entry_id: string | null
  credits_per_drip: SqlNum
  total_drips: SqlNum
  drips_issued: SqlNum
  period_start: string
  period_end: string | null
  next_drip_at: string
  status: string | null
  created_at: string
  updated_at: string
}

export interface PaymentSql {
  id: string
  account_id: string | null
  order_id: string | null
  type: string
  amount_cents: SqlNum
  currency: string
  provider_object_id: string | null
  plan_id: string | null
  package_id: string | null
  one_time_price_id: string | null
  channel: string | null
  metadata_json: string | null
  refunded_amount_cents: SqlNum
  disputed_amount_cents: SqlNum
  dispute_status: string | null
  reporting_currency: string | null
  reporting_amount_cents: SqlNum
  reporting_refunded_cents: SqlNum
  reporting_disputed_cents: SqlNum
  subtotal_minor: SqlNum
  discount_minor: SqlNum
  tax_minor: SqlNum
  total_minor: SqlNum
  tax_behavior: string | null
  tax_status: string | null
  tax_estimated: SqlBit
  reporting_total_cents: SqlNum
  reporting_tax_cents: SqlNum
  created_at: string
}

export interface AuditSql {
  id: string
  account_id: string | null
  actor_type: string
  action: string
  payload_json: string
  created_at: string
}

export interface DiscountSql {
  id: string
  code: string
  kind: string
  usage_mode: string
  percent_off: SqlNum
  amount_off_cents: SqlNum
  currency: string | null
  stripe_coupon_id: string | null
  stripe_promotion_code_id: string | null
  is_active: SqlBit
  expires_at: string | null
  max_redemptions: SqlNum
  applies_to_subscription: SqlBit
  applies_to_credit_package: SqlBit
  restricted_plan_id: string | null
  duration: string | null
  duration_in_months: SqlNum
  restricted_plan_ids_json: string | null
  policy: string | null
  applies_to_one_time: SqlBit
  created_at: string
}

export interface RedemptionSql {
  id: string
  discount_code_id: string
  account_id: string
  user_id: string | null
  context: string
  stripe_checkout_session_id: string | null
  subtotal_cents: SqlNum
  discount_amount_cents: SqlNum
  amount_paid_cents: SqlNum
  currency: string
  created_at: string
}

export interface PurchaseSql {
  id: string
  kind: string
  order_id: string | null
  account_id: string | null
  target_id: string
  billing_interval: string | null
  amount_minor: SqlNum
  currency: string
  state: string
  channel: string | null
  stripe_payment_intent_id: string | null
  checkout_session_id: string | null
  checkout_url: string | null
  idempotency_key: string | null
  promotion_code: string | null
  metadata_json: string | null
  refunded_minor: SqlNum
  dispute_status: string | null
  subtotal_minor: SqlNum
  discount_minor: SqlNum
  tax_minor: SqlNum
  total_minor: SqlNum
  tax_behavior: string | null
  tax_status: string | null
  reporting_total_minor: SqlNum
  reporting_tax_minor: SqlNum
  created_at: string
  updated_at: string
}

export interface OrderSql {
  id: string
  quote_id: string | null
  access_token_hash: string
  idempotency_key: string | null
  payment_status: string
  fulfillment_status: string
  order_status: string
  total_minor: SqlNum
  currency: string
  result_json: string | null
  refunded_minor: SqlNum
  dispute_status: string | null
  subtotal_minor: SqlNum
  discount_minor: SqlNum
  tax_minor: SqlNum
  tax_behavior: string | null
  tax_status: string | null
  reporting_total_minor: SqlNum
  reporting_tax_minor: SqlNum
  created_at: string
  updated_at: string
}

export interface AttemptSql {
  id: string
  order_id: string
  channel: string
  state: string
  amount_minor: SqlNum
  currency: string
  stripe_payment_intent_id: string | null
  checkout_session_id: string | null
  checkout_url: string | null
  idempotency_key: string | null
  updated_at: string
  created_at: string
}

export interface ServiceSql {
  id: string
  version: string
  description: string
  input_schema_json: string
  pricing_json: string
  fulfillment_mode: string
  active: SqlBit
}

export interface OutboxSql {
  id: string
  aggregate_id: string
  kind: string
  payload_json: string
  created_at: string
  account_id: string | null
  status: string
  attempts: SqlNum
  max_attempts: SqlNum
  next_attempt_at: string | null
  last_error: string | null
  correlation_id: string | null
  published_at: string | null
  lease_owner: string | null
  attempt_token?: SqlNum
}

export interface QuoteSql {
  id: string
  service_id: string | null
  service_version: string
  input_json: string
  input_digest: string
  amount_subtotal_minor: SqlNum
  tax_minor: SqlNum
  amount_total_minor: SqlNum
  currency: string
  expires_at: string
  consumed_by_order_id: string | null
  one_time_price_id: string | null
  account_id: string | null
  quote_kind: string | null
}

export interface ChallengeSql {
  id: string
  order_id: string
  attempt_id: string
  purchase_id: string | null
  binding_digest: string
  amount_minor: SqlNum
  currency: string
  expires_at: string
  state: string
  receipt_json: string | null
}

export interface LedgerSql {
  id: string
  account_id: string
  kind: string
  amount: SqlNum
  balance_after: SqlNum
  idempotency_key: string
  reason: string | null
  metadata_json: string | null
  created_at: string
}

export interface JobSql {
  id: string
  order_id: string
  status: string
  attempts: SqlNum
  attempt_token: SqlNum
  created_at: string
}

export interface OverageSql {
  id: string
  plan_id: string
  currency: string
  interval: string
  unit_amount_minor: SqlNum
  stripe_price_id: string | null
  synced_amount_minor: SqlNum
  tax_behavior: string | null
  active: SqlBit
}

export interface CurrencyPriceSql {
  id: string
  parent_id: string
  currency: string
  amount_cents: SqlNum
  credits_granted: SqlNum
  stripe_price_id: string | null
  synced_amount_cents: SqlNum
  tax_behavior: string | null
  active: SqlBit
}

export interface ContractSql {
  id: string
  account_id: string
  plan_id: string | null
  name: string
  credits_per_period: SqlNum
  unit_amount_minor: SqlNum
  currency: string
  interval: string
  interval_count: SqlNum
  fixed_end_date: string | null
  overage_unit_amount_minor: SqlNum
  collection_method: string
  days_until_due: SqlNum
  custom_fields_json: string | null
  send_invoice_email: SqlBit
  auto_convert_to_card: SqlBit
  tax_behavior: string | null
  stripe_product_id: string | null
  stripe_price_id: string | null
  stripe_metered_price_id: string | null
  stripe_subscription_id: string | null
  stripe_invoice_id: string | null
  checkout_url: string | null
  hosted_invoice_url: string | null
  status: string
}

export interface IdempotencySql {
  request_digest: string
  status: SqlNum
  response_json: string
}

export interface CountSql {
  count?: SqlNum
  total?: SqlNum
  n?: SqlNum
}
