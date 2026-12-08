import { createPayvora, type Payvora } from '../server/payvora.js'
import { FakeStripe } from '../stripe/fake.js'
import { signStripeHeader } from '../stripe/webhook.js'

export interface TestPayvoraOptions {
  databaseUrl?: string
  now?: () => Date
  channels?: Array<'checkout' | 'spt' | 'mpp'>
  businessProfileId?: string
}

export async function createTestPayvora(options: TestPayvoraOptions = {}): Promise<{ payvora: Payvora; stripe: FakeStripe }> {
  const stripe = new FakeStripe()
  const payvora = createPayvora(
    {
      storage: { databaseUrl: options.databaseUrl ?? 'sqlite::memory:' },
      autoMigrate: true,
      now: options.now,
      verifiedChannels: ['checkout', 'spt', 'mpp'],
      stripe: {
        mode: 'fake',
        secretKey: 'sk_test_fake',
        webhookSecret: 'whsec_test',
        businessProfileId: options.businessProfileId ?? 'profile_test',
        channels: options.channels ?? ['checkout', 'spt', 'mpp'],
      },
    },
    { stripe },
  )
  await payvora.migrate()
  return { payvora, stripe }
}

export { signStripeHeader, FakeStripe }
