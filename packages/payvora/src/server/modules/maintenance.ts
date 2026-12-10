import { hasFeature } from '../../features/runtime.js'
import type { ModuleHost } from './host.js'

export interface PruneResult {
  dryRun: boolean
  webhookInbox: number
  outbox: number
  challenges: number
  reservations: number
}

function cutoff(now: Date, days: number): string {
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString()
}

export function createMaintenance(host: ModuleHost) {
  return {
    prune: async (input: { dryRun?: boolean } = {}): Promise<PruneResult> => {
      const store = await host.use()
      const dryRun = input.dryRun === true
      const retention = host.config.retention
      const now = host.config.now()
      const batch = retention.batchSize
      const webhookInbox = await store.pruneWebhookInbox(cutoff(now, retention.webhookInboxDays), batch, dryRun)
      const outbox = await store.prunePublishedOutbox(cutoff(now, retention.publishedOutboxDays), batch, dryRun)
      const challenges = hasFeature(host, 'agent-payments') ? await store.pruneExpiredChallenges(cutoff(now, retention.expiredChallengesDays), batch, dryRun) : 0
      const reservations = hasFeature(host, 'credit-reservations') ? await store.pruneSettledReservations(cutoff(now, retention.settledReservationsDays), batch, dryRun) : 0
      const deleted = webhookInbox + outbox + challenges + reservations
      if (!dryRun && deleted > 0) {
        await store.audit({ actorType: 'system', action: 'operational_prune', payload: { webhookInbox, outbox, challenges, reservations } })
      }
      return { dryRun, webhookInbox, outbox, challenges, reservations }
    },
  }
}
