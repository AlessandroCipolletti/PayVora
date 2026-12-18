import type { FailureRecord } from './types.js'

const MAX_ATTEMPTS = 4
const BACKOFF_CAP_MS = 2_000
const RETRY_AFTER_CAP_MS = 30_000
const CUSTOMER_LIMIT = 3
const SUBSCRIPTION_LIMIT = 3

export interface CreatedObject {
  id: string
  object: string
  onClock: boolean
}

export interface StripeSession {
  failures: FailureRecord[]
  created: CreatedObject[]
  versions: string[]
  checkoutBodies: string[]
  customerCount: number
  subscriptionsByCustomer: Map<string, number>
}

export function redact(text: string, secretKey: string): string {
  const hidden = text.split(secretKey).join('[redacted]')
  return hidden.replace(/\b(?:sk|rk)_(?:test|live)_[A-Za-z0-9]+/g, '[redacted]')
}

export function createStripeSession(): StripeSession {
  return { failures: [], created: [], versions: [], checkoutBodies: [], customerCount: 0, subscriptionsByCustomer: new Map() }
}

export function wrapStripeFetch(fetchImpl: typeof fetch, secretKey: string, session: StripeSession): typeof fetch {
  return async (input, init) => {
    const method = init?.method ?? 'GET'
    const url = String(input)
    const path = stripePath(url)
    session.versions.push(headerValue(init?.headers, 'Stripe-Version'))
    const body = typeof init?.body === 'string' ? init.body : ''
    if (method === 'POST' && path === '/v1/checkout/sessions') {
      session.checkoutBodies.push(body)
    }
    refuseLimit(method, path, body, session)
    const response = await fetchImpl(input, init)
    const requestId = response.headers.get('request-id') ?? ''
    const cloned = response.clone()
    const text = await cloned.text()
    let parsed: unknown
    try {
      parsed = text ? JSON.parse(text) : undefined
    } catch {
      parsed = undefined
    }
    assertTestMode(parsed, secretKey, requestId)
    if (!response.ok && requestId) {
      session.failures.push({ requestId, status: response.status, method, path })
    }
    if (response.ok && method === 'POST' && parsed && typeof parsed === 'object') {
      const record = parsed as { id?: unknown; object?: unknown }
      if (typeof record.id === 'string' && typeof record.object === 'string') {
        session.created.push({ id: record.id, object: record.object, onClock: body.includes('test_clock=') })
        if (path === '/v1/customers') {
          session.customerCount += 1
        }
        if (path === '/v1/subscriptions') {
          const customer = customerFromBody(body)
          if (customer) {
            session.subscriptionsByCustomer.set(customer, (session.subscriptionsByCustomer.get(customer) ?? 0) + 1)
          }
        }
      }
    }
    return response
  }
}

function refuseLimit(method: string, path: string, body: string, session: StripeSession): void {
  if (method !== 'POST') {
    return
  }
  if (path === '/v1/customers' && session.customerCount >= CUSTOMER_LIMIT) {
    console.error('A Stripe test clock accepts at most 3 customers')
    throw new Error('A Stripe test clock accepts at most 3 customers')
  }
  if (path === '/v1/subscriptions') {
    const customer = customerFromBody(body)
    const count = customer ? session.subscriptionsByCustomer.get(customer) ?? 0 : 0
    if (count >= SUBSCRIPTION_LIMIT) {
      console.error('A Stripe test clock accepts at most 3 subscriptions for one customer')
      throw new Error('A Stripe test clock accepts at most 3 subscriptions for one customer')
    }
  }
}

function customerFromBody(body: string): string | null {
  const params = new URLSearchParams(body)
  return params.get('customer')
}

function headerValue(headers: HeadersInit | undefined, name: string): string {
  if (!headers) {
    return ''
  }
  if (headers instanceof Headers) {
    return headers.get(name) ?? ''
  }
  if (Array.isArray(headers)) {
    const found = headers.find(([key]) => key.toLowerCase() === name.toLowerCase())
    return found ? String(found[1]) : ''
  }
  const record = headers as Record<string, string>
  return record[name] ?? record[name.toLowerCase()] ?? ''
}

function stripePath(url: string): string {
  const parsed = new URL(url)
  return parsed.pathname
}

function assertTestMode(value: unknown, secretKey: string, requestId: string, seen = new Set<unknown>()): void {
  if (!value || typeof value !== 'object') {
    return
  }
  if (seen.has(value)) {
    return
  }
  seen.add(value)
  if (Array.isArray(value)) {
    for (const item of value) {
      assertTestMode(item, secretKey, requestId, seen)
    }
    return
  }
  const record = value as Record<string, unknown>
  if ('livemode' in record && record.livemode !== false) {
    const suffix = requestId ? ` Request-Id ${requestId}.` : ''
    console.error(redact(`Stopping because a Stripe response had livemode set to a value other than false.${suffix}`, secretKey))
    process.exit(1)
  }
  for (const nested of Object.values(record)) {
    assertTestMode(nested, secretKey, requestId, seen)
  }
}

const STRIPE_REQUESTS_PER_SECOND = 20
const STRIPE_IN_FLIGHT = 12

export function paceStripeFetch(fetchImpl: typeof fetch, perSecond = STRIPE_REQUESTS_PER_SECOND, inFlight = STRIPE_IN_FLIGHT): typeof fetch {
  let active = 0
  let tokens = perSecond
  let last = Date.now()
  let timer: ReturnType<typeof setTimeout> | undefined
  const waiters: Array<() => void> = []
  const pump = () => {
    const now = Date.now()
    tokens = Math.min(perSecond, tokens + ((now - last) / 1000) * perSecond)
    last = now
    while (waiters.length > 0 && active < inFlight && tokens >= 1) {
      tokens -= 1
      active += 1
      const start = waiters.shift()
      start?.()
    }
    if (timer) {
      clearTimeout(timer)
      timer = undefined
    }
    if (waiters.length > 0 && active < inFlight) {
      const waitMs = Math.max(5, Math.ceil(((1 - tokens) * 1000) / perSecond))
      timer = setTimeout(pump, waitMs)
    }
  }
  return (input, init) => new Promise((resolve, reject) => {
    waiters.push(() => {
      try {
        Promise.resolve(fetchImpl(input, init)).then(resolve, reject).finally(() => {
          active -= 1
          pump()
        })
      } catch (error) {
        active -= 1
        reject(error)
        pump()
      }
    })
    pump()
  })
}

export function sleep(ms: number): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve()
  }
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function retryDelayMs(header: string | null, attempt: number): number {
  if (header) {
    const seconds = Number(header)
    if (header.trim() !== '' && Number.isFinite(seconds)) {
      return Math.min(Math.max(0, seconds * 1000), RETRY_AFTER_CAP_MS)
    }
    const when = Date.parse(header)
    if (Number.isFinite(when)) {
      return Math.min(Math.max(0, when - Date.now()), RETRY_AFTER_CAP_MS)
    }
  }
  const exp = Math.min(BACKOFF_CAP_MS, 100 * 2 ** (attempt - 1))
  return Math.random() * exp
}

export async function stripeCall(fetchImpl: typeof fetch, secretKey: string, apiVersion: string, method: string, path: string, body?: Record<string, unknown>, idempotencyKey?: string): Promise<{ ok: boolean; status: number; json: any }> {
  const headers: Record<string, string> = { Authorization: `Bearer ${secretKey}`, 'Stripe-Version': apiVersion }
  let payload: string | undefined
  if (body) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded'
    payload = formBody(body)
  }
  if (idempotencyKey) {
    headers['Idempotency-Key'] = idempotencyKey
  }
  const retryable = method === 'GET' || Boolean(idempotencyKey)
  let lastStatus = 0
  let lastJson: any = {}
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    let response: Response
    try {
      response = await fetchImpl(`https://api.stripe.com${path}`, { method, headers, body: payload })
    } catch (error) {
      if (!retryable || attempt === MAX_ATTEMPTS) {
        throw error
      }
      await sleep(retryDelayMs(null, attempt))
      continue
    }
    const json = await response.json().catch(() => ({}))
    if (response.ok) {
      return { ok: true, status: response.status, json }
    }
    lastStatus = response.status
    lastJson = json
    const retryStatus = response.status === 429 || response.status >= 500
    if (!retryable || !retryStatus || attempt === MAX_ATTEMPTS) {
      return { ok: false, status: response.status, json }
    }
    await sleep(retryDelayMs(response.headers.get('retry-after'), attempt))
  }
  return { ok: false, status: lastStatus, json: lastJson }
}

function formBody(body: Record<string, unknown>): string {
  const params = new URLSearchParams()
  appendForm(params, '', body)
  return params.toString().replace(/^&/, '')
}

function appendForm(params: URLSearchParams, prefix: string, value: unknown): void {
  if (value === undefined || value === null) {
    return
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => appendForm(params, `${prefix}[${index}]`, item))
    return
  }
  if (typeof value === 'object') {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      appendForm(params, prefix ? `${prefix}[${key}]` : key, nested)
    }
    return
  }
  params.append(prefix, String(value))
}

export async function listStripe(fetchImpl: typeof fetch, secretKey: string, apiVersion: string, path: string): Promise<any[]> {
  const rows: any[] = []
  let startingAfter = ''
  for (;;) {
    const query = new URLSearchParams({ limit: '100' })
    if (startingAfter) {
      query.set('starting_after', startingAfter)
    }
    const page = await stripeCall(fetchImpl, secretKey, apiVersion, 'GET', `${path}?${query.toString()}`)
    if (!page.ok) {
      const message = typeof page.json?.error?.message === 'string' ? page.json.error.message : `Stripe list failed (${page.status})`
      throw new Error(message)
    }
    const data = Array.isArray(page.json?.data) ? page.json.data : []
    rows.push(...data)
    if (!page.json?.has_more || data.length === 0) {
      return rows
    }
    startingAfter = String(data[data.length - 1]?.id ?? '')
    if (!startingAfter) {
      return rows
    }
  }
}
