// Copy this file into the host. examples/paid-api/run.ts is only the in-repo runner.
// Feature set: paid-api
import assert from 'node:assert/strict'
import { createTestPayvora } from 'payvora/testing'

const { payvora, stripe } = await createTestPayvora({ features: 'paid-api' })
await payvora.registerService({
  id: 'echo',
  version: '1.0',
  description: 'Echo a prompt',
  inputSchema: {
    type: 'object',
    required: ['prompt'],
    additionalProperties: false,
    properties: { prompt: { type: 'string', maxLength: 2000 } },
  },
  pricing: { type: 'fixed', amountMinor: 500, currency: 'usd' },
  fulfillment: { mode: 'sync', handler: async (input) => ({ echo: input.prompt }) },
})

const quote = await payvora.quotes.create({ serviceId: 'echo', input: { prompt: 'hello' } })
const order = await payvora.orders.create({ quoteId: quote.id, idempotencyKey: 'example-order' })
const session = await payvora.orders.payCheckout({
  orderId: order.orderId,
  accessToken: order.accessToken!,
  successUrl: 'https://example.test/success',
  cancelUrl: 'https://example.test/cancel',
  idempotencyKey: 'example-pay',
})
await payvora.webhooks.handleEvent(stripe.completeCheckout(session.sessionId))
const paid = await payvora.orders.get({ orderId: order.orderId, accessToken: order.accessToken! })
assert.equal(paid.fulfillmentStatus, 'succeeded')
assert.deepEqual(paid.result, { echo: 'hello' })
await payvora.close()
console.log(JSON.stringify({ orderId: order.orderId, result: paid.result }))
