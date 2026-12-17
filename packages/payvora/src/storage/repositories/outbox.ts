import type { JobSql, OutboxSql } from '../sql-rows.js'
import { createId } from '../../ids.js'
import { readAggregate, mapOutboxSummary, page, clampLimit, decodeCursor } from '../mappers.js'
import type { StoreContext } from '../context.js'
import type { ClaimedOutboxRow, JobRow, ListQuery, OutboxRow, Page } from '../rows.js'

export async function insertOutbox(ctx: StoreContext, aggregateId: string, kind: string, payload: unknown): Promise<string> {
    const id = createId('out')
    await ctx.db.run('INSERT INTO payvora_outbox (id, aggregate_id, kind, payload_json, created_at) VALUES (?, ?, ?, ?, ?)', [id, aggregateId, kind, JSON.stringify(payload), ctx.iso()])
    return id
  
}

export async function insertDomainEvent(ctx: StoreContext, event: { id: string; type: string; occurredAt: string; accountId: string | null; correlationId: string; data: unknown }): Promise<void> {
    const aggregateId = event.accountId ?? readAggregate(event.data) ?? event.correlationId
    await ctx.db.run(
      `INSERT INTO payvora_outbox (id, aggregate_id, kind, payload_json, created_at, account_id, status, attempts, max_attempts, correlation_id)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', 0, 8, ?)`,
      [event.id, aggregateId, event.type, JSON.stringify(event), event.occurredAt, event.accountId, event.correlationId],
    )
  
}

export async function listPendingOutbox(ctx: StoreContext): Promise<OutboxRow[]> {
    const rows = await ctx.db.all<OutboxSql>(`SELECT * FROM payvora_outbox WHERE status IN ('pending', 'processing') ORDER BY created_at`)
    return rows.map(mapOutboxSummary)
  
}

export async function outboxCounts(ctx: StoreContext): Promise<{ pending: number; dead: number }> {
    const row = await ctx.db.get<{ pending: number | null; dead: number | null }>(
      `SELECT SUM(CASE WHEN status IN ('pending', 'processing') THEN 1 ELSE 0 END) AS pending, SUM(CASE WHEN status='dead_letter' THEN 1 ELSE 0 END) AS dead FROM payvora_outbox`,
    )
    return { pending: Number(row?.pending ?? 0), dead: Number(row?.dead ?? 0) }
  
}

export async function claimOutbox(ctx: StoreContext, limit: number, leaseMs: number, now: Date): Promise<ClaimedOutboxRow[]> {
    const iso = now.toISOString()
    await ctx.db.run(
      `UPDATE payvora_outbox SET status='pending', lease_until=NULL, lease_owner=NULL WHERE status='processing' AND lease_until IS NOT NULL AND lease_until <= ?`,
      [iso],
    )
    const claimed: ClaimedOutboxRow[] = []
    for (let index = 0; index < limit; index += 1) {
      const row = await ctx.db.get<OutboxSql>(
        `SELECT * FROM payvora_outbox WHERE status='pending' AND (next_attempt_at IS NULL OR next_attempt_at <= ?) ORDER BY created_at LIMIT 1`,
        [iso],
      )
      if (!row) break
      const owner = createId('lease')
      const leaseUntil = new Date(now.getTime() + leaseMs).toISOString()
      const updated = await ctx.db.run(
        `UPDATE payvora_outbox SET status='processing', lease_until=?, lease_owner=? WHERE id=? AND status='pending'`,
        [leaseUntil, owner, row.id],
      )
      if (updated.changes !== 1) continue
      claimed.push({ ...mapOutboxSummary(row), leaseOwner: owner, event: JSON.parse(row.payload_json) })
    }
    return claimed
  
}

export async function claimOutboxById(ctx: StoreContext, id: string, leaseMs: number, now: Date): Promise<ClaimedOutboxRow | null> {
    const owner = createId('lease')
    const leaseUntil = new Date(now.getTime() + leaseMs).toISOString()
    const updated = await ctx.db.run(
      `UPDATE payvora_outbox SET status='processing', lease_until=?, lease_owner=? WHERE id=? AND status='pending'`,
      [leaseUntil, owner, id],
    )
    if (updated.changes !== 1) return null
    const row = await ctx.db.get<OutboxSql>('SELECT * FROM payvora_outbox WHERE id=?', [id])
    if (!row) return null
    return { ...mapOutboxSummary(row), leaseOwner: owner, event: JSON.parse(row.payload_json) }
  
}

export async function markOutboxPublished(ctx: StoreContext, id: string, leaseOwner?: string): Promise<boolean> {
    const updated = leaseOwner
      ? await ctx.db.run(`UPDATE payvora_outbox SET status='published', published_at=?, lease_until=NULL, lease_owner=NULL WHERE id=? AND lease_owner=?`, [ctx.iso(), id, leaseOwner])
      : await ctx.db.run(`UPDATE payvora_outbox SET status='published', published_at=?, lease_until=NULL, lease_owner=NULL WHERE id=?`, [ctx.iso(), id])
    return updated.changes === 1
  
}

export async function failOutbox(ctx: StoreContext, id: string, error: string, now: Date, leaseOwner?: string): Promise<'retry' | 'dead' | 'skipped'> {
    const row = await ctx.db.get<OutboxSql>('SELECT attempts, max_attempts, lease_owner FROM payvora_outbox WHERE id=?', [id])
    if (!row) return 'skipped'
    if (leaseOwner && row.lease_owner !== leaseOwner) return 'skipped'
    const attempts = Number(row.attempts ?? 0) + 1
    const maxAttempts = Number(row.max_attempts ?? 8)
    const message = error.slice(0, 500)
    if (attempts >= maxAttempts) {
      await ctx.db.run(
        `UPDATE payvora_outbox SET status='dead_letter', attempts=?, last_error=?, lease_until=NULL, lease_owner=NULL WHERE id=?`,
        [attempts, message, id],
      )
      return 'dead'
    }
    const delay = Math.min(60 * 60 * 1000, 1000 * 2 ** (attempts - 1))
    const nextAttemptAt = new Date(now.getTime() + delay).toISOString()
    await ctx.db.run(
      `UPDATE payvora_outbox SET status='pending', attempts=?, next_attempt_at=?, last_error=?, lease_until=NULL, lease_owner=NULL WHERE id=?`,
      [attempts, nextAttemptAt, message, id],
    )
    return 'retry'
  
}

export async function resetOutbox(ctx: StoreContext, id: string): Promise<boolean> {
    const updated = await ctx.db.run(
      `UPDATE payvora_outbox SET status='pending', attempts=0, next_attempt_at=NULL, last_error=NULL, lease_until=NULL, lease_owner=NULL, published_at=NULL WHERE id=?`,
      [id],
    )
    return updated.changes === 1
  
}

export async function listDeadLetters(ctx: StoreContext, query: ListQuery = {}): Promise<Page<OutboxRow>> {
    const limit = clampLimit(query.limit)
    const cursor = decodeCursor(query.cursor)
    const where: string[] = [`status='dead_letter'`]
    const params: unknown[] = []
    if (cursor) {
      where.push('(created_at < ? OR (created_at = ? AND id < ?))')
      params.push(cursor.createdAt, cursor.createdAt, cursor.id)
    }
    params.push(limit + 1)
    const rows = await ctx.db.all<OutboxSql>(
      `SELECT * FROM payvora_outbox
       WHERE ${where.join(' AND ')}
       ORDER BY created_at DESC, id DESC
       LIMIT ?`,
      params,
    )
    return page(rows, limit, mapOutboxSummary, (row) => row.id)
  
}

export async function publishOutbox(ctx: StoreContext, id: string): Promise<void> {
    await ctx.db.run(`UPDATE payvora_outbox SET published_at=?, status='published', lease_until=NULL, lease_owner=NULL WHERE id=?`, [ctx.iso(), id])
  
}

export async function insertJob(ctx: StoreContext, orderId: string): Promise<void> {
    const existing = await ctx.db.get('SELECT id FROM payvora_jobs WHERE order_id=?', [orderId])
    if (existing) return
    const ts = ctx.iso()
    await ctx.db.run('INSERT INTO payvora_jobs (id, order_id, status, attempts, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)', [createId('job'), orderId, 'queued', ts, ts])
  
}

export async function claimJob(ctx: StoreContext, leaseMs = 60_000): Promise<JobRow | null> {
    const now = ctx.iso()
    await ctx.db.run(
      `UPDATE payvora_jobs SET status='queued', lease_until=NULL, lease_owner=NULL WHERE status='running' AND lease_until IS NOT NULL AND lease_until <= ?`,
      [now],
    )
    const row = await ctx.db.get<JobSql>(`SELECT * FROM payvora_jobs WHERE status='queued' ORDER BY created_at LIMIT 1`)
    if (!row) return null
    const token = Number(row.attempt_token ?? 0) + 1
    const leaseUntil = new Date(ctx.clock().getTime() + leaseMs).toISOString()
    const updated = await ctx.db.run(
      `UPDATE payvora_jobs SET status='running', attempts=attempts+1, lease_until=?, lease_owner=?, attempt_token=?, updated_at=? WHERE id=? AND status='queued'`,
      [leaseUntil, createId('wrk'), token, now, row.id],
    )
    if (updated.changes !== 1) return ctx.claimJob(leaseMs)
    return { id: row.id, orderId: row.order_id, status: 'running', attempts: Number(row.attempts) + 1, attemptToken: token }
  
}

export async function updateJob(ctx: StoreContext, id: string, status: string, lastError?: string, attemptToken?: number): Promise<boolean> {
    const updated = attemptToken == null
      ? await ctx.db.run('UPDATE payvora_jobs SET status=?, last_error=?, lease_until=NULL, updated_at=? WHERE id=?', [status, lastError ?? null, ctx.iso(), id])
      : await ctx.db.run('UPDATE payvora_jobs SET status=?, last_error=?, lease_until=NULL, updated_at=? WHERE id=? AND attempt_token=?', [status, lastError ?? null, ctx.iso(), id, attemptToken])
    return updated.changes === 1
  
}

export async function outboxStatus(ctx: StoreContext, id: string): Promise<string | null> {
    const row = await ctx.db.get<{ status: string | null }>('SELECT status FROM payvora_outbox WHERE id=?', [id])
    return row?.status ?? null
  
}
