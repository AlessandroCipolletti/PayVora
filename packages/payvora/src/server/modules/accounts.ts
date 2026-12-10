import { PayvoraError } from '../../errors.js'
import { hasFeature } from '../../features/runtime.js'
import type { ModuleHost } from './host.js'
import { overageLine } from './checkout.js'
import { closePlanCredits } from './credits.js'

export function createAccounts(host: ModuleHost) {
  return {
    ensure: async (accountId: string, userId?: string) => (await host.use()).ensureAccount(accountId, userId),
    get: async (accountId: string) => host.billingView(accountId),
    updateSettings: async (input: { accountId: string; autoPurchaseExtraCredits?: boolean; overageEnabled?: boolean }) => {
      if (input.autoPurchaseExtraCredits !== undefined && !host.config.features.includes('auto-top-up')) {
        throw new PayvoraError('INVALID_CONFIG', { field: 'autoPurchaseExtraCredits', feature: 'auto-top-up' }, `autoPurchaseExtraCredits requires "auto-top-up". Add 'auto-top-up' to features.`)
      }
      if (input.overageEnabled !== undefined && !host.config.features.includes('metered-overage')) {
        throw new PayvoraError('INVALID_CONFIG', { field: 'overageEnabled', feature: 'metered-overage' }, `overageEnabled requires "metered-overage". Add 'metered-overage' to features.`)
      }
      const store = await host.use()
      const account = await store.getAccount(input.accountId)
      if (!account) throw new PayvoraError('ACCOUNT_NOT_FOUND')
      const patch: { autoPurchaseExtraCredits?: boolean; overageEnabled?: boolean } = {}
      if (input.autoPurchaseExtraCredits !== undefined) {
        if (input.autoPurchaseExtraCredits && account.cancelAtPeriodEnd) throw new PayvoraError('AUTO_TOP_UP_NOT_ALLOWED')
        patch.autoPurchaseExtraCredits = input.autoPurchaseExtraCredits
      }
      if (input.overageEnabled !== undefined) {
        if (input.overageEnabled && account.planId) {
          const plan = await store.getPlan(account.planId)
          if (!plan || plan.overageMode !== 'metered') throw new PayvoraError('INVALID_INPUT', { field: 'overageEnabled' })
          if (account.status === 'canceled' || account.status === 'paused') throw new PayvoraError('INVALID_SUBSCRIPTION_CHANGE')
        }
        patch.overageEnabled = input.overageEnabled
      }
      if (Object.keys(patch).length) await store.updateAccount(account.accountId, patch)
      if (input.overageEnabled && account.stripeSubscriptionId && account.planId && account.billingInterval) {
        const plan = await store.getPlan(account.planId)
        const fresh = await store.getAccount(account.accountId)
        if (plan && fresh) {
          const stripe = host.requireStripe()
          let currency = plan.currency
          try {
            const sub = await stripe.retrieveSubscription(account.stripeSubscriptionId)
            const firstPriceId = sub.items.data[0]?.price.id
            if (firstPriceId) currency = (await store.findPlanPriceByStripePriceId(firstPriceId))?.currency ?? currency
          } catch {
            // Fall back to the plan currency when the subscription cannot be read.
          }
          const overage = await overageLine(host, store, fresh, plan, account.billingInterval, currency)
          if (overage.meteredPriceId) {
            await stripe.updateSubscription({
              subscriptionId: account.stripeSubscriptionId,
              meteredPriceId: overage.meteredPriceId,
              billingThresholdMinor: overage.billingThresholdMinor,
            })
          }
        }
      }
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
    expireDueManualPlans: async () => {
      const store = await host.use()
      const due = await store.listExpiredManualPlans(host.config.now().toISOString())
      const expired: string[] = []
      for (const account of due) {
        if (hasFeature(host, 'credits')) await closePlanCredits(host, account.accountId, `manual-expire:${account.accountId}:${account.manualPlanExpiresAt}`)
        await store.updateAccount(account.accountId, {
          manualPlanLabel: null,
          manualPlanExpiresAt: null,
          ...(account.stripeSubscriptionId ? {} : { status: 'none', planId: null }),
        })
        expired.push(account.accountId)
      }
      return { expired }
    },
    listTaxIds: async (accountId: string) => {
      const customerId = await taxCustomer(host, accountId)
      return host.requireStripe().listTaxIds(customerId)
    },
    addTaxId: async (input: { accountId: string; type: string; value: string }) => {
      if (!input.type || !input.value) throw new PayvoraError('INVALID_INPUT', { field: 'type' })
      const customerId = await taxCustomer(host, input.accountId)
      return host.requireStripe().createTaxId({ customerId, type: input.type, value: input.value })
    },
    deleteTaxId: async (input: { accountId: string; taxId: string }) => {
      const customerId = await taxCustomer(host, input.accountId)
      await host.requireStripe().deleteTaxId({ customerId, taxId: input.taxId })
      return { deleted: true, taxId: input.taxId }
    },
  }
}

async function taxCustomer(host: ModuleHost, accountId: string): Promise<string> {
  const store = await host.use()
  const account = await store.getAccount(accountId)
  if (!account) throw new PayvoraError('ACCOUNT_NOT_FOUND')
  return host.ensureCustomer(account)
}

async function spendingUsage(host: ModuleHost, accountId: string) {
  const store = await host.use()
  const account = await store.getAccount(accountId)
  if (!account) throw new PayvoraError('ACCOUNT_NOT_FOUND')
  const period = account.spendingLimitPeriod === 'day' || account.spendingLimitPeriod === 'week' || account.spendingLimitPeriod === 'month' ? account.spendingLimitPeriod : null
  const start = period ? spendingWindowStart(host.config.now(), period) : null
  const debits = start ? await store.sumDebitsSince(account.accountId, start) : 0
  const held = hasFeature(host, 'credit-reservations') ? await store.sumHeldReservations(account.accountId) : 0
  const used = debits + held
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
