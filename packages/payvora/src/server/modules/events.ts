import { AsyncLocalStorage } from 'node:async_hooks'
import { PayvoraError } from '../../errors.js'
import { createId, nowIso } from '../../ids.js'
import type { PayvoraDomainEvent, PayvoraDomainEventInput, PayvoraEventHandler } from '../../types/index.js'
import type { ModuleHost } from './host.js'

const buffers = new AsyncLocalStorage<PayvoraDomainEvent[]>()

export function createDomainBus(host: ModuleHost) {
  const listeners = new Map<string, Set<PayvoraEventHandler>>()

  function handlersFor(type: string): PayvoraEventHandler[] {
    return [...(listeners.get(type) ?? []), ...(listeners.get('*') ?? [])]
  }

  async function invoke(event: PayvoraDomainEvent): Promise<void> {
    for (const handler of handlersFor(event.type)) {
      await handler(event)
    }
  }

  async function deliver(event: PayvoraDomainEvent, leaseOwner?: string): Promise<'published' | 'retry' | 'dead' | 'skipped'> {
    const store = await host.use()
    let owner = leaseOwner
    if (!owner) {
      const claimed = await store.claimOutboxById(event.id, 30_000, host.config.now())
      if (!claimed) return 'skipped'
      owner = claimed.leaseOwner
    }
    try {
      await invoke(event)
      const published = await store.markOutboxPublished(event.id, owner)
      return published ? 'published' : 'skipped'
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Outbox handler failed'
      return store.failOutbox(event.id, message, host.config.now(), owner)
    }
  }

  return {
    on(type: PayvoraDomainEvent['type'] | '*', handler: PayvoraEventHandler) {
      const set = listeners.get(type) ?? new Set<PayvoraEventHandler>()
      set.add(handler)
      listeners.set(type, set)
    },
    off(type: PayvoraDomainEvent['type'] | '*', handler: PayvoraEventHandler) {
      listeners.get(type)?.delete(handler)
    },
    async record(input: PayvoraDomainEventInput): Promise<PayvoraDomainEvent> {
      const event = materialize(input, host.config.now())
      await (await host.use()).insertDomainEvent(event)
      const bucket = buffers.getStore()
      if (bucket) {
        bucket.push(event)
      } else {
        await deliver(event)
      }
      return event
    },
    async withEvents<T>(fn: () => Promise<T>): Promise<T> {
      if (buffers.getStore()) return fn()
      const bucket: PayvoraDomainEvent[] = []
      const result = await buffers.run(bucket, fn)
      for (const event of bucket) {
        await deliver(event)
      }
      return result
    },
    async processBatch(input: { limit?: number; leaseMs?: number } = {}) {
      const store = await host.use()
      const now = host.config.now()
      const claimed = await store.claimOutbox(input.limit ?? 20, input.leaseMs ?? 30_000, now)
      let published = 0
      let retried = 0
      let dead = 0
      for (const row of claimed) {
        if (!isDomainEvent(row.event)) {
          await store.failOutbox(row.id, 'Invalid outbox payload', now, row.leaseOwner)
          dead += 1
          continue
        }
        const outcome = await deliver(row.event, row.leaseOwner)
        if (outcome === 'published') published += 1
        if (outcome === 'retry') retried += 1
        if (outcome === 'dead') dead += 1
      }
      return { claimed: claimed.length, published, retried, dead }
    },
    async listDeadLetters(input: { cursor?: string; limit?: number } = {}) {
      return (await host.use()).listDeadLetters(input)
    },
    async replay(outboxId: string) {
      const store = await host.use()
      const reset = await store.resetOutbox(outboxId)
      if (!reset) throw new PayvoraError('INVALID_INPUT', { outboxId }, 'Outbox event was not found')
      const claimed = await store.claimOutboxById(outboxId, 30_000, host.config.now())
      if (!claimed || !isDomainEvent(claimed.event)) throw new PayvoraError('INVALID_INPUT', { outboxId }, 'Outbox event is not pending')
      const outcome = await deliver(claimed.event, claimed.leaseOwner)
      return { id: outboxId, outcome }
    },
  }
}

function isDomainEvent(value: unknown): value is PayvoraDomainEvent {
  if (!value || typeof value !== 'object') return false
  const row = value as Record<string, unknown>
  return typeof row.id === 'string' && typeof row.type === 'string' && typeof row.occurredAt === 'string' && typeof row.correlationId === 'string' && 'data' in row && (row.accountId === null || typeof row.accountId === 'string')
}

function materialize(input: PayvoraDomainEventInput, now: Date): PayvoraDomainEvent {
  return {
    ...input,
    id: input.id ?? createId('evt'),
    occurredAt: input.occurredAt ?? nowIso(now),
  } as PayvoraDomainEvent
}
