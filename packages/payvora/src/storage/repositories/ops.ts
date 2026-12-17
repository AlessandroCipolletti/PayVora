import type { AuditSql, IdempotencySql } from '../sql-rows.js'
import { createId } from '../../ids.js'
import { page, mapAudit, clampLimit, decodeCursor, likeTerm } from '../mappers.js'
import { pruneBatch } from '../sql.js'
import type { StoreContext } from '../context.js'
import type { AuditRow, IdempotencyRecord, ListQuery, Page } from '../rows.js'

export async function audit(ctx: StoreContext, input: { accountId?: string | null; actorType?: string; action: string; payload?: Record<string, unknown> }): Promise<void> {
    await ctx.db.run(
      `INSERT INTO payvora_audit_logs (id, account_id, actor_type, action, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      [createId('aud'), input.accountId ?? null, input.actorType ?? 'system', input.action, JSON.stringify(input.payload ?? {}), ctx.iso()],
    )
  
}

export async function listAudit(ctx: StoreContext, query: ListQuery = {}): Promise<Page<AuditRow>> {
    const limit = clampLimit(query.limit)
    const cursor = decodeCursor(query.cursor)
    const q = likeTerm(query.q)
    const where: string[] = []
    const params: unknown[] = []
    if (query.accountId != null) {
      where.push('account_id = ?')
      params.push(query.accountId)
    }
    if (q != null) {
      where.push(`(action LIKE ? OR COALESCE(account_id, '') LIKE ?)`)
      params.push(q, q)
    }
    if (cursor) {
      where.push('(created_at < ? OR (created_at = ? AND id < ?))')
      params.push(cursor.createdAt, cursor.createdAt, cursor.id)
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : ''
    params.push(limit + 1)
    const rows = await ctx.db.all<AuditSql>(
      `SELECT * FROM payvora_audit_logs
       ${clause}
       ORDER BY created_at DESC, id DESC
       LIMIT ?`,
      params,
    )
    return page(rows, limit, mapAudit, (row) => row.id)
  
}

export async function beginWebhook(ctx: StoreContext, eventId: string, eventType: string, payload: unknown): Promise<boolean> {
    const existing = await ctx.db.get<{ status?: string | null; handled_at?: string | null }>('SELECT status, handled_at FROM payvora_webhook_inbox WHERE event_id=?', [eventId])
    if (existing) {
      const status = existing.status || (existing.handled_at ? 'handled' : 'received')
      if (status === 'handled' || status === 'ignored') return false
      await ctx.db.run('UPDATE payvora_webhook_inbox SET status=?, error_message=NULL, event_type=?, payload_json=? WHERE event_id=?', ['received', eventType, JSON.stringify(payload), eventId])
      return true
    }
    await ctx.db.run('INSERT INTO payvora_webhook_inbox (event_id, event_type, payload_json, received_at, status) VALUES (?, ?, ?, ?, ?)', [eventId, eventType, JSON.stringify(payload), ctx.iso(), 'received'])
    return true
  
}

export async function finishWebhook(ctx: StoreContext, eventId: string): Promise<void> {
    await ctx.db.run('UPDATE payvora_webhook_inbox SET handled_at=?, status=? WHERE event_id=?', [ctx.iso(), 'handled', eventId])
  
}

export async function ignoreWebhook(ctx: StoreContext, eventId: string, reason: string): Promise<void> {
    await ctx.db.run('UPDATE payvora_webhook_inbox SET status=?, error_message=? WHERE event_id=?', ['ignored', reason.slice(0, 500), eventId])
  
}

export async function failWebhook(ctx: StoreContext, eventId: string, message: string): Promise<void> {
    await ctx.db.run('UPDATE payvora_webhook_inbox SET status=?, error_message=? WHERE event_id=?', ['failed', message.slice(0, 500), eventId])
  
}

export async function getIdempotency(ctx: StoreContext, scope: string, key: string): Promise<IdempotencyRecord | null> {
    const row = await ctx.db.get<IdempotencySql>('SELECT * FROM payvora_idempotency WHERE scope=? AND key=?', [scope, key])
    if (!row) return null
    return { digest: row.request_digest, status: Number(row.status), response: JSON.parse(row.response_json) }
  
}

export async function putIdempotency(ctx: StoreContext, scope: string, key: string, digest: string, status: number, response: unknown): Promise<void> {
    await ctx.db.run(
      'INSERT INTO payvora_idempotency (scope, key, request_digest, response_json, status, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [scope, key, digest, JSON.stringify(response), status, ctx.iso()],
    )
  
}

export async function webhookInboxStatus(ctx: StoreContext, eventId: string): Promise<string | null> {
    const row = await ctx.db.get<{ status: string | null }>('SELECT status FROM payvora_webhook_inbox WHERE event_id=?', [eventId])
    return row?.status ?? null
  
}

export async function pruneWebhookInbox(ctx: StoreContext, cutoffIso: string, batchSize: number, dryRun: boolean): Promise<number> {
    return pruneBatch(ctx.db, 
      `SELECT COUNT(*) AS total FROM payvora_webhook_inbox WHERE status='handled' AND handled_at IS NOT NULL AND handled_at <= ?`,
      [cutoffIso],
      `DELETE FROM payvora_webhook_inbox WHERE event_id IN (SELECT event_id FROM (SELECT event_id FROM payvora_webhook_inbox WHERE status='handled' AND handled_at IS NOT NULL AND handled_at <= ? LIMIT ?) AS payvora_prune_batch)`,
      [cutoffIso],
      batchSize,
      dryRun,
    )
  
}

export async function prunePublishedOutbox(ctx: StoreContext, cutoffIso: string, batchSize: number, dryRun: boolean): Promise<number> {
    return pruneBatch(ctx.db, 
      `SELECT COUNT(*) AS total FROM payvora_outbox WHERE status='published' AND published_at IS NOT NULL AND published_at <= ?`,
      [cutoffIso],
      `DELETE FROM payvora_outbox WHERE id IN (SELECT id FROM (SELECT id FROM payvora_outbox WHERE status='published' AND published_at IS NOT NULL AND published_at <= ? LIMIT ?) AS payvora_prune_batch)`,
      [cutoffIso],
      batchSize,
      dryRun,
    )
  
}

export async function pruneExpiredChallenges(ctx: StoreContext, cutoffIso: string, batchSize: number, dryRun: boolean): Promise<number> {
    return pruneBatch(ctx.db, 
      `SELECT COUNT(*) AS total FROM payvora_challenges WHERE expires_at <= ?`,
      [cutoffIso],
      `DELETE FROM payvora_challenges WHERE id IN (SELECT id FROM (SELECT id FROM payvora_challenges WHERE expires_at <= ? LIMIT ?) AS payvora_prune_batch)`,
      [cutoffIso],
      batchSize,
      dryRun,
    )
  
}

export async function pruneSettledReservations(ctx: StoreContext, cutoffIso: string, batchSize: number, dryRun: boolean): Promise<number> {
    return pruneBatch(ctx.db, 
      `SELECT COUNT(*) AS total FROM payvora_credit_reservations WHERE status IN ('captured', 'released', 'expired') AND settled_at IS NOT NULL AND settled_at <= ?`,
      [cutoffIso],
      `DELETE FROM payvora_credit_reservations WHERE id IN (SELECT id FROM (SELECT id FROM payvora_credit_reservations WHERE status IN ('captured', 'released', 'expired') AND settled_at IS NOT NULL AND settled_at <= ? LIMIT ?) AS payvora_prune_batch)`,
      [cutoffIso],
      batchSize,
      dryRun,
    )
  
}
