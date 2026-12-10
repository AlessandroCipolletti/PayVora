import type { TaxConfigInput } from '../config.js'
import { createPayvora, type Payvora } from '../server/payvora.js'
import { FakeStripe } from '../stripe/fake.js'
import { signStripeHeader } from '../stripe/webhook.js'

export interface TestPayvoraOptions {
  databaseUrl?: string
  features?: string
  now?: () => Date
  channels?: Array<'checkout' | 'spt' | 'mpp'>
  businessProfileId?: string
  tax?: TaxConfigInput
  reportingCurrency?: string
  fxRateProvider?: (from: string, to: string, date: string) => number | null
  creditClawback?: 'none' | 'unspent_bonus_only' | 'unspent_full'
  allowNegativeCreditBalance?: boolean
  blockDebitWhenInDebt?: boolean
  beforeStartTrial?: (input: { accountId: string; cardFingerprint: string | null; cardFunding: string | null; paymentMethodId: string }) => void | Promise<void>
  trialFailedCardCap?: number
  retention?: {
    webhookInboxDays?: number
    publishedOutboxDays?: number
    expiredChallengesDays?: number
    settledReservationsDays?: number
    batchSize?: number
    autoPruneInWorker?: boolean
  }
}

export async function createTestPayvora(options: TestPayvoraOptions = {}): Promise<{ payvora: Payvora; stripe: FakeStripe }> {
  const stripe = new FakeStripe()
  const payvora = createPayvora(
    {
      storage: { databaseUrl: options.databaseUrl ?? 'sqlite::memory:' },
      features: options.features ?? 'all',
      featureEnv: null,
      autoMigrate: true,
      now: options.now,
      verifiedChannels: ['checkout', 'spt', 'mpp'],
      reportingCurrency: options.reportingCurrency,
      fxRateProvider: options.fxRateProvider,
      creditClawback: options.creditClawback,
      allowNegativeCreditBalance: options.allowNegativeCreditBalance,
      blockDebitWhenInDebt: options.blockDebitWhenInDebt,
      beforeStartTrial: options.beforeStartTrial,
      trialFailedCardCap: options.trialFailedCardCap,
      retention: options.retention,
      stripe: {
        mode: 'fake',
        secretKey: 'sk_test_fake',
        webhookSecret: 'whsec_test',
        businessProfileId: options.businessProfileId ?? 'profile_test',
        channels: options.channels ?? ['checkout', 'spt', 'mpp'],
        tax: options.tax,
      },
    },
    { stripe },
  )
  await payvora.migrate()
  return { payvora, stripe }
}

export { signStripeHeader, FakeStripe }
