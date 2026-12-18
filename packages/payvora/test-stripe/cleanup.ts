import { STRIPE_API_VERSION } from '../dist/stripe/version.js'
import { listStripe, stripeCall, type CreatedObject } from './safety.js'

const DAY_MS = 24 * 60 * 60 * 1000

export async function cleanupCreated(fetchImpl: typeof fetch, secretKey: string, runId: string, created: CreatedObject[]): Promise<void> {
  const clocks = created.filter((item) => item.object === 'test_helpers.test_clock')
  for (const clock of clocks) {
    await mutate(fetchImpl, secretKey, 'DELETE', `/v1/test_helpers/test_clocks/${clock.id}`)
  }
  await cleanupObjects(fetchImpl, secretKey, runId, created.filter((item) => item.object !== 'test_helpers.test_clock' && !item.onClock))
}

export async function runJanitor(fetchImpl: typeof fetch, secretKey: string): Promise<void> {
  const cutoff = Math.floor((Date.now() - DAY_MS) / 1000)
  const clocks = await listStripe(fetchImpl, secretKey, STRIPE_API_VERSION, '/v1/test_helpers/test_clocks')
  for (const clock of clocks) {
    if (typeof clock.created === 'number' && clock.created < cutoff && String(clock.name ?? '').startsWith('payvora-')) {
      await mutate(fetchImpl, secretKey, 'DELETE', `/v1/test_helpers/test_clocks/${clock.id}`)
    }
  }
  const lists: Array<{ path: string; object: string }> = [
    { path: '/v1/checkout/sessions', object: 'checkout.session' },
    { path: '/v1/prices', object: 'price' },
    { path: '/v1/products', object: 'product' },
    { path: '/v1/promotion_codes', object: 'promotion_code' },
    { path: '/v1/coupons', object: 'coupon' },
    { path: '/v1/billing/meters', object: 'billing.meter' },
    { path: '/v1/setup_intents', object: 'setup_intent' },
    { path: '/v1/subscriptions', object: 'subscription' },
    { path: '/v1/customers', object: 'customer' },
  ]
  for (const list of lists) {
    const rows = await listStripe(fetchImpl, secretKey, STRIPE_API_VERSION, list.path)
    const stale = rows.filter((row) => taggedAndOld(row, cutoff)).map((row) => ({ id: String(row.id), object: list.object, onClock: false }))
    await cleanupObjects(fetchImpl, secretKey, 'janitor', stale)
  }
}

async function cleanupObjects(fetchImpl: typeof fetch, secretKey: string, runId: string, created: CreatedObject[]): Promise<void> {
  const order = ['checkout.session', 'subscription', 'price', 'product', 'promotion_code', 'coupon', 'billing.meter', 'setup_intent', 'customer']
  const sorted = [...created].sort((left, right) => order.indexOf(left.object) - order.indexOf(right.object))
  for (const item of sorted) {
    const key = `${runId}-${item.object}-${item.id}`
    if (item.object === 'checkout.session') {
      await mutate(fetchImpl, secretKey, 'POST', `/v1/checkout/sessions/${item.id}/expire`, {}, key)
    } else if (item.object === 'subscription') {
      await mutate(fetchImpl, secretKey, 'DELETE', `/v1/subscriptions/${item.id}`)
    } else if (item.object === 'price') {
      await mutate(fetchImpl, secretKey, 'POST', `/v1/prices/${item.id}`, { active: false }, key)
    } else if (item.object === 'product') {
      await mutate(fetchImpl, secretKey, 'POST', `/v1/products/${item.id}`, { active: false }, key)
    } else if (item.object === 'promotion_code') {
      await mutate(fetchImpl, secretKey, 'POST', `/v1/promotion_codes/${item.id}`, { active: false }, key)
    } else if (item.object === 'coupon') {
      await mutate(fetchImpl, secretKey, 'DELETE', `/v1/coupons/${item.id}`)
    } else if (item.object === 'billing.meter') {
      await mutate(fetchImpl, secretKey, 'POST', `/v1/billing/meters/${item.id}/deactivate`, {}, key)
    } else if (item.object === 'setup_intent') {
      await mutate(fetchImpl, secretKey, 'POST', `/v1/setup_intents/${item.id}/cancel`, {}, key)
    } else if (item.object === 'customer') {
      await mutate(fetchImpl, secretKey, 'DELETE', `/v1/customers/${item.id}`)
    }
  }
}

function taggedAndOld(row: { created?: number; metadata?: Record<string, string> }, cutoff: number): boolean {
  return typeof row.created === 'number' && row.created < cutoff && Boolean(row.metadata?.payvora_test_run)
}

async function mutate(fetchImpl: typeof fetch, secretKey: string, method: string, path: string, body?: Record<string, unknown>, idempotencyKey?: string): Promise<void> {
  const result = await stripeCall(fetchImpl, secretKey, STRIPE_API_VERSION, method, path, body, method === 'POST' ? idempotencyKey : undefined)
  if (result.ok || result.status === 404) {
    return
  }
  const code = String(result.json?.error?.code ?? '')
  if (code === 'resource_missing' || code === 'setup_intent_unexpected_state' || code === 'payment_intent_unexpected_state') {
    return
  }
  if (path.endsWith('/expire') && result.status === 400) {
    return
  }
  const message = typeof result.json?.error?.message === 'string' ? result.json.error.message : `Stripe cleanup failed (${result.status})`
  throw new Error(message)
}
