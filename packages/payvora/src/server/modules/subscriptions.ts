import { PayvoraError } from '../../errors.js'
import { nowIso } from '../../ids.js'
import type { ModuleHost } from './host.js'
import { subscriptionPeriodEndUnix } from './period.js'

export function createSubscriptions(host: ModuleHost) {
  return {
    change: async (input: { accountId: string; planId: string; billingInterval: 'month' | 'year'; intent: 'upgrade' | 'downgrade'; successUrl?: string; cancelUrl?: string; userId?: string }) => {
      const store = await host.use()
      const account = await store.getAccount(input.accountId)
      const plan = await store.getPlan(input.planId)
      if (!plan || !plan.isActive) throw new PayvoraError('PLAN_NOT_FOUND')
      if (!account?.stripeSubscriptionId) {
        if (!input.successUrl || !input.cancelUrl) throw new PayvoraError('INVALID_INPUT', { field: 'successUrl' })
        const session = await host.checkout.createSubscription({
          accountId: input.accountId,
          planId: plan.id,
          billingInterval: input.billingInterval,
          successUrl: input.successUrl,
          cancelUrl: input.cancelUrl,
          userId: input.userId,
        })
        return { kind: 'checkout' as const, url: session.url, id: session.id }
      }
      const current = account.planId ? await store.getPlan(account.planId) : null
      if (current) {
        const higher = plan.displayOrder > current.displayOrder
        const lower = plan.displayOrder < current.displayOrder
        if (input.intent === 'upgrade' && !higher) throw new PayvoraError('INVALID_SUBSCRIPTION_CHANGE', { displayOrder: plan.displayOrder, current: current.displayOrder })
        if (input.intent === 'downgrade' && !lower) throw new PayvoraError('INVALID_SUBSCRIPTION_CHANGE', { displayOrder: plan.displayOrder, current: current.displayOrder })
      }
      const stripe = host.requireStripe()
      if (input.intent === 'downgrade') {
        const currentPrices = current ? await store.listPrices(current.id) : []
        const currentPrice = currentPrices.find((item) => item.interval === (account.billingInterval ?? input.billingInterval) && item.currency === current?.currency && item.stripePriceId)
        const nextPrice = (await store.listPrices(plan.id)).find((item) => item.interval === input.billingInterval && item.currency === plan.currency && item.stripePriceId)
        if (!currentPrice?.stripePriceId || !nextPrice?.stripePriceId) throw new PayvoraError('PRICE_NOT_FOUND')
        const subscription = await stripe.retrieveSubscription(account.stripeSubscriptionId)
        if (account.stripeScheduleId) await stripe.releaseSubscriptionSchedule(account.stripeScheduleId)
        const schedule = await stripe.createSubscriptionSchedule({
          subscriptionId: account.stripeSubscriptionId,
          currentPriceId: currentPrice.stripePriceId,
          nextPriceId: nextPrice.stripePriceId,
          currentPeriodEnd: subscriptionPeriodEndUnix(subscription),
        })
        await host.withEvents(() => store.transaction(async () => {
          await store.updateAccount(account.accountId, { pendingDowngradePlanId: plan.id, pendingDowngradeInterval: input.billingInterval, stripeScheduleId: schedule.id })
          await store.audit({ accountId: account.accountId, action: 'downgrade_scheduled', payload: { planId: plan.id, planName: plan.name, interval: input.billingInterval, scheduleId: schedule.id } })
          await host.recordEvent({
            type: 'subscription.downgrade_scheduled',
            accountId: account.accountId,
            correlationId: schedule.id,
            data: { planId: plan.id, billingInterval: input.billingInterval, scheduleId: schedule.id },
          })
        }))
        return { kind: 'scheduled' as const, account: await host.billingView(account.accountId) }
      }
      if (account.stripeScheduleId) {
        await stripe.releaseSubscriptionSchedule(account.stripeScheduleId)
        await store.updateAccount(account.accountId, { pendingDowngradePlanId: null, pendingDowngradeInterval: null, stripeScheduleId: null })
      }
      const price = (await store.listPrices(plan.id)).find((item) => item.interval === input.billingInterval && item.currency === plan.currency && item.stripePriceId)
      if (!price?.stripePriceId) throw new PayvoraError('PRICE_NOT_FOUND')
      const updated = await stripe.updateSubscription({
        subscriptionId: account.stripeSubscriptionId,
        priceId: price.stripePriceId,
        billingCycleAnchor: 'now',
        prorationBehavior: 'none',
        metadata: { accountId: account.accountId, planId: plan.id, billingInterval: input.billingInterval },
        creditGrant: 'full',
      })
      if (updated.invoiceEvent) await host.webhooks.handleEvent(updated.invoiceEvent)
      return { kind: 'applied' as const, account: await host.billingView(account.accountId) }
    },
    cancelScheduledDowngrade: async (accountId: string) => {
      const store = await host.use()
      const account = await store.getAccount(accountId)
      if (!account?.pendingDowngradePlanId && !account?.stripeScheduleId) throw new PayvoraError('NO_SCHEDULED_DOWNGRADE')
      if (account.stripeScheduleId) await host.requireStripe().releaseSubscriptionSchedule(account.stripeScheduleId)
      await store.updateAccount(accountId, { pendingDowngradePlanId: null, pendingDowngradeInterval: null, stripeScheduleId: null })
      await store.audit({ accountId, action: 'downgrade_canceled', payload: {} })
      return host.billingView(accountId)
    },
    applyDueDowngrades: async () => {
      const store = await host.use()
      const due = await store.listAccountsDueDowngrade(nowIso(host.config.now()))
      const applied: string[] = []
      for (const account of due) {
        if (!account.pendingDowngradePlanId || !account.stripeSubscriptionId) continue
        const plan = await store.getPlan(account.pendingDowngradePlanId)
        if (!plan) continue
        const interval = account.pendingDowngradeInterval === 'year' ? 'year' : 'month'
        const price = (await store.listPrices(plan.id)).find((item) => item.interval === interval && item.currency === plan.currency && item.stripePriceId)
        if (price?.stripePriceId) {
          await host.requireStripe().updateSubscription({
            subscriptionId: account.stripeSubscriptionId,
            priceId: price.stripePriceId,
            prorationBehavior: 'none',
            metadata: { accountId: account.accountId, planId: plan.id, billingInterval: interval },
            creditGrant: 'none',
          })
        }
        if (account.stripeScheduleId) {
          try {
            await host.requireStripe().releaseSubscriptionSchedule(account.stripeScheduleId)
          } catch {
            // Schedule may already have released at period end.
          }
        }
        await host.withEvents(() => store.transaction(async () => {
          await store.updateAccount(account.accountId, { planId: plan.id, billingInterval: interval, pendingDowngradePlanId: null, pendingDowngradeInterval: null, stripeScheduleId: null })
          await store.audit({ accountId: account.accountId, action: 'downgrade_applied', payload: { planId: plan.id } })
          await host.recordEvent({
            type: 'subscription.downgraded',
            accountId: account.accountId,
            correlationId: account.stripeSubscriptionId || account.accountId,
            data: { planId: plan.id, billingInterval: interval },
          })
        }))
        applied.push(account.accountId)
      }
      return { applied }
    },
  }
}
