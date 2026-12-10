import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { buyCommand } from '../dist/cli/commands.js'
import { main } from '../dist/cli/main.js'
import { PayvoraError } from '../dist/errors.js'
import { createPayvoraHandler } from '../dist/http/index.js'
import { createMcpServer } from '../dist/mcp/index.js'
import { createPayvora } from '../dist/server/index.js'
import { FakeStripe } from '../dist/stripe/index.js'
import { createBuyer } from '../dist/buyer/index.js'
import type { Payvora } from '../dist/server/index.js'
import { inputs, publicContracts, stripeContracts } from '../dist/types/index.js'
import { checkInput, checkOutput, type Infer } from '../dist/validation/schema.js'

function lock<_Value extends Expected, Expected>(): void {
  return undefined
}

lock<Parameters<Payvora['catalog']['upsertPlan']>[0], Infer<(typeof inputs)['planUpsert']>>()
lock<Parameters<Payvora['credits']['tryDebit']>[0], Infer<(typeof inputs)['debit']>>()
lock<Parameters<Payvora['accounts']['updateSettings']>[0], Infer<(typeof inputs)['settings']>>()

const stripe = { mode: 'fake' as const, secretKey: 'sk_test_fake', webhookSecret: 'whsec_test', channels: ['checkout' as const] }

const plan = {
  slug: 'pro',
  name: 'Pro',
  creditsPerPeriod: 10,
  fullMonthlyListAmountCents: 1000,
  discountedMonthlyAmountCents: 800,
  annualDisplayMonthlyAmountCents: 700,
}

function host() {
  return createPayvora({
    storage: { databaseUrl: 'sqlite::memory:' },
    features: ['catalog', 'credits', 'discounts', 'guest-orders', 'subscriptions'],
    featureEnv: null,
    autoMigrate: true,
    stripe,
  })
}

async function rejection(run: () => Promise<unknown>): Promise<PayvoraError> {
  try {
    await run()
  } catch (error) {
    assert.ok(error instanceof PayvoraError)
    return error
  }
  assert.fail('expected a validation error')
}

test('public descriptions cover every host method and every Stripe port method', async () => {
  const payvora = host()
  try {
    await payvora.readyPromise()
    for (const [group, contract] of Object.entries(publicContracts)) {
      if (group === 'payvora') {
        for (const name of Object.keys(contract as object)) {
          assert.equal(typeof payvora[name as keyof typeof payvora], 'function', name)
        }
        continue
      }
      const live = payvora[group as keyof typeof payvora]
      assert.equal(typeof live, 'object')
      walkLive(live as object, contract as Record<string, unknown>, group)
    }
    const source = readFileSync(new URL('../src/stripe/types.ts', import.meta.url), 'utf8')
    const start = source.indexOf('export interface StripePort')
    const end = source.indexOf('\n}', start)
    const names = [...source.slice(start, end).matchAll(/^ {2}(\w+)\(/gm)].map((match) => match[1] ?? '')
    assert.deepEqual(names.sort(), Object.keys(stripeContracts).sort())
    const port = new FakeStripe()
    for (const name of names) {
      assert.equal(typeof port[name as keyof FakeStripe], 'function', name)
    }
  } finally {
    await payvora.close()
  }
})

test('a host method names a wrong type, a missing field, and a wrong enum', async () => {
  const payvora = host()
  try {
    const wrongType = await rejection(() => payvora.catalog.upsertPlan({ ...plan, creditsPerPeriod: '10' as never }))
    assert.equal(wrongType.code, 'INVALID_INPUT')
    assert.equal(wrongType.httpStatus, 422)
    assert.equal(wrongType.message, 'creditsPerPeriod must be an integer, received a string ("10")')
    const missing = await rejection(() => payvora.catalog.upsertPlan({ ...plan, slug: undefined as never }))
    assert.equal(missing.details.field, 'slug')
    assert.equal(missing.details.receivedType, 'missing')
    const wrongEnum = await rejection(() => payvora.catalog.upsertPlan({ ...plan, overageMode: 'weekly' as never }))
    assert.match(wrongEnum.message, /overageMode must be one of/)
    assert.match(wrongEnum.message, /weekly/)
  } finally {
    await payvora.close()
  }
})

test('http names a wrong type, a missing field, a wrong enum, and a bad limit', async () => {
  const payvora = host()
  try {
    const handler = createPayvoraHandler({ payvora, authenticate: async () => ({ accountId: 'acct', isOwner: true }) })
    const wrongType = await handler(new Request('http://merchant.test/v1/credits/debit', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amount: '10', reason: 'test', idempotencyKey: 'debit-1' }),
    }))
    assert.equal(wrongType.status, 422)
    const wrongBody = await wrongType.json()
    assert.equal(wrongBody.code, 'INVALID_INPUT')
    assert.equal(wrongBody.message, 'amount must be an integer, received a string ("10")')
    assert.equal(wrongBody.received, '10')
    const missing = await handler(new Request('http://merchant.test/v1/credits/debit', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amount: 1, reason: 'test' }),
    }))
    const missingBody = await missing.json()
    assert.equal(missingBody.field, 'idempotencyKey')
    assert.equal(missingBody.receivedType, 'missing')
    const wrongEnum = await handler(new Request('http://merchant.test/v1/discounts/validate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: 'SAVE', context: 'weekly' }),
    }))
    const enumBody = await wrongEnum.json()
    assert.equal(enumBody.code, 'INVALID_INPUT')
    assert.match(enumBody.message, /context must be one of/)
    const limit = await handler(new Request('http://merchant.test/v1/accounts/acct/credits/ledger?limit=no'))
    const limitBody = await limit.json()
    assert.equal(limit.status, 422)
    assert.equal(limitBody.field, 'limit')
    const flag = await handler(new Request('http://merchant.test/v1/accounts/acct/settings', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ autoPurchaseExtraCredits: 'false' }),
    }))
    const flagBody = await flag.json()
    assert.equal(flag.status, 422)
    assert.match(flagBody.message, /autoPurchaseExtraCredits must be a boolean, received a string \("false"\)/)
    const broken = await handler(new Request('http://merchant.test/v1/credits/debit', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: 'not-json',
    }))
    const brokenBody = await broken.json()
    assert.equal(broken.status, 422)
    assert.match(brokenBody.message, /input must be an object, received a string/)
  } finally {
    await payvora.close()
  }
})

test('mcp and a guest service name a wrong type, a missing field, and a wrong enum', async () => {
  const payvora = host()
  try {
    await payvora.registerService({
      id: 'doc',
      version: '1',
      description: 'Document',
      inputSchema: {
        type: 'object',
        required: ['tier'],
        additionalProperties: false,
        properties: { tier: { type: 'string', enum: ['standard', 'rush'] }, note: { type: 'string' } },
      },
      pricing: { type: 'fixed', amountMinor: 500, currency: 'usd' },
      fulfillment: { mode: 'sync', handler: async () => ({ ok: true }) },
    })
    const wrongType = await rejection(() => payvora.quotes.create({ serviceId: 'doc', input: { tier: 'standard', note: 1 } }))
    assert.match(wrongType.message, /note must be a string, received a number/)
    const missing = await rejection(() => payvora.quotes.create({ serviceId: 'doc', input: {} }))
    assert.equal(missing.details.field, 'tier')
    assert.equal(missing.details.receivedType, 'missing')
    const wrongEnum = await rejection(() => payvora.quotes.create({ serviceId: 'doc', input: { tier: 'overnight' } }))
    assert.match(wrongEnum.message, /tier must be one of standard, rush/)
    const mcp = createMcpServer(payvora)
    const mcpType = await mcp.handle({ id: 1, method: 'tools/call', params: { name: 'debit_credits', arguments: { accountId: 'acct', amount: '10', idempotencyKey: 'mcp-1' } } })
    assert.match(JSON.stringify(mcpType), /amount must be an integer/)
    const mcpMissing = await mcp.handle({ id: 2, method: 'tools/call', params: { name: 'debit_credits', arguments: { accountId: 'acct', amount: 1 } } })
    assert.match(JSON.stringify(mcpMissing), /idempotencyKey is required/)
    const mcpEnum = await mcp.handle({ id: 3, method: 'tools/call', params: { name: 'create_quote', arguments: { serviceId: 'doc', input: { tier: 'overnight' } } } })
    assert.match(JSON.stringify(mcpEnum), /tier must be one of standard, rush/)
  } finally {
    await payvora.close()
  }
})

test('the buyer client rejects a bad purchase before the request is sent', async () => {
  const buyer = createBuyer({
    baseUrl: 'http://merchant.test',
    fetchImpl: async () => {
      throw new Error('sent')
    },
  })
  const wrongType = await rejection(() => buyer.payCreditPackage('acct', 'token', { packageId: 10, channel: 'checkout' } as never, 'key'))
  assert.match(wrongType.message, /packageId must be a string/)
  const missing = await rejection(() => buyer.payCreditPackage('acct', 'token', { channel: 'checkout' } as never, 'key'))
  assert.equal(missing.details.field, 'packageId')
  assert.equal(missing.details.receivedType, 'missing')
  const wrongEnum = await rejection(() => buyer.payCreditPackage('acct', 'token', { packageId: 'pack', channel: 'wire' } as never, 'key'))
  assert.match(wrongEnum.message, /channel must be one of/)
})

test('a cli json command checks the argument before it opens a database', async () => {
  const lines: string[] = []
  const original = console.log
  console.log = (line?: unknown) => {
    lines.push(String(line))
  }
  try {
    const wrongType = await main(['node', 'payvora', 'catalog', 'upsert-plan', '--input', '[]'])
    assert.equal(wrongType, 1)
    assert.match(lines.join('\n'), /input must be an object/)
    lines.length = 0
    const missing = await main(['node', 'payvora', 'catalog', 'upsert-plan', '--input', '{}'])
    assert.equal(missing, 1)
    assert.match(lines.join('\n'), /slug is required/)
    lines.length = 0
    const wrongEnum = await buyCommand({
      action: 'pack',
      baseUrl: 'http://127.0.0.1:9',
      accountId: 'acct',
      accountToken: 'token',
      packageId: 'pack',
      channel: 'wire',
      idempotencyKey: 'buy-1',
      fetchImpl: async () => {
        throw new Error('sent')
      },
    })
    assert.fail(`expected the channel to fail before the request, received ${JSON.stringify(wrongEnum)}`)
  } catch (error) {
    assert.ok(error instanceof PayvoraError)
    assert.match(error.message, /channel must be one of/)
  } finally {
    console.log = original
  }
})

test('a stripe port method names a wrong type, a missing field, and a wrong enum', async () => {
  const port = new FakeStripe()
  const price = { productId: 'prod', unitAmount: 100, currency: 'usd', interval: 'month' as const, lookupKey: 'pro' }
  const wrongType = await rejection(() => port.ensureRecurringPrice({ ...price, unitAmount: '10' as never }))
  assert.equal(wrongType.message, 'unitAmount must be an integer, received a string ("10")')
  const missing = await rejection(() => port.ensureRecurringPrice({ ...price, productId: undefined as never }))
  assert.equal(missing.details.field, 'productId')
  assert.equal(missing.details.receivedType, 'missing')
  const wrongEnum = await rejection(() => port.ensureRecurringPrice({ ...price, interval: 'fortnight' as never }))
  assert.match(wrongEnum.message, /interval must be one of/)
})

test('a bad result is an internal error and a secret value is omitted', async () => {
  const output = await rejection(async () => {
    checkOutput(stripeContracts.retrieveCheckoutSession.output, { id: 1 })
  })
  assert.equal(output.code, 'INVALID_OUTPUT')
  assert.equal(output.httpStatus, 500)
  assert.match(output.message, /id must be a string, received a number/)
  const secret = await rejection(async () => {
    checkInput(inputs.orderToken, { orderId: 'ord', accessToken: { leak: 'sekret-token' } })
  })
  assert.equal(secret.details.received, undefined)
  assert.equal(JSON.stringify(secret).includes('sekret-token'), false)
})

function walkLive(live: object, contract: Record<string, unknown>, path: string): void {
  for (const key of Object.keys(live)) {
    const value = (live as Record<string, unknown>)[key]
    const spec = contract[key] as { args?: unknown; output?: unknown } | undefined
    const here = `${path}.${key}`
    if (typeof value === 'function') {
      assert.ok(spec && Array.isArray(spec.args) && spec.output, `${here} has no input and output check`)
      continue
    }
    if (value && typeof value === 'object') {
      assert.ok(spec && !Array.isArray(spec.args), `${here} has no input and output check`)
      walkLive(value, spec as unknown as Record<string, unknown>, here)
    }
  }
}
