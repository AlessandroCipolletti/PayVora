import { createServer, type IncomingMessage } from 'node:http'
import { STRIPE_API_VERSION } from '../dist/stripe/version.js'
import { createPayvoraHandler, type PayvoraHandlerOptions } from '../dist/http/index.js'

export interface LocalServer {
  baseUrl: string
  setHandler(options: PayvoraHandlerOptions): void
  takeVersionError(): string | null
  close(): Promise<void>
}

export async function startServer(): Promise<LocalServer> {
  let handler: (request: Request) => Promise<Response> = async () => new Response('Not ready', { status: 503 })
  let versionError: string | null = null
  const server = createServer(async (req, res) => {
    try {
      const raw = await readRaw(req)
      const host = req.headers.host ?? '127.0.0.1'
      const url = `http://${host}${req.url ?? '/'}`
      const path = new URL(url).pathname
      if ((req.method ?? 'GET').toUpperCase() === 'POST' && path === '/internal/webhooks/stripe') {
        const mismatch = apiVersionMismatch(raw.toString('utf8'))
        if (mismatch) {
          versionError = mismatch
          res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
          res.end(mismatch)
          return
        }
      }
      const request = new Request(url, {
        method: req.method,
        headers: headersFrom(req),
        body: req.method === 'GET' || req.method === 'HEAD' ? undefined : raw.toString('utf8'),
      })
      const response = await handler(request)
      const text = await response.text()
      res.writeHead(response.status, Object.fromEntries(response.headers.entries()))
      res.end(text)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Request failed'
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
      res.end(message)
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('The local webhook server did not bind a port')
  }
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    setHandler(options) {
      handler = createPayvoraHandler(options)
    },
    takeVersionError() {
      const current = versionError
      versionError = null
      return current
    },
    close() {
      return new Promise((resolve, reject) => server.close((error) => {
        if (error) {
          reject(error)
          return
        }
        resolve()
      }))
    },
  }
}

function apiVersionMismatch(payload: string): string | null {
  try {
    const event = JSON.parse(payload) as { api_version?: string }
    if (!event || typeof event !== 'object' || event.api_version === STRIPE_API_VERSION) {
      return null
    }
    const received = event.api_version ?? 'missing'
    return `Stripe api_version ${received} does not match ${STRIPE_API_VERSION}. Set the sandbox default API version to ${STRIPE_API_VERSION}.`
  } catch {
    return null
  }
}

function headersFrom(req: IncomingMessage): Headers {
  const headers = new Headers()
  for (const [key, value] of Object.entries(req.headers)) {
    if (typeof value === 'string') {
      headers.set(key, value)
    } else if (Array.isArray(value)) {
      for (const item of value) {
        headers.append(key, item)
      }
    }
  }
  return headers
}

function readRaw(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}
