import type { LockAdapter } from '../../config.js'

export function createMemoryLock(): LockAdapter & { heldKeys(): number } {
  const tails = new Map<string, Promise<unknown>>()
  return {
    heldKeys(): number {
      return tails.size
    },
    async withLock<T>(key: string, _ttlMs: number, fn: () => Promise<T>): Promise<T> {
      const previous = tails.get(key) ?? Promise.resolve()
      let release: () => void = () => undefined
      const gate = new Promise<void>((resolve) => {
        release = resolve
      })
      const tail = previous.then(() => gate, () => gate)
      tails.set(key, tail)
      await previous.catch(() => undefined)
      try {
        return await fn()
      } finally {
        release()
        queueMicrotask(() => {
          if (tails.get(key) === tail) tails.delete(key)
        })
      }
    },
  }
}
