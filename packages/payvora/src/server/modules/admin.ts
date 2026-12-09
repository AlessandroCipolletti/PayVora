import { PayvoraError } from '../../errors.js'
import type { ModuleHost } from './host.js'

export function createAdmin(host: ModuleHost) {
  return {
    listAccounts: async (query?: { q?: string; cursor?: string; limit?: number }) => (await host.use()).listAccounts(query),
    listPayments: async (accountIdOrQuery?: string | { accountId?: string; q?: string; cursor?: string; limit?: number; planId?: string; packageId?: string; oneTimePriceId?: string; type?: string; from?: string; to?: string }) => {
      const query = typeof accountIdOrQuery === 'string' ? { accountId: accountIdOrQuery } : accountIdOrQuery
      return (await host.use()).listPayments(query)
    },
    listAudit: async (accountIdOrQuery?: string | { accountId?: string; q?: string; cursor?: string; limit?: number }) => {
      const query = typeof accountIdOrQuery === 'string' ? { accountId: accountIdOrQuery } : accountIdOrQuery
      return (await host.use()).listAudit(query)
    },
    refund: async (input: { orderId?: string; purchaseId?: string; amountMinor?: number; reason?: string }) => {
      if (input.orderId) return host.refundOrder({ orderId: input.orderId, amountMinor: input.amountMinor, reason: input.reason, actor: 'admin' })
      if (input.purchaseId) return host.refundPurchase({ purchaseId: input.purchaseId, amountMinor: input.amountMinor, reason: input.reason })
      throw new PayvoraError('INVALID_INPUT', { field: 'orderId' })
    },
    grantCredits: async (input: { accountId: string; amount: number; reason: string; idempotencyKey: string }) => {
      const result = await host.credits.grant({ ...input, kind: 'admin_grant' })
      if (!result.replayed) {
        await (await host.use()).audit({ accountId: input.accountId, actorType: 'admin', action: 'admin_credit_grant', payload: { amount: input.amount, reason: input.reason, idempotencyKey: input.idempotencyKey } })
      }
      return result
    },
  }
}
