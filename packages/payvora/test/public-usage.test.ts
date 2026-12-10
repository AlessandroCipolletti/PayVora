import assert from 'node:assert/strict'
import test from 'node:test'
import { validateConfigEnv } from '../dist/config.js'
import { libraryMajorVersion, libraryVersion } from '../dist/library-version.js'
import { createPayvoraHandler } from '../dist/http/index.js'
import { createPayvora } from '../dist/server/index.js'
import type { Payvora } from '../dist/server/index.js'

const stripe = { mode: 'fake' as const, secretKey: 'sk_test_fake', webhookSecret: 'whsec_test', channels: ['checkout' as const] }

async function host(publicUsageEndpoint?: { enabled?: boolean; version?: 'major' | 'exact' | 'none' }): Promise<Payvora> {
  const payvora = createPayvora({
    storage: { databaseUrl: 'sqlite::memory:' },
    features: 'credits-only',
    featureEnv: null,
    autoMigrate: true,
    stripe,
    publicUsageEndpoint,
  })
  await payvora.readyPromise()
  return payvora
}

test('powered-by stays off and out of OpenAPI by default', async () => {
  const payvora = await host()
  try {
    const handler = createPayvoraHandler({ payvora })
    const response = await handler(new Request('http://merchant.test/v1/powered-by'))
    assert.equal(response.status, 404)
    const openapi = payvora.discovery.openapi() as { paths: Record<string, unknown> }
    assert.equal(openapi.paths['/v1/powered-by'], undefined)
  } finally {
    await payvora.close()
  }
})

test('powered-by reports the library and the selected version detail', async () => {
  const cases = [
    { version: 'major' as const, body: { library: 'payvora', version: libraryMajorVersion() } },
    { version: 'exact' as const, body: { library: 'payvora', version: libraryVersion() } },
    { version: 'none' as const, body: { library: 'payvora' } },
  ]
  for (const item of cases) {
    const payvora = await host({ enabled: true, version: item.version })
    try {
      const handler = createPayvoraHandler({ payvora })
      const response = await handler(new Request('http://merchant.test/v1/powered-by'))
      assert.equal(response.status, 200)
      const body = await response.json() as Record<string, unknown>
      assert.deepEqual(body, item.body)
      const text = JSON.stringify(body)
      assert.equal(text.includes('account'), false)
      assert.equal(text.includes('feature'), false)
      const openapi = payvora.discovery.openapi() as { paths: Record<string, { get?: unknown }> }
      assert.ok(openapi.paths['/v1/powered-by']?.get)
    } finally {
      await payvora.close()
    }
  }
})

test('an unknown public usage version fails config validation', () => {
  const result = validateConfigEnv({
    PAYVORA_DATABASE_URL: 'sqlite::memory:',
    PAYVORA_STRIPE_MODE: 'fake',
    PAYVORA_PUBLIC_USAGE_VERSION: 'full',
  })
  assert.equal(result.ok, false)
  assert.match(result.issues.join('\n'), /PAYVORA_PUBLIC_USAGE_VERSION/)
  const flag = validateConfigEnv({
    PAYVORA_DATABASE_URL: 'sqlite::memory:',
    PAYVORA_STRIPE_MODE: 'fake',
    PAYVORA_PUBLIC_USAGE_ENDPOINT: 'yes',
  })
  assert.equal(flag.ok, false)
  assert.match(flag.issues.join('\n'), /PAYVORA_PUBLIC_USAGE_ENDPOINT/)
})
