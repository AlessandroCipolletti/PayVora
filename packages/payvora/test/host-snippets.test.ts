import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { repoRoot } from './repo-root.js'

const root = repoRoot(fileURLToPath(new URL('.', import.meta.url)))

const snippets = [
  'examples/node-minimal/host.snippet.ts',
  'examples/nestjs/host.snippet.ts',
  'examples/next-app-router/host.snippet.ts',
  'examples/paid-api/host.snippet.ts',
  'examples/owner-billing/host.snippet.ts',
  'examples/buyer-http/host.snippet.ts',
  'examples/mcp-checkout/host.snippet.ts',
]

test('host snippets use public package imports', () => {
  for (const relative of snippets) {
    const file = join(root, relative)
    assert.equal(existsSync(file), true, relative)
    const text = readFileSync(file, 'utf8')
    assert.equal(text.includes('packages/payvora/dist'), false, relative)
    assert.equal(/from\s+['"][^'"]*packages\//.test(text), false, relative)
    assert.match(text, /from 'payvora\//, relative)
    assert.match(text, /in-repo runner/, relative)
  }
  const node = readFileSync(join(root, 'examples/node-minimal/host.snippet.ts'), 'utf8')
  assert.match(node, /expressMiddleware/)
  assert.match(node, /app\.use\(middleware\)/)
  assert.equal(readFileSync(join(root, 'examples/nestjs/host.snippet.ts'), 'utf8').includes('expressMiddleware'), false)
  assert.equal(readFileSync(join(root, 'examples/next-app-router/host.snippet.ts'), 'utf8').includes('expressMiddleware'), false)
  for (const method of ['GET', 'POST', 'PATCH', 'PUT', 'DELETE']) {
    assert.match(readFileSync(join(root, 'examples/next-app-router/host.snippet.ts'), 'utf8'), new RegExp(`export async function ${method}`))
  }
})
