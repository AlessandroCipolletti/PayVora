import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'
import { configFromEnv } from '../config.js'
import { Payvora } from '../server/payvora.js'
import { createMcpServer } from './server.js'

export async function serveMcp(env: NodeJS.ProcessEnv = process.env, register?: string): Promise<void> {
  const payvora = new Payvora(configFromEnv(env))
  await payvora.readyPromise()
  if (register) {
    const loaded = await import(pathToFileURL(resolve(register)).href) as { default?: unknown; registerServices?: unknown }
    const registerFn = typeof loaded.registerServices === 'function' ? loaded.registerServices : loaded.default
    if (typeof registerFn !== 'function') {
      throw new Error('The register module must export a function that receives the Payvora instance.')
    }
    await registerFn(payvora)
  }
  const server = createMcpServer(payvora)
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })
  try {
    for await (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed) continue
      try {
        const message = JSON.parse(trimmed) as { id?: unknown; method?: string; params?: unknown }
        const response = await server.handle(message)
        process.stdout.write(`${JSON.stringify(response)}\n`)
      } catch {
        process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', error: { code: -32700, message: 'Parse error' } })}\n`)
      }
    }
  } finally {
    lines.close()
    await payvora.close()
  }
}
