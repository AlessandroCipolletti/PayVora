import { PayvoraError } from '../../errors.js'
import { hasFeature, requireFeature } from '../../features/runtime.js'
import type { ModuleHost } from './host.js'
import { createCustomContract } from './contracts.js'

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
    refund: async (input: { orderId?: string; purchaseId?: string; paymentLogId?: string; stripeInvoiceId?: string; paymentIntentId?: string; amountMinor?: number; reason?: string; creditClawback?: 'none' | 'unspent_bonus_only' | 'unspent_full' }) => {
      if (input.orderId) return host.refundOrder({ orderId: input.orderId, amountMinor: input.amountMinor, reason: input.reason, actor: 'admin', creditClawback: input.creditClawback })
      if (input.purchaseId) return host.refundPurchase({ purchaseId: input.purchaseId, amountMinor: input.amountMinor, reason: input.reason, creditClawback: input.creditClawback })
      if (input.paymentLogId || input.stripeInvoiceId || input.paymentIntentId) return host.refundPaymentLog(input)
      throw new PayvoraError('INVALID_INPUT', { field: 'orderId' })
    },
    grantCredits: async (input: { accountId: string; amount: number; reason: string; idempotencyKey: string }) => {
      const result = await host.credits.grant({ ...input, kind: 'admin_grant' })
      if (!result.replayed) {
        await (await host.use()).audit({ accountId: input.accountId, actorType: 'admin', action: 'admin_credit_grant', payload: { amount: input.amount, reason: input.reason, idempotencyKey: input.idempotencyKey } })
      }
      return result
    },
    createCustomContract: async (input: Parameters<typeof createCustomContract>[1]) => createCustomContract(host, input),
    assignManualPlan: async (input: { accountId: string; label: string; credits: number; expiresAt: string; idempotencyKey: string }) => {
      const store = await host.use()
      const account = await store.ensureAccount(input.accountId)
      if (account.blockedAt) throw new PayvoraError('ACCOUNT_BLOCKED')
      if (account.stripeSubscriptionId && account.status !== 'canceled' && account.status !== 'none') throw new PayvoraError('INVALID_SUBSCRIPTION_CHANGE', {}, 'Manual plans are for accounts without a Stripe subscription')
      if (!input.label) throw new PayvoraError('INVALID_INPUT', { field: 'label' })
      if (!Number.isSafeInteger(input.credits) || input.credits < 0) throw new PayvoraError('INVALID_AMOUNT', { amount: input.credits })
      if (hasFeature(host, 'credits')) {
        if (input.credits <= 0) throw new PayvoraError('INVALID_AMOUNT', { amount: input.credits })
      } else if (input.credits > 0) {
        requireFeature(host, 'credits')
      }
      if (!Number.isFinite(Date.parse(input.expiresAt))) throw new PayvoraError('INVALID_INPUT', { field: 'expiresAt' })
      const granted = input.credits > 0
        ? await host.credits.grant({ accountId: input.accountId, amount: input.credits, reason: 'manual_plan', idempotencyKey: input.idempotencyKey, kind: 'grant', metadata: { bucket: 'plan' } })
        : { balanceAfter: 0, amount: 0, idempotencyKey: input.idempotencyKey, replayed: false, kind: 'grant' }
      await store.updateAccount(input.accountId, { manualPlanLabel: input.label, manualPlanExpiresAt: input.expiresAt, status: 'active', planId: null })
      await store.audit({ accountId: input.accountId, actorType: 'admin', action: 'manual_plan_assigned', payload: { label: input.label, credits: input.credits, expiresAt: input.expiresAt } })
      return { account: await host.billingView(input.accountId), granted }
    },
    updateManualPlanExpiry: async (input: { accountId: string; expiresAt: string }) => {
      const store = await host.use()
      const account = await store.getAccount(input.accountId)
      if (!account?.manualPlanLabel) throw new PayvoraError('INVALID_INPUT', { field: 'manualPlan' })
      if (!Number.isFinite(Date.parse(input.expiresAt))) throw new PayvoraError('INVALID_INPUT', { field: 'expiresAt' })
      await store.updateAccount(input.accountId, { manualPlanExpiresAt: input.expiresAt })
      return host.billingView(input.accountId)
    },
    changePlan: async (input: { accountId: string; planId: string; interval: 'month' | 'year'; currency?: string; prorationMode?: 'none' | 'stripe_proration' | 'unspent_credit_coupon'; promotionCode?: string }) => {
      if (input.promotionCode) {
        await host.discounts.validate({ code: input.promotionCode, context: 'subscription', planId: input.planId, accountId: input.accountId })
      }
      return host.subscriptions.change({ accountId: input.accountId, planId: input.planId, billingInterval: input.interval, intent: 'upgrade', currency: input.currency, prorationMode: input.prorationMode, force: true })
    },
    adjustCredits: async (input: { accountId: string; amount: number; mode: 'add' | 'remove' | 'spend' | 'refund'; reason: string; idempotencyKey: string }) => {
      if (input.mode === 'add') return host.credits.grant({ accountId: input.accountId, amount: input.amount, reason: input.reason, idempotencyKey: input.idempotencyKey, kind: 'admin_grant' })
      if (input.mode === 'refund') return host.credits.grant({ accountId: input.accountId, amount: input.amount, reason: input.reason, idempotencyKey: input.idempotencyKey, kind: 'refund' })
      if (input.mode === 'spend') return host.credits.tryDebit({ accountId: input.accountId, amount: input.amount, reason: input.reason, idempotencyKey: input.idempotencyKey })
      if (input.mode === 'remove') return host.mutateCredits({ accountId: input.accountId, amount: input.amount, reason: input.reason, idempotencyKey: input.idempotencyKey, direction: 'debit', kind: 'admin_remove' })
      throw new PayvoraError('INVALID_INPUT', { field: 'mode' })
    },
    clearPastDue: async (input: { accountId: string; reason: string }) => {
      const store = await host.use()
      const account = await store.getAccount(input.accountId)
      if (!account) throw new PayvoraError('ACCOUNT_NOT_FOUND')
      if (account.status !== 'past_due') throw new PayvoraError('INVALID_SUBSCRIPTION_CHANGE', {}, 'Account is not past due')
      await store.updateAccount(input.accountId, { status: 'active' })
      await store.audit({ accountId: input.accountId, actorType: 'admin', action: 'past_due_cleared', payload: { reason: input.reason } })
      return host.billingView(input.accountId)
    },
    blockAccount: async (input: { accountId: string; reason: string; cancelSubscriptionImmediately?: boolean; invoicePendingUsage?: boolean }) => {
      const store = await host.use()
      const account = await store.getAccount(input.accountId)
      if (!account) throw new PayvoraError('ACCOUNT_NOT_FOUND')
      await store.updateAccount(input.accountId, { blockedAt: host.config.now().toISOString() })
      if (input.cancelSubscriptionImmediately && account.stripeSubscriptionId) {
        if (input.invoicePendingUsage) await store.updateAccount(input.accountId, { meteredOverageCredits: 0 })
        await host.subscriptions.cancel({ accountId: input.accountId, mode: 'immediate', invoiceNow: Boolean(input.invoicePendingUsage), reasonCode: input.reason })
      }
      await store.audit({ accountId: input.accountId, actorType: 'admin', action: 'account_blocked', payload: { reason: input.reason } })
      return host.billingView(input.accountId)
    },
    unblockAccount: async (input: { accountId: string; reason: string }) => {
      const store = await host.use()
      const account = await store.getAccount(input.accountId)
      if (!account) throw new PayvoraError('ACCOUNT_NOT_FOUND')
      await store.updateAccount(input.accountId, { blockedAt: null })
      await store.audit({ accountId: input.accountId, actorType: 'admin', action: 'account_unblocked', payload: { reason: input.reason } })
      return host.billingView(input.accountId)
    },
    forgiveCreditDebt: async (input: { accountId: string; amount?: number; reason: string; idempotencyKey: string }): Promise<{ accountId: string; forgiven: number; debt: number; replayed: boolean }> => {
      if (!input.accountId) throw new PayvoraError('INVALID_INPUT', { field: 'accountId' })
      if (!input.reason) throw new PayvoraError('INVALID_INPUT', { field: 'reason' })
      if (!input.idempotencyKey) throw new PayvoraError('INVALID_INPUT', { field: 'idempotencyKey' })
      if (input.amount !== undefined && (!Number.isSafeInteger(input.amount) || input.amount <= 0)) throw new PayvoraError('INVALID_AMOUNT', { amount: input.amount })
      const store = await host.use()
      return host.withLock(`credits:${input.accountId}`, () => host.withEvents(() => store.transaction(async () => {
        const prior = await store.getLedger(input.idempotencyKey)
        if (prior) {
          if (prior.kind !== 'debt_forgiven' || prior.accountId !== input.accountId) throw new PayvoraError('INVALID_INPUT', { field: 'idempotencyKey' })
          const account = await store.getAccount(input.accountId)
          return { accountId: input.accountId, forgiven: prior.amount, debt: account?.creditDebt ?? 0, replayed: true }
        }
        const found = await store.getAccount(input.accountId)
        if (!found) throw new PayvoraError('ACCOUNT_NOT_FOUND')
        await store.lockAccount(found.accountId)
        const account = (await store.getAccount(found.accountId)) ?? found
        const forgiven = Math.min(account.creditDebt, input.amount ?? account.creditDebt)
        if (forgiven <= 0) throw new PayvoraError('INVALID_INPUT', { field: 'amount' })
        const debtAfter = account.creditDebt - forgiven
        await store.updateAccount(account.accountId, { creditDebt: debtAfter })
        const balanceAfter = await store.refreshCreditBalance(account.accountId, host.config.now().toISOString())
        await store.insertLedger({
          accountId: account.accountId,
          kind: 'debt_forgiven',
          amount: forgiven,
          balanceAfter,
          idempotencyKey: input.idempotencyKey,
          reason: input.reason,
          metadata: { debtAfter },
        })
        await store.audit({ accountId: account.accountId, actorType: 'admin', action: 'credit_debt_forgiven', payload: { amount: forgiven, reason: input.reason, idempotencyKey: input.idempotencyKey, debtAfter } })
        await host.recordEvent({
          type: 'credit.debt_forgiven',
          accountId: account.accountId,
          correlationId: input.idempotencyKey,
          data: { amount: forgiven, debtAfter, balanceAfter, reason: input.reason, idempotencyKey: input.idempotencyKey },
        })
        return { accountId: account.accountId, forgiven, debt: debtAfter, replayed: false }
      })))
    },
  }
}
