import { spawn, type ChildProcess } from 'node:child_process'
import { signStripeHeader } from '../dist/stripe/webhook.js'
import { STRIPE_API_VERSION } from '../dist/stripe/version.js'
import type { FakeStripe } from '../dist/stripe/fake.js'
import type { StripeEvent } from '../dist/stripe/types.js'
import { stripeCall } from './safety.js'
import type { CreatedObject } from './safety.js'

export interface CliListener {
  secret: string
  stop(): Promise<void>
}

export function startCliListener(baseUrl: string, secretKey: string): Promise<CliListener> {
  return new Promise((resolve, reject) => {
    const child = spawn('stripe', ['listen', '--forward-to', `${baseUrl}/internal/webhooks/stripe`, '--api-key', secretKey, '--print-secret'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let buffer = ''
    let settled = false
    const timer = setTimeout(() => finish(() => reject(new Error('The Stripe CLI did not print a webhook secret')), child), 20_000)
    child.on('error', () => finish(() => reject(new Error('The Stripe CLI is not installed')), child))
    child.stdout.on('data', (chunk: Buffer) => {
      buffer += String(chunk)
      const match = buffer.match(/whsec_[A-Za-z0-9]+/)
      if (!match) {
        return
      }
      const secret = match[0]
      buffer = ''
      finish(() => resolve({
        secret,
        stop: () => stopChild(child),
      }), child, false)
    })
    child.on('exit', () => {
      if (!settled) {
        finish(() => reject(new Error('The Stripe CLI stopped before printing a webhook secret')), child)
      }
    })

    function finish(done: () => void, process: ChildProcess, kill = true): void {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      if (kill) {
        process.kill()
      }
      done()
    }
  })
}

export async function deliverEvents(input: {
  backend: 'fake' | 'stripe'
  events: 'poll' | 'cli'
  fake?: FakeStripe
  fetchImpl: typeof fetch
  secretKey: string
  baseUrl: string
  webhookSecret: string
  runId: string
  since: number
  created: CreatedObject[]
  now: Date
  seen: Set<string>
}): Promise<void> {
  const pending = input.backend === 'fake'
    ? input.fake?.takeStripeEvents() ?? []
    : input.events === 'poll'
      ? await pollEvents(input)
      : []
  for (const event of pending) {
    if (input.seen.has(event.id)) {
      continue
    }
    input.seen.add(event.id)
    const payload = JSON.stringify({ ...event, api_version: event.api_version ?? STRIPE_API_VERSION })
    const signature = signStripeHeader(input.webhookSecret, payload, Math.floor(input.now.getTime() / 1000))
    const response = await fetch(`${input.baseUrl}/internal/webhooks/stripe`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': signature },
      body: payload,
    })
    if (!response.ok) {
      const text = await response.text()
      if (text.startsWith('Stripe api_version')) {
        throw new Error(text)
      }
      throw new Error(`webhook delivery failed (${response.status}) ${event.type} ${text.slice(0, 300)}`)
    }
  }
}

async function pollEvents(input: { fetchImpl: typeof fetch; secretKey: string; runId: string; since: number; created: CreatedObject[] }): Promise<StripeEvent[]> {
  const ids = new Set(input.created.map((item) => item.id))
  const found: StripeEvent[] = []
  const now = Math.floor(Date.now() / 1000)
  const windows: Array<[number, number]> = [
    [input.since, input.since + 150 * 24 * 60 * 60],
    [now - 60 * 60, now + 60],
  ]
  for (const [gte, lte] of windows) {
    let startingAfter = ''
    for (let pageNumber = 0; pageNumber < 15; pageNumber += 1) {
      const query = new URLSearchParams({ limit: '100' })
      query.set('created[gte]', String(gte))
      query.set('created[lte]', String(lte))
      if (startingAfter) query.set('starting_after', startingAfter)
      const page = await stripeCall(input.fetchImpl, input.secretKey, STRIPE_API_VERSION, 'GET', `/v1/events?${query.toString()}`)
      if (!page.ok) {
        const message = typeof page.json?.error?.message === 'string' ? page.json.error.message : `Stripe events failed (${page.status})`
        throw new Error(message)
      }
      const data = Array.isArray(page.json?.data) ? page.json.data as StripeEvent[] : []
      for (const event of data) {
        if (belongsToRun(event, ids)) found.push(event)
      }
      if (!page.json?.has_more || data.length === 0) break
      startingAfter = String(data[data.length - 1]?.id ?? '')
      if (!startingAfter) break
    }
  }
  return found
}

function belongsToRun(event: StripeEvent, ids: Set<string>): boolean {
  const object = event.data?.object ?? {}
  if (typeof object.id === 'string' && ids.has(object.id)) {
    return true
  }
  const nested = object.parent?.subscription_details
  const nestedSubscription = nested?.subscription
  if (typeof nestedSubscription === 'string' && ids.has(nestedSubscription)) {
    return true
  }
  if (nestedSubscription && typeof nestedSubscription === 'object' && typeof nestedSubscription.id === 'string' && ids.has(nestedSubscription.id)) {
    return true
  }
  for (const key of ['customer', 'payment_intent', 'charge', 'invoice', 'subscription']) {
    const value = object[key]
    if (typeof value === 'string' && ids.has(value)) {
      return true
    }
    if (value && typeof value === 'object' && typeof value.id === 'string' && ids.has(value.id)) {
      return true
    }
  }
  return false
}

function stopChild(child: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    child.once('exit', () => resolve())
    child.kill()
  })
}
