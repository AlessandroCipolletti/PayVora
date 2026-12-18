import type { Payvora } from '../dist/server/index.js'
import type { cards } from './cards.js'

export type ScenarioTier = 'api' | 'checkout-ui'
export type ScenarioBackend = 'fake' | 'stripe'
export type ProbeName = 'tax' | 'bank-transfers' | 'spt-access' | 'mpp-access'
export type SuiteBackend = 'fake' | 'stripe' | 'both'
export type EventDelivery = 'poll' | 'cli'
export type SuiteTier = 'api' | 'checkout-ui' | 'all'

export interface StripeCustomerView {
  id: string
  email: string | null
  name: string | null
  metadata: Record<string, string>
}

export interface ObservedEvent {
  type: string
  accountId?: string | null
  data?: Record<string, unknown>
}

export interface ScenarioAssert {
  equal(actual: unknown, expected: unknown): void
  ok(value: unknown): void
  match(value: string, pattern: RegExp): void
}

export interface ScenarioContext {
  payvora: Payvora
  http: { baseUrl: string }
  stripeBackend: {
    kind: ScenarioBackend
    customer(id: string): Promise<StripeCustomerView>
  }
  clock: { id: string; now(): Date; advance(to: Date): Promise<void>; noteShortestInterval(interval: 'day' | 'week' | 'month' | 'year', count?: number): void }
  events: {
    waitForEvent(type: string, predicate: (event: ObservedEvent) => boolean, timeoutMs: number): Promise<ObservedEvent>
    deliverPendingEvents(): Promise<void>
    drainOutbox(): Promise<void>
    runWorkerOnce(): Promise<void>
    runReconcile(input?: { dryRun?: boolean; enableTaxOnExistingSubscriptions?: boolean }): Promise<unknown>
  }
  cards: typeof cards
  assert: ScenarioAssert
  act: ScenarioActions
  runId: string
  databaseUrl: string
  advanceClock(to: Date): Promise<void>
  ids: {
    account(name: string): string
    slug(name: string): string
    lookupKey(name: string): string
    meterEvent(name: string): string
    idempotency(name: string): string
  }
}

export interface PostedWebhook {
  status: number
  text: string
  json: Record<string, unknown> | null
}

export interface ScenarioActions {
  postWebhook(event: Record<string, unknown>): Promise<PostedWebhook>
  completeCheckout(sessionId: string, input?: { card?: 'success' | 'dispute' }): Promise<void>
  renew(subscriptionId: string): Promise<void>
  emitRenewal(subscriptionId: string): Promise<void>
  armOffSessionDecline(customerId: string, on: boolean): Promise<void>
  offSessionVoided(customerId: string): Promise<boolean>
  meterEvents(customerId: string): Promise<Array<{ value: number; identifier: string }>>
  meterSummary(meterId: string, customerId: string, eventName: string, at: Date): Promise<number>
  meteredPrice(priceId: string): Promise<{ metered: boolean; meterId: string | null }>
  billingThreshold(subscriptionId: string): Promise<number | null>
  contractInvoice(invoiceId: string, subscriptionId: string): Promise<{ customFields: Array<{ name: string; value: string }>; daysUntilDue: number | null; emailed: boolean }>
  couponView(couponId: string, promotionCodeId: string): Promise<{ percentOff: number | null; duration: string | null; durationInMonths: number | null; code: string | null; active: boolean }>
  versions(): string[]
  takeVersionError(): string | null
  creditNoteCount(invoiceId: string): Promise<number>
  productTaxCode(productId: string): Promise<string | null>
  attachIntent(orderId: string, status: 'processing' | 'succeeded' | 'failed'): Promise<string>
  priceActive(priceId: string): Promise<boolean>
  closeDispute(paymentIntentId: string, status: 'won' | 'lost', evidence: string, amount: number): Promise<void>
  checkoutFields(sessionId: string): Promise<CheckoutFieldSnapshot>
  confirmSetup(setupIntentId: string, card?: { funding?: 'credit' | 'prepaid' | 'insufficient' | 'hard'; fingerprint?: string }): Promise<void>
  confirmCustomerSetup(accountId: string): Promise<string>
  replaceTrialCard(accountId: string, funding: 'insufficient' | 'hard'): Promise<void>
  payContract(invoiceId: string, kind: 'card' | 'bank_transfer'): Promise<void>
  failSetup(setupIntentId: string): Promise<void>
  noteSetupSucceeded(setupIntentId: string): Promise<void>
  trialWillEnd(subscriptionId: string): Promise<void>
  finishNativeTrial(subscriptionId: string): Promise<void>
  armTrialCharges(steps: Array<'paid' | 'soft' | 'hard'>): Promise<void>
  issueGrantedToken(input: { amountCap: number; currency: string; expiresAt?: string }): Promise<string>
  mcpCheckoutUrl(databaseUrl: string, features: string, serviceId: string): Promise<string>
  armAuthentication(subscriptionId: string, on: boolean): Promise<void>
  armRenewalDecline(subscriptionId: string): Promise<void>
  collectDeclinedRenewal(subscriptionId: string): Promise<void>
  enterPastDue(subscriptionId: string): Promise<void>
  recoverPastDue(customerId: string, subscriptionId: string): Promise<void>
  portalFields(configurationId: string): Promise<PortalFieldSnapshot>
  scheduleEvent(scheduleId: string, type: 'subscription_schedule.completed' | 'subscription_schedule.released' | 'subscription_schedule.canceled'): Promise<string>
  scheduleStatus(scheduleId: string): Promise<string>
  scheduleChargesTax(scheduleId: string): Promise<boolean>
  placeTaxAddress(customerId: string): Promise<void>
  customerAddress(customerId: string): Promise<{ line1: string; city: string; state: string; postalCode: string; country: string }>
  creditNoteFor(invoiceId: string): Promise<{ refundId: string | null; taxMinor: number | null }>
  markTaxLocation(customerId: string, status: 'supported' | 'unrecognized_location'): Promise<void>
  armTaxCalculation(code: string | null): Promise<void>
  clearAutomaticTax(subscriptionId: string): Promise<void>
  subscriptionChargesTax(subscriptionId: string): Promise<boolean>
  sessionCustomer(sessionId: string): Promise<string>
  sessionAmounts(sessionId: string): Promise<TaxAmounts>
  stalePastDue(subscriptionId: string): Promise<string>
  subscriptionEvent(subscriptionId: string, type: 'customer.subscription.updated' | 'customer.subscription.deleted'): Promise<string>
  subscriptionTrialEnd(subscriptionId: string): Promise<number | null>
  postRotatedWebhook(event: Record<string, unknown>, mode?: 'rotated' | 'wrong_secret'): Promise<PostedWebhook>
}

export interface TaxAmounts {
  subtotal: number
  discount: number
  tax: number
  total: number
}

export interface CheckoutFieldSnapshot {
  metadata: Record<string, string>
  allowPromotionCodes: boolean
  trialPeriodDays: number | null
  additionalPriceId: string | null
  billingThresholdMinor: number | null
  amountSubtotal: number | null
  currency: string | null
}

export interface PortalFieldSnapshot {
  allowCancel: boolean
  allowPlanSwitch: boolean
  customerUpdates: string[]
}

export interface Scenario {
  id: string
  description: string
  features: string[]
  capabilities: string[]
  realStripeMethods: string[]
  revalidates: string[]
  requires: ProbeName[]
  tier: ScenarioTier
  backends: ScenarioBackend[]
  backendsReason?: string
  tax?: { mode: 'off' | 'stripe_tax'; defaultTaxBehavior?: 'inclusive' | 'exclusive'; defaultTaxCode?: string; onCalculationError?: 'fail' | 'charge_untaxed' }
  creditClawback?: 'none' | 'unspent_bonus_only' | 'unspent_full'
  allowNegativeCreditBalance?: boolean
  skipReason?: string
  trialCardPolicy?: boolean
  run(ctx: ScenarioContext): Promise<void>
}

export interface SuiteFlags {
  scenarios: string[]
  features: string[]
  tier: SuiteTier
  backend: SuiteBackend
  events: EventDelivery
  keep: boolean
  report?: string
  concurrency?: number
}

export interface ReportEntry {
  id: string
  description: string
  backend: ScenarioBackend
  status: 'passed' | 'failed' | 'skipped'
  reason: string | null
  durationMs: number
  features: string[]
  capabilities: string[]
  realStripeMethods: string[]
  revalidates: string[]
  requestIds: string[]
}

export interface FailureRecord {
  requestId: string
  status: number
  method: string
  path: string
}
