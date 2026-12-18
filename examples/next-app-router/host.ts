// In-repo runner. Copy host.snippet.ts into the host.
// Feature set: all
import { createPayvoraHandler } from '../../packages/payvora/dist/http/index.js'
import { createPayvora, seedStarterCatalog } from '../../packages/payvora/dist/server/index.js'
import { FakeStripe } from '../../packages/payvora/dist/stripe/index.js'

const checking = process.argv.includes('--check')
const databaseUrl = process.env.PAYVORA_DATABASE_URL ?? (checking ? 'sqlite::memory:' : 'sqlite:./payvora.sqlite')
const mode = process.env.PAYVORA_STRIPE_MODE === 'live' ? 'live' : process.env.PAYVORA_STRIPE_MODE === 'test' ? 'test' : 'fake'

export const stripe = mode === 'fake' ? new FakeStripe() : null
export const payvora = createPayvora({
  storage: { databaseUrl },
  features: 'all',
  featureEnv: null,
  stripe: {
    mode,
    secretKey: process.env.PAYVORA_STRIPE_SECRET_KEY ?? 'sk_test_replace_me',
    webhookSecret: process.env.PAYVORA_STRIPE_WEBHOOK_SECRET ?? 'whsec_replace_me',
    businessProfileId: process.env.PAYVORA_STRIPE_BUSINESS_PROFILE_ID,
    channels: ['checkout'],
  },
  liveAuthorized: process.env.PAYVORA_LIVE_AUTHORIZED === 'true',
}, stripe ? { stripe } : undefined)

export const handler = createPayvoraHandler({
  payvora,
  authenticate: async (request) => ({
    accountId: request.headers.get('x-account-id') ?? 'acct_demo',
    isOwner: true,
    isAdmin: request.headers.get('x-admin') === '1',
  }),
})

let booted: Promise<void> | null = null

export function boot(): Promise<void> {
  booted ??= (async () => {
    await payvora.migrate()
    await seedStarterCatalog(payvora)
  })()
  return booted
}
