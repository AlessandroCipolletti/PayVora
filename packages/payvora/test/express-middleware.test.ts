import assert from 'node:assert/strict'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { once } from 'node:events'
import { Readable } from 'node:stream'
import test from 'node:test'
import { createPayvoraHandler, expressMiddleware } from '../dist/http/index.js'
import { createTestPayvora } from '../dist/testing/index.js'

async function withServer(middleware: ReturnType<typeof expressMiddleware>): Promise<{ base: string; close: () => Promise<void> }> {
  const server = createServer(middleware)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('middleware test server did not bind a port')
  return {
    base: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  }
}

test('expressMiddleware forwards the raw POST body and stripe-signature', async () => {
  let body = ''
  let signature: string | null = null
  const server = await withServer(expressMiddleware(async (request) => {
    body = await request.text()
    signature = request.headers.get('stripe-signature')
    return new Response('ok', { status: 201, headers: { 'x-test': 'yes' } })
  }))
  try {
    const response = await fetch(`${server.base}/internal/webhooks/stripe`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': 't=1,v1=abc' },
      body: '{"id":"evt_raw"}',
    })
    assert.equal(response.status, 201)
    assert.equal(response.headers.get('x-test'), 'yes')
    assert.equal(await response.text(), 'ok')
    assert.equal(body, '{"id":"evt_raw"}')
    assert.equal(signature, 't=1,v1=abc')
  } finally {
    await server.close()
  }
})

test('expressMiddleware copies repeated headers', async () => {
  let multi = ''
  const middleware = expressMiddleware(async (request) => {
    multi = request.headers.get('x-multi') ?? ''
    return new Response('ok')
  })
  const req = Readable.from([Buffer.from('{}')]) as IncomingMessage
  req.method = 'POST'
  req.url = '/internal/webhooks/stripe'
  req.headers = { host: '127.0.0.1', 'x-multi': ['one', 'two'] }
  let finish: () => void = () => {}
  const done = new Promise<void>((resolve) => {
    finish = resolve
  })
  const state = { headersSent: false, statusCode: 200 }
  const res = {
    get headersSent() {
      return state.headersSent
    },
    get statusCode() {
      return state.statusCode
    },
    set statusCode(value: number) {
      state.statusCode = value
    },
    setHeader() {},
    end() {
      state.headersSent = true
      finish()
    },
  } as unknown as ServerResponse
  middleware(req, res)
  await done
  assert.equal(multi, 'one, two')
})

test('expressMiddleware omits the body on GET', async () => {
  let requestBody: ReadableStream<Uint8Array> | null = null
  let text = 'unset'
  const server = await withServer(expressMiddleware(async (request) => {
    requestBody = request.body
    text = await request.text()
    return new Response('ok')
  }))
  try {
    const response = await fetch(server.base)
    assert.equal(response.status, 200)
    assert.equal(requestBody, null)
    assert.equal(text, '')
  } finally {
    await server.close()
  }
})

test('expressMiddleware calls next when the handler throws', async () => {
  const middleware = expressMiddleware(async () => {
    throw new Error('boom')
  })
  const server = createServer((req, res) => {
    middleware(req, res, (error) => {
      res.statusCode = 418
      res.end(error instanceof Error ? error.message : 'fail')
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('middleware test server did not bind a port')
  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/health`)
    assert.equal(response.status, 418)
    assert.equal(await response.text(), 'boom')
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
  }
})

test('expressMiddleware returns 500 when the handler throws and next is absent', async () => {
  const server = await withServer(expressMiddleware(async () => {
    throw new Error('boom')
  }))
  try {
    const response = await fetch(server.base)
    assert.equal(response.status, 500)
  } finally {
    await server.close()
  }
})

function finishedResponse(): { res: ServerResponse; done: Promise<void> } {
  let finish: () => void = () => {}
  const done = new Promise<void>((resolve) => {
    finish = resolve
  })
  const res = {
    statusCode: 200,
    headersSent: false,
    setHeader() {},
    end() {
      finish()
    },
  } as unknown as ServerResponse
  return { res, done }
}

test('expressMiddleware accepts a chunked body and rejects a body that was already read', async () => {
  let body = ''
  const middleware = expressMiddleware(async (request) => {
    body = await request.text()
    return new Response('ok')
  })
  const chunked = Readable.from([Buffer.from('{"id":"evt_chunk"}')]) as IncomingMessage
  chunked.method = 'POST'
  chunked.url = '/internal/webhooks/stripe'
  chunked.headers = { host: '127.0.0.1', 'transfer-encoding': 'chunked', 'content-type': 'application/json' }
  const chunkedResponse = finishedResponse()
  middleware(chunked, chunkedResponse.res)
  await chunkedResponse.done
  assert.equal(body, '{"id":"evt_chunk"}')

  const consumed = Readable.from([Buffer.from('{"already":true}')]) as IncomingMessage
  consumed.method = 'POST'
  consumed.url = '/internal/webhooks/stripe'
  consumed.headers = { host: '127.0.0.1' }
  consumed.resume()
  await once(consumed, 'end')
  assert.equal(consumed.readableDidRead, true)
  let message = ''
  await new Promise<void>((resolve) => {
    middleware(consumed, {} as ServerResponse, (error) => {
      message = error instanceof Error ? error.message : ''
      resolve()
    })
  })
  assert.match(message, /already read/)
  assert.match(message, /express.json/)
})

test('expressMiddleware keeps a bad Stripe signature on the webhook route', async () => {
  const { payvora } = await createTestPayvora()
  const server = await withServer(expressMiddleware(createPayvoraHandler({ payvora })))
  try {
    const response = await fetch(`${server.base}/internal/webhooks/stripe`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': 't=1,v1=bad' },
      body: '{}',
    })
    assert.equal(response.status, 400)
    const payload = await response.json() as { code?: string }
    assert.equal(payload.code, 'WEBHOOK_SIGNATURE_INVALID')
  } finally {
    await server.close()
    await payvora.close()
  }
})
