// Copy this file into the host. examples/nestjs/main.ts is only the in-repo runner.
// Feature set: all
// Nest controller: turn off the JSON body parser for POST /internal/webhooks/stripe,
// copy the raw request bytes into a Web Request, then return handle(request).
import { createServer } from 'node:http'
import { createPayvoraHandler } from 'payvora/http'
import { createPayvora, seedStarterCatalog } from 'payvora/server'
import { FakeStripe } from 'payvora/stripe'

const checking = process.argv.includes('--check')
const databaseUrl = process.env.PAYVORA_DATABASE_URL ?? (checking ? 'sqlite::memory:' : 'sqlite:./payvora.sqlite')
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

/** Same call a Nest controller method makes after it copies the raw body into a Web Request. */
export async function handle(request: Request): Promise<Response> {
  return handler(request)
}

export async function boot(): Promise<void> {
  await payvora.migrate()
  await seedStarterCatalog(payvora)
}

export async function start(port = Number(process.env.PORT ?? 8787)) {
  await boot()
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(Buffer.from(chunk))
    const body = Buffer.concat(chunks)
    const request = new Request(url, {
      method: req.method,
      headers: req.headers as HeadersInit,
      body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body,
    })
    const response = await handle(request)
    res.statusCode = response.status
    response.headers.forEach((value, key) => res.setHeader(key, value))
    res.end(Buffer.from(await response.arrayBuffer()))
  })
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve))
  return server
}

if (process.argv.includes('--listen')) {
  await start()
}

if (checking) {
  const server = await start(0)
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Nest example did not bind a port')
  const base = `http://127.0.0.1:${address.port}`
  const health = await fetch(`${base}/health`)
  if (!health.ok) throw new Error(`Health check failed with ${health.status}`)
  const plans = await fetch(`${base}/v1/plans`).then(async (response) => response.json() as Promise<Array<{ id: string; slug: string }>>)
  const packs = await fetch(`${base}/v1/credit-packages`).then(async (response) => response.json() as Promise<Array<{ id: string; slug: string }>>)
  const offers = await fetch(`${base}/v1/one-time-prices`).then(async (response) => response.json() as Promise<Array<{ id: string; slug: string }>>)
  if (!plans.some((plan) => plan.slug === 'starter')) throw new Error('Starter plan was not seeded')
  if (!packs.some((pack) => pack.slug === 'starter-pack')) throw new Error('Starter pack was not seeded')
  if (!offers.some((offer) => offer.slug === 'starter-export')) throw new Error('Starter one-time price was not seeded')
  const quote = await fetch(`${base}/v1/quotes`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ oneTimePriceId: offers[0]?.id, input: {} }),
  })
  if (quote.status !== 201) throw new Error(`One-time quote failed with ${quote.status}`)
  const checkout = await fetch(`${base}/v1/checkout/subscription`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ accountId: 'acct_demo', planId: plans[0]?.id, billingInterval: 'month', successUrl: 'https://app.example/success', cancelUrl: 'https://app.example/cancel' }),
  })
  if (checkout.status !== 201) throw new Error(`Plan checkout failed with ${checkout.status}`)
  const session = await checkout.json() as { id?: string }
  if (!stripe || !session.id) throw new Error('Plan checkout did not return a session')
  await payvora.webhooks.handleEvent(stripe.completeCheckout(session.id))
  const pack = packs.find((item) => item.slug === 'starter-pack')
  const packCheckout = await fetch(`${base}/v1/checkout/credit-package`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ accountId: 'acct_demo', packageId: pack?.id, successUrl: 'https://app.example/success', cancelUrl: 'https://app.example/cancel' }),
  })
  if (packCheckout.status !== 201) throw new Error(`Credit package checkout failed with ${packCheckout.status}`)
  const webhook = await fetch(`${base}/internal/webhooks/stripe`, { method: 'POST', headers: { 'stripe-signature': 't=1,v1=bad' }, body: '{}' })
  if (webhook.status !== 400) throw new Error(`Raw webhook did not reject a bad signature (${webhook.status})`)
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
  await payvora.close()
  console.log(JSON.stringify({ ok: true, recipe: 'nestjs' }))
}
