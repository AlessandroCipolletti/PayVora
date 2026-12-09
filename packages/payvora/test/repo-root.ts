import { existsSync } from 'node:fs'
import path from 'node:path'

export function repoRoot(from: string): string {
  let dir = from
  while (!existsSync(path.join(dir, 'pnpm-workspace.yaml'))) {
    const parent = path.dirname(dir)
    if (parent === dir) {
      throw new Error('Payvora repo root not found')
    }
    dir = parent
  }
  return dir
}
