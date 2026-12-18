// In-repo runner. Copy host.snippet.ts into the host.
// Feature set: paid-api
import assert from 'node:assert/strict'
import { createBuyer } from '../../packages/payvora/dist/buyer/index.js'
import { createPayvoraHandler } from '../../packages/payvora/dist/http/index.js'
import { createTestPayvora } from '../../packages/payvora/dist/testing/index.js'

const urls = { successUrl: 'https://app.test/success', cancelUrl: 'https://app.test/cancel' }
const { payvora } = await createTestPayvora({ features: 'paid-api' })
await payvora.registerService({
  id: 'doc',
  version: '1.0',
  description: 'Document',
  inputSchema: { type: 'object', additionalProperties: true },
  pricing: { type: 'fixed', amountMinor: 500, currency: 'usd' },
  fulfillment: { mode: 'sync', handler: async () => ({ ok: true }) },
})
const handler = createPayvoraHandler({ payvora })
const buyer = createBuyer({
  baseUrl: 'http://merchant.test',
  fetchImpl: async (input, init) => handler(new Request(input, init)),
})
const listed = await buyer.listServices()
assert.equal(listed.status, 200)
const described = await buyer.getService('doc')
assert.equal(described.status, 200)
const quote = await buyer.quote({ serviceId: 'doc', input: { name: 'buyer' } })
const order = await buyer.createOrder(quote.body.id, 'buyer-recipe')
const checkout = await buyer.payCheckout(order.body.orderId, order.body.accessToken, urls, 'buyer-pay')
assert.equal(checkout.status, 201)
await payvora.close()
console.log(JSON.stringify({ ok: true, recipe: 'buyer-http', orderId: order.body.orderId }))
