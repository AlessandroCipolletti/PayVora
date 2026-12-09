import { PayvoraError } from '../../errors.js'
import type { ModuleHost } from './host.js'

export function createAccounts(host: ModuleHost) {
  return {
    ensure: async (accountId: string, userId?: string) => (await host.use()).ensureAccount(accountId, userId),
    get: async (accountId: string) => host.billingView(accountId),
    updateSettings: async (input: { accountId: string; autoPurchaseExtraCredits: boolean }) => {
      const store = await host.use()
      const account = await store.getAccount(input.accountId)
      if (!account) throw new PayvoraError('ACCOUNT_NOT_FOUND')
      if (input.autoPurchaseExtraCredits && account.cancelAtPeriodEnd) throw new PayvoraError('AUTO_TOP_UP_NOT_ALLOWED')
      await store.updateAccount(account.accountId, { autoPurchaseExtraCredits: input.autoPurchaseExtraCredits })
      return store.getAccount(account.accountId)
    },
    updateCustomer: async (input: { accountId: string; email?: string; name?: string; metadata?: Record<string, string> }) => host.syncCustomer(input, false),
    transferOwnership: async (input: { accountId: string; email?: string; name?: string; metadata?: Record<string, string> }) => host.syncCustomer(input, true),
    setSpendingLimit: async (input: { accountId: string; credits: number | null; period?: 'day' | 'week' | 'month' }) => {
      const store = await host.use()
      const account = await store.getAccount(input.accountId)
      if (!account) throw new PayvoraError('ACCOUNT_NOT_FOUND')
      if (input.credits == null) {
        await store.updateAccount(account.accountId, { spendingLimitCredits: null, spendingLimitPeriod: null })
      } else {
        if (!Number.isSafeInteger(input.credits) || input.credits < 0) throw new PayvoraError('INVALID_AMOUNT', { amount: input.credits })
        if (input.period !== 'day' && input.period !== 'week' && input.period !== 'month') throw new PayvoraError('INVALID_INPUT', { field: 'period' })
        await store.updateAccount(account.accountId, { spendingLimitCredits: input.credits, spendingLimitPeriod: input.period })
      }
      return spendingUsage(host, account.accountId)
    },
    getSpendingLimitUsage: async (accountId: string) => spendingUsage(host, accountId),
  }
}

async function spendingUsage(host: ModuleHost, accountId: string) {
  const store = await host.use()
  const account = await store.getAccount(accountId)
  if (!account) throw new PayvoraError('ACCOUNT_NOT_FOUND')
  const period = account.spendingLimitPeriod === 'day' || account.spendingLimitPeriod === 'week' || account.spendingLimitPeriod === 'month' ? account.spendingLimitPeriod : null
  const start = period ? spendingWindowStart(host.config.now(), period) : null
  const used = start ? await store.sumDebitsSince(account.accountId, start) : 0
  const limit = account.spendingLimitCredits
  return { credits: limit, period, used, remaining: limit == null ? null : Math.max(0, limit - used) }
}

function spendingWindowStart(now: Date, period: 'day' | 'week' | 'month'): string {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  if (period === 'month') start.setUTCDate(1)
  if (period === 'week') start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7))
  return start.toISOString()
}

export function createPortal(host: ModuleHost) {
  return {
    createSession: async (input: { accountId: string; returnUrl: string; configurationId?: string; features?: { allowCancel?: boolean; allowPlanSwitch?: boolean; allowPaymentMethodUpdate?: boolean; allowInvoiceHistory?: boolean; allowCustomerUpdate?: boolean } }) => {
      const account = await (await host.use()).getAccount(input.accountId)
      if (!account?.stripeCustomerId) throw new PayvoraError('ACCOUNT_NOT_FOUND', {}, 'Stripe customer is missing')
      return host.requireStripe().createPortalSession({ customerId: account.stripeCustomerId, returnUrl: input.returnUrl, configurationId: input.configurationId, features: input.features })
    },
  }
}
