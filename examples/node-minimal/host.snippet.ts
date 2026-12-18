// Copy this file into the host. examples/node-minimal/server.ts is only the in-repo runner.
// Feature set: all
// Express: mount `middleware` before express.json() so the webhook body stays raw.
//   import express from 'express'
//   const app = express()
//   app.use(middleware)
import { createServer } from 'node:http'
import { createPayvoraHandler, expressMiddleware } from 'payvora/http'
import { createPayvora } from 'payvora/server'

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

const handler = createPayvoraHandler({
  payvora,
  authenticate: async () => ({ accountId: 'acct_demo', isOwner: true }),
})

export const middleware = expressMiddleware(handler)

export async function start(port = Number(process.env.PORT ?? 8787)) {
  await payvora.migrate()
  const server = createServer(middleware)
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
