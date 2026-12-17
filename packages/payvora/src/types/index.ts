export type { PaymentChannel, PayvoraConfigInput, ResolvedConfig, StripeMode } from '../config.js'
export type { ErrorCode } from '../errors.js'
export type { ServiceDefinition } from '../server/payvora.js'

type EventEnvelope<T extends string, D> = {
  id: string
  type: T
  occurredAt: string
  accountId: string | null
  correlationId: string
  data: D
}

export type PayvoraDomainEvent =
  | EventEnvelope<'subscription.created', { planId: string; billingInterval: string; stripeSubscriptionId: string | null; subtotalMinor: number | null; discountMinor: number | null; taxMinor: number | null; totalMinor: number | null; taxBehavior: string | null; taxStatus: 'taxed' | 'untaxed' | 'not_applicable' | 'unknown' }>
  | EventEnvelope<'subscription.renewed', { planId: string; billingInterval: string; subtotalMinor: number | null; discountMinor: number | null; taxMinor: number | null; totalMinor: number | null; taxBehavior: string | null; taxStatus: 'taxed' | 'untaxed' | 'not_applicable' | 'unknown' }>
  | EventEnvelope<'subscription.upgraded', { planId: string; billingInterval: string; subtotalMinor: number | null; discountMinor: number | null; taxMinor: number | null; totalMinor: number | null; taxBehavior: string | null; taxStatus: 'taxed' | 'untaxed' | 'not_applicable' | 'unknown' }>
  | EventEnvelope<'subscription.downgrade_scheduled', { planId: string; billingInterval: string; scheduleId: string | null }>
  | EventEnvelope<'subscription.downgraded', { planId: string; billingInterval: string }>
  | EventEnvelope<'subscription.canceled', { stripeSubscriptionId: string | null }>
  | EventEnvelope<'subscription.cancel_scheduled', { stripeSubscriptionId: string | null; cancelAtPeriodEnd: boolean }>
  | EventEnvelope<'subscription.cancel_reverted', { stripeSubscriptionId: string | null; cancelAtPeriodEnd: boolean }>
  | EventEnvelope<'subscription.reactivated', { stripeSubscriptionId: string | null }>
  | EventEnvelope<'subscription.paused', { stripeSubscriptionId: string | null }>
  | EventEnvelope<'subscription.resumed', { stripeSubscriptionId: string | null }>
  | EventEnvelope<'subscription.seats_updated', { quantity: number; previousQuantity: number }>
  | EventEnvelope<'subscription.addon_attached', { addonId: string; quantity: number }>
  | EventEnvelope<'subscription.addon_detached', { addonId: string }>
  | EventEnvelope<'subscription.past_due', { stripeSubscriptionId: string | null }>
  | EventEnvelope<'subscription.recovered', { stripeSubscriptionId: string | null }>
  | EventEnvelope<'invoice.paid', { invoiceId: string; billingReason: string; amountMinor: number; currency: string; subtotalMinor: number | null; discountMinor: number | null; taxMinor: number | null; totalMinor: number | null; taxBehavior: string | null; taxStatus: 'taxed' | 'untaxed' | 'not_applicable' | 'unknown' }>
  | EventEnvelope<'invoice.payment_failed', { invoiceId: string | null }>
  | EventEnvelope<'invoice.uncollectible', { invoiceId: string | null; subscriptionId: string | null }>
  | EventEnvelope<'credit.granted', { amount: number; balanceAfter: number; reason: string | null; idempotencyKey: string }>
  | EventEnvelope<'credit.debited', { amount: number; balanceAfter: number; reason: string | null; idempotencyKey: string }>
  | EventEnvelope<'credit.refunded', { amount: number; balanceAfter: number; reason: string | null; idempotencyKey: string }>
  | EventEnvelope<'credit.expired', { amount: number; balanceAfter: number; reason: string | null; idempotencyKey: string }>
  | EventEnvelope<'credit.auto_top_up', { amount: number; balanceAfter: number; reason: string | null; idempotencyKey: string }>
  | EventEnvelope<'credit.threshold_crossed', { balanceAfter: number; threshold: number; periodEnd: string }>
  | EventEnvelope<'credit.reserved', { reservationId: string; amount: number; balanceAfter: number; expiresAt: string | null }>
  | EventEnvelope<'credit.captured', { reservationId: string; amount: number; capturedAmount: number; balanceAfter: number }>
  | EventEnvelope<'credit.released', { reservationId: string; amount: number; balanceAfter: number }>
  | EventEnvelope<'credit.reservation_expired', { reservationId: string; amount: number; balanceAfter: number }>
  | EventEnvelope<'credit.debt_incurred', { amount: number; debtAfter: number; balanceAfter: number; reason: string | null; idempotencyKey: string }>
  | EventEnvelope<'credit.debt_repaid', { amount: number; debtAfter: number; balanceAfter: number; idempotencyKey: string }>
  | EventEnvelope<'credit.debt_forgiven', { amount: number; debtAfter: number; balanceAfter: number; reason: string | null; idempotencyKey: string }>
  | EventEnvelope<'credit.drip_issued', { scheduleId: string; dripIndex: number; amount: number; balanceAfter: number; nextDripAt: string | null }>
  | EventEnvelope<'order.paid', { orderId: string; channel: string; amountMinor: number; currency: string; subtotalMinor: number | null; discountMinor: number | null; taxMinor: number | null; totalMinor: number | null; taxBehavior: string | null; taxStatus: 'taxed' | 'untaxed' | 'not_applicable' | 'unknown' }>
  | EventEnvelope<'order.fulfilled', { orderId: string }>
  | EventEnvelope<'order.failed', { orderId: string }>
  | EventEnvelope<'payment.refunded', { orderId: string | null; purchaseId: string | null; amountMinor: number; currency: string; refundId: string; subtotalMinor: number | null; discountMinor: number | null; taxMinor: number | null; totalMinor: number | null; taxBehavior: string | null; taxStatus: 'taxed' | 'untaxed' | 'not_applicable' | 'unknown'; taxEstimated: boolean }>
  | EventEnvelope<'dispute.created', { orderId: string | null; purchaseId: string | null; paymentLogId: string | null; status: string; amountMinor: number; disputeType: string }>
  | EventEnvelope<'dispute.updated', { orderId: string | null; purchaseId: string | null; paymentLogId: string | null; status: string; amountMinor: number; disputeType: string }>
  | EventEnvelope<'dispute.closed', { orderId: string | null; purchaseId: string | null; paymentLogId: string | null; status: string; amountMinor: number; disputeType: string }>
  | EventEnvelope<'contract.invoice_created', { contractId: string; url: string; collectionMethod: string }>
  | EventEnvelope<'trial.started', { planId: string | null; endsAt: string | null }>
  | EventEnvelope<'trial.ending_soon', { planId: string | null; endsAt: string | null }>
  | EventEnvelope<'trial.reminder_due', { planId: string | null; endsAt: string | null }>
  | EventEnvelope<'trial.converted', { planId: string | null; endsAt: string | null }>
  | EventEnvelope<'trial.canceled', { planId: string | null; endsAt: string | null }>
  | EventEnvelope<'trial.charge_failed', { planId: string | null; endsAt: string | null; declineCode: string | null }>
  | EventEnvelope<'trial.setup_failed', { declineCode: string | null; setupIntentId: string | null }>
  | EventEnvelope<'tax.charged_untaxed', { path: string; code: string; amount: number }>
  | EventEnvelope<'tax.location_missing', { customerId: string; path: string }>
  | EventEnvelope<'voucher.created', { batchId: string; code: string | null; kind: string; count: number }>
  | EventEnvelope<'voucher.redeemed', { batchId: string; code: string; accountId: string; redemptionId: string; creditsGranted: number; lotId: string }>
  | EventEnvelope<'voucher.expired', { batchId: string; code: string | null; accountId: string; redemptionId: string; creditsRemoved: number }>
  | EventEnvelope<'voucher.revoked', { batchId: string; code: string | null; accountId: string; redemptionId: string; creditsRemoved: number }>
  | EventEnvelope<'voucher.batch_threshold_crossed', { batchId: string; threshold: 50 | 80 | 100; redeemed: number; capacity: number }>

export type PayvoraDomainEventInput = {
  [T in PayvoraDomainEvent['type']]: Omit<Extract<PayvoraDomainEvent, { type: T }>, 'id' | 'occurredAt'> & { id?: string; occurredAt?: string }
}[PayvoraDomainEvent['type']]

export type PayvoraEventHandler = (event: PayvoraDomainEvent) => void | Promise<void>

/** Stored status of a card-required trial. `pending_card`, `active`, and `converting` are open. */
export type TrialStatus = 'pending_card' | 'active' | 'converting' | 'converted' | 'failed' | 'canceled'

/**
 * One card-required trial for an account, without payment-method ids, card fingerprints, or Stripe secrets.
 * `trials.getForAccount` returns the open trial, or `null` when none is `pending_card`, `active`, or `converting`.
 * `trials.listForAccount` returns every trial for the account, newest first, including converted, canceled, and failed rows.
 * During an active SetupIntent trial the account `status` is `trialing` and `stripeSubscriptionId` is `null` until conversion.
 */
export interface AccountTrialView {
  id: string
  accountId: string
  status: TrialStatus
  /** Catalog plan the trial will buy, or `null` before a plan is chosen. */
  targetPlanId: string | null
  /** Display name of `targetPlanId`, or `null` when that plan row is missing. */
  targetPlanName: string | null
  targetInterval: string | null
  currency: string | null
  trialCredits: number
  startsAt: string | null
  endsAt: string | null
  reminderSentAt: string | null
  chargeAttempts: number
  nextChargeAt: string | null
  /** Last card decline code, or `null` when the trial has not been declined. */
  lastDeclineCode: string | null
  stepDownPlanId: string | null
  autoChargeDiscountCode: string | null
  /** Host reason stored when the trial is canceled or the card is refused, or `null`. */
  cancelReason: string | null
  /** True when a card is saved. The payment method id is not included. */
  hasPaymentMethod: boolean
  createdAt: string
  updatedAt: string
}

/**
 * Open card-required trial attached to `accounts.get` as `activeTrial`.
 * The value is `null` when no trial is open, or when the `trials` feature is disabled.
 * Fields match the non-sensitive summary. Card numbers, payment method ids, and Stripe secrets are omitted.
 */
export interface ActiveTrialSummary {
  id: string
  status: TrialStatus
  targetPlanId: string | null
  /** Display name of `targetPlanId`, or `null` when that plan row is missing. */
  targetPlanName: string | null
  targetInterval: string | null
  currency: string | null
  trialCredits: number
  startsAt: string | null
  endsAt: string | null
  reminderSentAt: string | null
  chargeAttempts: number
  nextChargeAt: string | null
  lastDeclineCode: string | null
  stepDownPlanId: string | null
  autoChargeDiscountCode: string | null
  /** True when a card is saved. The payment method id is not included. */
  hasPaymentMethod: boolean
}

export type {
  AttemptRow,
  AuditRow,
  ChallengeRow,
  DiscountRedemptionRow,
  DiscountRow,
  JobRow,
  OrderCreateResult,
  OrderRow,
  OutboxRow,
  Page,
  PaymentRow,
  PublicOrder,
  PurchaseRow,
  QuoteRow,
  ServiceRow,
} from '../storage/rows.js'
export type { Infer, Schema } from '../validation/schema.js'
export { buyerInputs, inputs, publicContracts, purchaseInputs, stripeContracts } from '../validation/contracts.js'
