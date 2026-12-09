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
  }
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
