// In-repo runner. Copy host.snippet.ts into the host.
// Feature set: paid-api
import assert from 'node:assert/strict'
import { createMcpServer } from '../../packages/payvora/dist/mcp/index.js'
import { createTestPayvora } from '../../packages/payvora/dist/testing/index.js'

const { payvora } = await createTestPayvora({ features: 'paid-api' })
await payvora.registerService({
  id: 'doc',
  version: '1.0',
  description: 'Document',
  inputSchema: { type: 'object', additionalProperties: true },
  pricing: { type: 'fixed', amountMinor: 500, currency: 'usd' },
  fulfillment: { mode: 'sync', handler: async () => ({ ok: true }) },
})
const quote = await payvora.quotes.create({ serviceId: 'doc', input: { name: 'mcp' } })
const order = await payvora.orders.create({ quoteId: quote.id, idempotencyKey: 'mcp-recipe-order' })
const mcp = createMcpServer(payvora)
const tools = await mcp.handle({ id: 1, method: 'tools/list' })
const text = JSON.stringify(tools)
assert.equal(text.includes('sharedPaymentToken'), false)
assert.equal(text.includes('paymentCredential'), false)
const pay = await mcp.handle({
  id: 2,
  method: 'tools/call',
  params: {
    name: 'pay_order',
    arguments: {
      orderId: order.orderId,
      accessToken: order.accessToken,
      successUrl: 'https://app.test/success',
      cancelUrl: 'https://app.test/cancel',
      idempotencyKey: 'mcp-recipe-pay',
    },
  },
})
assert.match(JSON.stringify(pay), /checkout\.stripe\.test/)
await payvora.close()
console.log(JSON.stringify({ ok: true, recipe: 'mcp-checkout' }))
