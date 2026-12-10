// Feature set: all
import { createServer } from 'node:http'
import { createPayvora } from '../../packages/payvora/dist/server/index.js'
import { createPayvoraHandler } from '../../packages/payvora/dist/http/index.js'

const databaseUrl = process.env.PAYVORA_DATABASE_URL ?? 'sqlite:./payvora.sqlite'
const payvora = createPayvora({
  storage: { databaseUrl },
  features: 'all',
  featureEnv: null,
  stripe: {
    mode: process.env.PAYVORA_STRIPE_MODE === 'live' ? 'live' : process.env.PAYVORA_STRIPE_MODE === 'test' ? 'test' : 'fake',
    secretKey: process.env.PAYVORA_STRIPE_SECRET_KEY ?? 'sk_test_replace_me',
    webhookSecret: process.env.PAYVORA_STRIPE_WEBHOOK_SECRET ?? 'whsec_replace_me',
    businessProfileId: process.env.PAYVORA_STRIPE_BUSINESS_PROFILE_ID,
    channels: ['checkout'],
  },
  liveAuthorized: process.env.PAYVORA_LIVE_AUTHORIZED === 'true',
})

export async function start(port = Number(process.env.PORT ?? 8787)) {
  await payvora.migrate()
  const handler = createPayvoraHandler({
    payvora,
    authenticate: async () => ({ accountId: 'acct_demo', isOwner: true }),
  })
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
    const response = await handler(request)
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

if (process.argv.includes('--check')) {
  const server = await start(0)
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Payvora example did not bind a port')
  const response = await fetch(`http://127.0.0.1:${address.port}/health`)
  if (!response.ok) throw new Error(`Health check failed with ${response.status}`)
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
  console.log(JSON.stringify({ ok: true, recipe: 'node-sqlite' }))
}
