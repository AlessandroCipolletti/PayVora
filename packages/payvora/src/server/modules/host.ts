import type { ResolvedTax } from '../../config.js'
import type { FeatureId } from '../../features/registry.js'
import type { PayvoraStore } from '../../storage/store.js'
import type { StripePort } from '../../stripe/types.js'

export interface ModuleHost {
  config: {
    currency: string
    now(): Date
    quoteTtlSeconds: number
    liveAuthorized: boolean
    verifiedChannels: string[]
    blockDebitWhenPastDue: boolean
    blockDebitWhenPaused: boolean
    creditThresholdPercents: number[]
    reportingCurrency?: string | null
    fxRateProvider?: (from: string, to: string, date: string) => number | null
    creditClawback?: 'none' | 'unspent_bonus_only' | 'unspent_full'
    allowNegativeCreditBalance?: boolean
    blockDebitWhenInDebt?: boolean
    webhookVerifier?: (input: { rawBody: string; signature: string; secret?: string; nowMs: number }) => void | Promise<void>
    beforeStartTrial?: (input: { accountId: string; cardFingerprint: string | null; cardFunding: string | null; paymentMethodId: string }) => void | Promise<void>
    trialFailedCardCap: number
    features: readonly FeatureId[]
    retention: {
      webhookInboxDays: number
      publishedOutboxDays: number
      expiredChallengesDays: number
      settledReservationsDays: number
      batchSize: number
      autoPruneInWorker: boolean
    }
    stripe: { secretKey?: string; webhookSecret?: string; businessProfileId?: string; mode: string; channels: string[]; tax: ResolvedTax; apiVersion?: string }
  }
  stripe: StripePort | null
  catalog: { syncPlan(id: string): Promise<{ id?: string } | null | undefined>; upsertPlan(input: any): Promise<any>; syncCreditPackage(id: string): Promise<{ id?: string } | null | undefined>; syncOneTimePrice(id: string): Promise<{ id?: string } | null | undefined>; syncAddon(id: string): Promise<{ id?: string; stripePriceId?: string | null } | null | undefined>; listPublicPlans(): Promise<any[]>; listCreditPackages(publicOnly?: boolean): Promise<any[]>; listOneTimePrices(publicOnly?: boolean): Promise<any[]> }
  services: { list(): Promise<any[]> }
  credits: { grant(input: any): Promise<any>; tryDebit(input: any): Promise<any>; getBalance(accountId: string): Promise<any>; rollPlanLots(accountId: string): Promise<any>; expireDueLots(): Promise<{ expired: number }>; expireDueReservations(): Promise<{ expired: number }>; processDueDrips(): Promise<{ issued: number }> }
  checkout: { createSubscription(input: any): Promise<any>; createCreditPackage(input: any): Promise<any>; createOneTime(input: any): Promise<any> }
  discounts: { validate(input: any): Promise<any>; sync(id: string): Promise<any> }
  webhooks: { handleEvent(event: any): Promise<any> }
  use(): Promise<PayvoraStore>
  requireStripe(): StripePort
  channelEnabled(channel: string): boolean
  ensureOrderPrice(order: { id: string; totalMinor: number; currency: string }, pricing?: { taxBehavior?: string | null; taxCode?: string | null }): Promise<string>
  withLock<T>(key: string, fn: () => Promise<T>): Promise<T>
  buildOpenApi(): unknown
  [extra: string]: any
}
