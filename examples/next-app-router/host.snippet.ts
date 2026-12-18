// Copy this file to app/payvora/[[...path]]/route.ts. examples/next-app-router/server.ts is only the in-repo runner.
// Return the Web Response unchanged. Do not parse the webhook body before the handler.
// Feature set: all
import { createPayvoraHandler } from 'payvora/http'
import { createPayvora, seedStarterCatalog } from 'payvora/server'
import { FakeStripe } from 'payvora/stripe'

export const runtime = 'nodejs'

const databaseUrl = process.env.PAYVORA_DATABASE_URL ?? 'sqlite:./payvora.sqlite'
const mode = process.env.PAYVORA_STRIPE_MODE === 'live' ? 'live' : process.env.PAYVORA_STRIPE_MODE === 'test' ? 'test' : 'fake'

const stripe = mode === 'fake' ? new FakeStripe() : null
const payvora = createPayvora({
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

const handler = createPayvoraHandler({
  payvora,
  authenticate: async (request) => ({
    accountId: request.headers.get('x-account-id') ?? 'acct_demo',
    isOwner: true,
    isAdmin: request.headers.get('x-admin') === '1',
  }),
})

let booted: Promise<void> | null = null

function boot(): Promise<void> {
  booted ??= (async () => {
    await payvora.migrate()
    await seedStarterCatalog(payvora)
  })()
  return booted
}

export async function GET(request: Request): Promise<Response> {
  await boot()
  return handler(request)
}

export async function POST(request: Request): Promise<Response> {
  await boot()
  return handler(request)
}

export async function PATCH(request: Request): Promise<Response> {
  await boot()
  return handler(request)
}

export async function PUT(request: Request): Promise<Response> {
  await boot()
  return handler(request)
}

export async function DELETE(request: Request): Promise<Response> {
  await boot()
  return handler(request)
}
