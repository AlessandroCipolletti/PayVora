// In-repo runner. Copy host.snippet.ts into the host.
// Feature set: all
import { createServer } from 'node:http'
import { payvora, boot, stripe } from './host.ts'
import { paywallResponse } from './paywall.ts'
import { DELETE, GET, PATCH, POST, PUT } from './route.ts'

const methods: Record<string, (request: Request) => Promise<Response>> = { GET, POST, PATCH, PUT, DELETE }

export async function start(port = Number(process.env.PORT ?? 8788)) {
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
    const response = url.pathname === '/' ? await paywallResponse() : await (methods[req.method ?? 'GET'] ?? GET)(request)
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
  if (!address || typeof address === 'string') throw new Error('Next example did not bind a port')
  const base = `http://127.0.0.1:${address.port}`
  const page = await fetch(base)
  const html = await page.text()
  if (!page.ok || !html.includes('Starter') || !html.includes('Starter pack') || !html.includes('Starter export')) {
    throw new Error('Paywall did not list the starter catalog')
  }
  const health = await fetch(`${base}/health`)
  if (!health.ok) throw new Error(`Health check failed with ${health.status}`)
  const plans = await fetch(`${base}/v1/plans`).then(async (response) => response.json() as Promise<Array<{ id: string; slug: string }>>)
  const packs = await fetch(`${base}/v1/credit-packages`).then(async (response) => response.json() as Promise<Array<{ id: string; slug: string }>>)
  const offers = await fetch(`${base}/v1/one-time-prices`).then(async (response) => response.json() as Promise<Array<{ id: string }>>)
  const quote = await fetch(`${base}/v1/quotes`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ oneTimePriceId: offers[0]?.id, input: {} }) })
  if (quote.status !== 201) throw new Error(`One-time quote failed with ${quote.status}`)
  const checkout = await fetch(`${base}/v1/checkout/subscription`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ accountId: 'acct_demo', planId: plans.find((plan) => plan.slug === 'starter')?.id, billingInterval: 'month', successUrl: 'https://app.example/success', cancelUrl: 'https://app.example/cancel' }),
  })
  if (checkout.status !== 201) throw new Error(`Plan checkout failed with ${checkout.status}`)
  const session = await checkout.json() as { id?: string }
  if (!stripe || !session.id) throw new Error('Plan checkout did not return a session')
  await payvora.webhooks.handleEvent(stripe.completeCheckout(session.id))
  const packCheckout = await fetch(`${base}/v1/checkout/credit-package`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ accountId: 'acct_demo', packageId: packs.find((pack) => pack.slug === 'starter-pack')?.id, successUrl: 'https://app.example/success', cancelUrl: 'https://app.example/cancel' }),
  })
  if (packCheckout.status !== 201) throw new Error(`Credit package checkout failed with ${packCheckout.status}`)
  const webhook = await fetch(`${base}/internal/webhooks/stripe`, { method: 'POST', headers: { 'stripe-signature': 't=1,v1=bad' }, body: '{}' })
  if (webhook.status !== 400) throw new Error(`Raw webhook did not reject a bad signature (${webhook.status})`)
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
  await payvora.close()
  console.log(JSON.stringify({ ok: true, recipe: 'next-app-router' }))
}
