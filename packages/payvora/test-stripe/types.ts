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
  clock: { id: string; now(): Date; noteShortestInterval(interval: 'day' | 'week' | 'month' | 'year', count?: number): void }
  events: {
    waitForEvent(type: string, predicate: (event: { type: string; data?: Record<string, unknown> }) => boolean, timeoutMs: number): Promise<{ type: string }>
    deliverPendingEvents(): Promise<void>
    drainOutbox(): Promise<void>
    runWorkerOnce(): Promise<void>
    runReconcile(input?: { dryRun?: boolean; enableTaxOnExistingSubscriptions?: boolean }): Promise<unknown>
  }
  cards: typeof cards
  assert: ScenarioAssert
  runId: string
  advanceClock(to: Date): Promise<void>
  ids: {
    account(name: string): string
    slug(name: string): string
    lookupKey(name: string): string
    meterEvent(name: string): string
    idempotency(name: string): string
  }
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
  tax?: { mode: 'off' | 'stripe_tax'; defaultTaxBehavior?: 'inclusive' | 'exclusive' }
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
