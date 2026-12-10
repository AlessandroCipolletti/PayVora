import { STRIPE_API_VERSION } from '../dist/stripe/version.js'
import { sleep, stripeCall } from './safety.js'

const TWO_YEARS_MS = 2 * 365 * 24 * 60 * 60 * 1000
const INTERVAL_MS = { day: 86_400_000, week: 7 * 86_400_000, month: 30 * 86_400_000, year: 365 * 86_400_000 }

export interface Clock {
  id: string
  now(): Date
  advance(to: Date): Promise<void>
  close(): Promise<void>
  maxAdvanceMs(): number
  noteShortestInterval(interval: keyof typeof INTERVAL_MS, count?: number): void
}

export const CLOCK_EPOCH = new Date('2026-06-01T00:00:00.000Z')

export function simulatedClock(runId: string): Clock {
  let current = new Date(CLOCK_EPOCH.getTime())
  let shortest = TWO_YEARS_MS
  return {
    id: `clock_${runId}`,
    now: () => new Date(current.getTime()),
    async advance(to: Date) {
      current = new Date(to.getTime())
    },
    async close() {},
    maxAdvanceMs: () => shortest,
    noteShortestInterval(interval, count = 1) {
      shortest = Math.min(shortest, 2 * INTERVAL_MS[interval] * count)
    },
  }
}

export async function stripeClock(fetchImpl: typeof fetch, secretKey: string, runId: string): Promise<Clock> {
  let current = new Date(CLOCK_EPOCH.getTime())
  let shortest = TWO_YEARS_MS
  const created = await stripeCall(fetchImpl, secretKey, STRIPE_API_VERSION, 'POST', '/v1/test_helpers/test_clocks', {
    frozen_time: Math.floor(current.getTime() / 1000),
    name: `payvora-${runId}`,
  }, `clock-${runId}`)
  if (!created.ok) {
    throw new Error(stripeMessage(created.json, created.status))
  }
  const id = String(created.json.id)
  await waitUntilReady(fetchImpl, secretKey, id)
  current = new Date(Number(created.json.frozen_time) * 1000)
  return {
    id,
    now: () => new Date(current.getTime()),
    async advance(to: Date) {
      const moved = await stripeCall(fetchImpl, secretKey, STRIPE_API_VERSION, 'POST', `/v1/test_helpers/test_clocks/${id}/advance`, {
        frozen_time: Math.floor(to.getTime() / 1000),
      }, `advance-${runId}-${to.getTime()}`)
      if (!moved.ok) {
        throw new Error(stripeMessage(moved.json, moved.status))
      }
      await waitUntilReady(fetchImpl, secretKey, id)
      current = new Date(to.getTime())
    },
    async close() {
      const deleted = await stripeCall(fetchImpl, secretKey, STRIPE_API_VERSION, 'DELETE', `/v1/test_helpers/test_clocks/${id}`)
      if (!deleted.ok && deleted.status !== 404) {
        throw new Error(stripeMessage(deleted.json, deleted.status))
      }
    },
    maxAdvanceMs: () => shortest,
    noteShortestInterval(interval, count = 1) {
      shortest = Math.min(shortest, 2 * INTERVAL_MS[interval] * count)
    },
  }
}

async function waitUntilReady(fetchImpl: typeof fetch, secretKey: string, id: string): Promise<void> {
  const deadline = Date.now() + 120_000
  for (;;) {
    const current = await stripeCall(fetchImpl, secretKey, STRIPE_API_VERSION, 'GET', `/v1/test_helpers/test_clocks/${id}`)
    if (!current.ok) {
      throw new Error(stripeMessage(current.json, current.status))
    }
    if (current.json?.status === 'ready') {
      return
    }
    if (Date.now() > deadline) {
      throw new Error('The Stripe test clock did not become ready')
    }
    await sleep(500)
  }
}

function stripeMessage(json: any, status: number): string {
  const message = typeof json?.error?.message === 'string' ? json.error.message : `Stripe request failed (${status})`
  return message
}
