export interface ErrorSpec {
  httpStatus: number
  retryable: boolean
  message: string
}

export const ERRORS = {
  MIGRATION_REQUIRED: {
    httpStatus: 503,
    retryable: true,
    message: 'Database schema is not migrated. Run payvora migrate.',
  },
  FEATURES_NOT_CONFIGURED: {
    httpStatus: 422,
    retryable: false,
    message: 'Set PAYVORA_FEATURES or pass features to createPayvora.',
  },
  FEATURES_MISMATCH: {
    httpStatus: 422,
    retryable: false,
    message: 'PAYVORA_FEATURES and features do not resolve to the same set.',
  },
  FEATURE_DEPENDENCY_MISSING: {
    httpStatus: 422,
    retryable: false,
    message: 'A selected feature is missing a required feature.',
  },
  UNKNOWN_FEATURE: {
    httpStatus: 422,
    retryable: false,
    message: 'Unknown feature id.',
  },
  FEATURE_HAS_ACTIVE_STATE: {
    httpStatus: 409,
    retryable: false,
    message: 'A migrated feature that is not configured still has active data.',
  },
  ACTIVATION_INCOMPLETE: {
    httpStatus: 503,
    retryable: true,
    message: 'Feature activation is incomplete.',
  },
  UNSUPPORTED_DATABASE: {
    httpStatus: 400,
    retryable: false,
    message: 'Unsupported database URL. Use sqlite:, postgres:/postgresql:, or mysql:/mariadb: schemes.',
  },
  STORAGE_DRIVER_MISSING: {
    httpStatus: 500,
    retryable: false,
    message: 'Required database driver is not installed (pg or mysql2).',
  },
  INVALID_AMOUNT: { httpStatus: 422, retryable: false, message: 'Amount must be a positive safe integer.' },
  INVALID_INPUT: { httpStatus: 422, retryable: false, message: 'Input failed validation.' },
  INVALID_OUTPUT: { httpStatus: 500, retryable: false, message: 'The result did not match the public type.' },
  INVALID_CONFIG: { httpStatus: 422, retryable: false, message: 'Configuration is invalid.' },
  TAX_LOCATION_MISSING: { httpStatus: 422, retryable: false, message: 'The customer tax location is missing.' },
  TAX_CALCULATION_FAILED: { httpStatus: 502, retryable: false, message: 'Stripe could not calculate tax.' },
  PLAN_NOT_FOUND: { httpStatus: 404, retryable: false, message: 'Plan not found.' },
  ADDON_NOT_FOUND: { httpStatus: 404, retryable: false, message: 'Add-on not found.' },
  CATALOG_NOT_FOUND: { httpStatus: 404, retryable: false, message: 'Catalog not found.' },
  VOUCHER_NOT_FOUND: { httpStatus: 404, retryable: false, message: 'Voucher not found.' },
  VOUCHER_EXPIRED: { httpStatus: 422, retryable: false, message: 'Voucher has expired.' },
  VOUCHER_DISABLED: { httpStatus: 422, retryable: false, message: 'Voucher is disabled.' },
  VOUCHER_REVOKED: { httpStatus: 422, retryable: false, message: 'Voucher has been revoked.' },
  VOUCHER_EXHAUSTED: { httpStatus: 422, retryable: false, message: 'Voucher has no redemptions left.' },
  VOUCHER_RECIPIENT_MISMATCH: { httpStatus: 403, retryable: false, message: 'Voucher recipient does not match.' },
  VOUCHER_ALREADY_REDEEMED: { httpStatus: 409, retryable: false, message: 'This account already redeemed a code from this batch.' },
  RESERVATION_NOT_FOUND: { httpStatus: 404, retryable: false, message: 'Credit reservation not found.' },
  RESERVATION_SETTLED: { httpStatus: 409, retryable: false, message: 'Credit reservation is already settled.' },
  CREDIT_DEBT_OUTSTANDING: { httpStatus: 402, retryable: false, message: 'The account owes credits and cannot spend until the debt is repaid.' },
  PRICE_NOT_FOUND: { httpStatus: 404, retryable: false, message: 'Price not found.' },
  PACKAGE_NOT_FOUND: { httpStatus: 404, retryable: false, message: 'Credit package not found.' },
  ACCOUNT_NOT_FOUND: { httpStatus: 404, retryable: false, message: 'Billing account not found.' },
  ACCOUNT_BLOCKED: { httpStatus: 403, retryable: false, message: 'Billing account is blocked.' },
  STRIPE_NOT_CONFIGURED: { httpStatus: 503, retryable: false, message: 'Stripe is not configured.' },
  STRIPE_ERROR: { httpStatus: 502, retryable: true, message: 'Stripe request failed.' },
  INSUFFICIENT_CREDITS: { httpStatus: 402, retryable: false, message: 'Not enough credits.' },
  SPENDING_LIMIT_REACHED: { httpStatus: 403, retryable: false, message: 'The account spending limit has been reached.' },
  INSUFFICIENT_CREDITS_RECOVERABLE: {
    httpStatus: 402,
    retryable: true,
    message: 'Not enough credits. Top-up did not complete.',
  },
  TOP_UP_NOT_CONFIGURED: { httpStatus: 409, retryable: false, message: 'Plan has no Stripe top-up price.' },
  AUTO_TOP_UP_NOT_ALLOWED: {
    httpStatus: 409,
    retryable: false,
    message: 'Automatic top-up is not allowed while the subscription is set to cancel.',
  },
  CREDIT_PACK_PURCHASE_NOT_ALLOWED: {
    httpStatus: 409,
    retryable: false,
    message: 'Credit packs require an active subscription that renews.',
  },
  WEBHOOK_SIGNATURE_INVALID: { httpStatus: 400, retryable: false, message: 'Stripe webhook signature is invalid.' },
  WEBHOOK_SECRET_MISSING: { httpStatus: 500, retryable: false, message: 'Webhook signing secret is not configured.' },
  DISCOUNT_NOT_FOUND: { httpStatus: 404, retryable: false, message: 'Discount code not found.' },
  DISCOUNT_INACTIVE: { httpStatus: 409, retryable: false, message: 'Discount code is inactive.' },
  DISCOUNT_EXPIRED: { httpStatus: 409, retryable: false, message: 'Discount code is expired.' },
  DISCOUNT_ALREADY_USED: { httpStatus: 409, retryable: false, message: 'Discount code was already used.' },
  DISCOUNT_CODE_NOT_APPLICABLE: { httpStatus: 409, retryable: false, message: 'Discount code does not apply.' },
  INVALID_SUBSCRIPTION_CHANGE: { httpStatus: 409, retryable: false, message: 'Subscription change does not match plan order.' },
  SUBSCRIPTION_PAST_DUE: { httpStatus: 409, retryable: false, message: 'Credits cannot be spent while the subscription is past due.' },
  SUBSCRIPTION_PAUSED: { httpStatus: 409, retryable: false, message: 'Credits cannot be spent while the subscription is paused.' },
  PAUSE_NOT_ALLOWED: { httpStatus: 409, retryable: false, message: 'A pause is not available for this subscription yet.' },
  SAVE_OFFER_COOLDOWN: { httpStatus: 409, retryable: false, message: 'A save offer was already granted during the cooldown.' },
  NO_SCHEDULED_DOWNGRADE: { httpStatus: 409, retryable: false, message: 'No downgrade is scheduled.' },
  ADMIN_REQUIRED: { httpStatus: 403, retryable: false, message: 'Admin access is required.' },
  NOT_OWNER: { httpStatus: 403, retryable: false, message: 'Only the billing owner can do this.' },
  UNAUTHORIZED: { httpStatus: 401, retryable: false, message: 'Authentication is required.' },
  QUOTE_NOT_FOUND: { httpStatus: 404, retryable: false, message: 'Quote not found.' },
  QUOTE_EXPIRED: { httpStatus: 410, retryable: false, message: 'Quote expired. Request a new quote.' },
  QUOTE_CONSUMED: { httpStatus: 409, retryable: false, message: 'Quote was already used.' },
  BUDGET_EXCEEDED: { httpStatus: 409, retryable: false, message: 'Quote total exceeds the maximum budget.' },
  ORDER_NOT_FOUND: { httpStatus: 404, retryable: false, message: 'Order not found.' },
  CHANNEL_CONFLICT: { httpStatus: 409, retryable: true, message: 'Another payment attempt is still open.' },
  CHANNEL_UNAVAILABLE: { httpStatus: 409, retryable: false, message: 'Payment channel is not enabled.' },
  PAYMENT_PENDING: { httpStatus: 202, retryable: true, message: 'Payment outcome is not final yet.' },
  TOKEN_EXPIRED: { httpStatus: 409, retryable: false, message: 'Payment credential expired.' },
  TOKEN_INVALID: { httpStatus: 422, retryable: false, message: 'Payment credential is invalid.' },
  SPT_AMOUNT_EXCEEDED: { httpStatus: 422, retryable: false, message: 'Shared payment token does not cover this amount.' },
  IDEMPOTENCY_CONFLICT: { httpStatus: 409, retryable: false, message: 'Idempotency key was reused with a different request.' },
  SERVICE_NOT_FOUND: { httpStatus: 404, retryable: false, message: 'Service not found.' },
  HANDLER_NOT_REGISTERED: { httpStatus: 409, retryable: true, message: 'Fulfillment handler is not registered in this process.' },
  RESULT_NOT_READY: { httpStatus: 409, retryable: true, message: 'Result is not ready.' },
  REFUND_EXCEEDS_PAYMENT: { httpStatus: 409, retryable: false, message: 'Refund exceeds the amount collected.' },
  DISPUTE_OPEN: { httpStatus: 409, retryable: false, message: 'A dispute is open on this payment.' },
  LIVE_MODE_NOT_AUTHORIZED: {
    httpStatus: 403,
    retryable: false,
    message: 'Live Stripe mode requires PAYVORA_LIVE_AUTHORIZED=true.',
  },
  FEATURE_NOT_AVAILABLE: { httpStatus: 501, retryable: false, message: 'This feature is not available.' },
  FEATURE_NOT_ENABLED: { httpStatus: 422, retryable: false, message: 'This feature is not enabled.' },
  CHALLENGE_NOT_FOUND: { httpStatus: 404, retryable: false, message: 'Payment challenge not found.' },
  CURRENCY_NOT_AVAILABLE: { httpStatus: 409, retryable: false, message: 'That currency is not priced on this offer.' },
  CURRENCY_MISMATCH: { httpStatus: 409, retryable: false, message: 'The discount currency does not match the charge.' },
  ACCOUNT_REQUIRED: { httpStatus: 401, retryable: false, message: 'An account is required for this purchase.' },
  GUEST_NOT_ALLOWED: { httpStatus: 403, retryable: false, message: 'Guests cannot buy this product.' },
  PURCHASE_KIND_INVALID: { httpStatus: 422, retryable: false, message: 'Purchase kind is invalid.' },
  ACTION_REQUIRED: { httpStatus: 402, retryable: true, message: 'The payer must complete an extra action.' },
  ORDER_NOT_CANCELABLE: { httpStatus: 409, retryable: false, message: 'This order can no longer be canceled.' },
  TRIAL_NOT_ALLOWED: { httpStatus: 403, retryable: false, message: 'This card cannot start a trial.' },
  CARD_DECLINED: { httpStatus: 402, retryable: false, message: 'The card was declined.' },
  PURCHASE_NOT_FOUND: { httpStatus: 404, retryable: false, message: 'Purchase not found.' },
} as const satisfies Record<string, ErrorSpec>

export type ErrorCode = keyof typeof ERRORS

export class PayvoraError extends Error {
  readonly code: ErrorCode
  readonly httpStatus: number
  readonly retryable: boolean
  readonly details: Record<string, unknown>

  constructor(code: ErrorCode, details: Record<string, unknown> = {}, message?: string) {
    const spec = ERRORS[code]
    super(message ?? spec.message)
    this.name = 'PayvoraError'
    this.code = code
    this.httpStatus = spec.httpStatus
    this.retryable = spec.retryable
    this.details = details
  }
}

export function isPayvoraError(error: unknown): error is PayvoraError {
  return error instanceof PayvoraError
}
