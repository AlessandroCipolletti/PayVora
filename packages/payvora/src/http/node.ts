import type { IncomingMessage, ServerResponse } from 'node:http'

type WebHandler = (request: Request) => Promise<Response>

const droppedHeaders = new Set(['content-length', 'transfer-encoding', 'connection', 'keep-alive'])

function headersFrom(req: IncomingMessage): Headers {
  const headers = new Headers()
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined || droppedHeaders.has(key.toLowerCase())) continue
    if (Array.isArray(value)) {
      for (const item of value) headers.append(key, item)
    } else {
      headers.set(key, value)
    }
  }
  return headers
}

function readRaw(req: IncomingMessage): Promise<Buffer> {
  if (req.readableDidRead) {
    return Promise.reject(new Error('The request body was already read. Mount expressMiddleware before express.json() on the Payvora paths, including POST /internal/webhooks/stripe.'))
  }
  if (req.readableEnded) return Promise.resolve(Buffer.alloc(0))
  const chunks: Buffer[] = []
  return new Promise((resolve, reject) => {
    req.on('data', (chunk: Buffer | string) => {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

async function toRequest(req: IncomingMessage): Promise<Request> {
  const host = req.headers.host ?? '127.0.0.1'
  const url = new URL(req.url ?? '/', `http://${host}`)
  const method = req.method ?? 'GET'
  const body = await readRaw(req)
  return new Request(url, {
    method,
    headers: headersFrom(req),
    body: method === 'GET' || method === 'HEAD' ? undefined : new Uint8Array(body),
  })
}

async function writeResponse(res: ServerResponse, response: Response): Promise<void> {
  res.statusCode = response.status
  response.headers.forEach((value, key) => {
    res.setHeader(key, value)
  })
  res.end(Buffer.from(await response.arrayBuffer()))
}

/**
 * Express-style middleware for `createPayvoraHandler`.
 * Mount it before `express.json()` on the Payvora paths. It reads the raw
 * request stream, including `POST /internal/webhooks/stripe`.
 * `next` is optional so `node:http` can pass the same function to `createServer`.
 */
export function expressMiddleware(handler: WebHandler) {
  return (req: IncomingMessage, res: ServerResponse, next?: (error?: unknown) => void) => {
    void toRequest(req)
      .then((request) => handler(request))
      .then((response) => writeResponse(res, response))
      .catch((error: unknown) => {
        if (next) {
          next(error)
          return
        }
        if (!res.headersSent) {
          res.statusCode = 500
          res.setHeader('content-type', 'text/plain; charset=utf-8')
          res.end(error instanceof Error ? error.message : 'Request failed')
        }
      })
  }
}
