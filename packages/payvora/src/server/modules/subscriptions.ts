import { PayvoraError } from '../../errors.js'
import { nowIso } from '../../ids.js'
import type { PriceRow } from '../../storage/store.js'
import type { StripeSubscription } from '../../stripe/types.js'
import { overageLine } from './checkout.js'
import { resetUnbilledMeter } from './credits.js'
import type { ModuleHost } from './host.js'
import { subscriptionPeriodEndUnix } from './period.js'

type Interval = 'month' | 'year'
type ProrationMode = 'none' | 'stripe_proration' | 'unspent_credit_coupon'

export function createSubscriptions(host: ModuleHost) {
  return {
    change: async (input: { accountId: string; planId: string; billingInterval: Interval; intent: 'upgrade' | 'downgrade'; successUrl?: string; cancelUrl?: string; userId?: string; currency?: string; prorationMode?: ProrationMode; force?: boolean }) => {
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
          currency: input.currency,
        })
        return { kind: 'checkout' as const, url: session.url, id: session.id }
      }
      const current = account.planId ? await store.getPlan(account.planId) : null
      const intervalChange = (account.billingInterval ?? input.billingInterval) !== input.billingInterval
      const samePlan = current?.id === plan.id
      if (current && samePlan && !intervalChange) throw new PayvoraError('INVALID_SUBSCRIPTION_CHANGE', { displayOrder: plan.displayOrder, current: current.displayOrder })
      if (!input.force && current && !samePlan) {
        const higher = plan.displayOrder > current.displayOrder
        const lower = plan.displayOrder < current.displayOrder
        if (input.intent === 'upgrade' && !higher) throw new PayvoraError('INVALID_SUBSCRIPTION_CHANGE', { displayOrder: plan.displayOrder, current: current.displayOrder })
        if (input.intent === 'downgrade' && !lower) throw new PayvoraError('INVALID_SUBSCRIPTION_CHANGE', { displayOrder: plan.displayOrder, current: current.displayOrder })
      }
      const stripe = host.requireStripe()
      const subscription = await stripe.retrieveSubscription(account.stripeSubscriptionId)
      const currency = await resolveCurrency(store, plan.currency, input.currency, subscription)
      if (input.intent === 'downgrade' && !input.force) {
        const currentPrice = await currentPriceFor(store, current?.id, account.billingInterval ?? input.billingInterval, currency, subscription)
        const nextPrice = await syncedPrice(store, plan.id, input.billingInterval, currency)
        if (!currentPrice?.stripePriceId || !nextPrice.stripePriceId) throw new PayvoraError('PRICE_NOT_FOUND')
        if (account.stripeScheduleId) await stripe.releaseSubscriptionSchedule(account.stripeScheduleId)
        const schedule = await stripe.createSubscriptionSchedule({
          subscriptionId: account.stripeSubscriptionId,
          currentPriceId: currentPrice.stripePriceId,
          nextPriceId: nextPrice.stripePriceId,
          currentPeriodEnd: subscriptionPeriodEndUnix(subscription),
        })
        await host.withEvents(() => store.transaction(async () => {
          await store.updateAccount(account.accountId, { pendingDowngradePlanId: plan.id, pendingDowngradeInterval: input.billingInterval, stripeScheduleId: schedule.id })
          await store.audit({ accountId: account.accountId, action: 'downgrade_scheduled', payload: { planId: plan.id, planName: plan.name, interval: input.billingInterval, scheduleId: schedule.id, currency } })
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
      const terms = await host.catalogs.termsFor(account, plan.id, input.billingInterval, currency)
      const stripePriceId = terms?.stripePriceId ?? (await syncedPrice(store, plan.id, input.billingInterval, currency)).stripePriceId
      if (!stripePriceId) throw new PayvoraError('PRICE_NOT_FOUND')
      const mode = input.prorationMode ?? 'none'
      const proration = prorationRequest(mode)
      let couponId: string | undefined
      if (mode === 'unspent_credit_coupon') {
        const currentAmount = await currentPriceFor(store, current?.id, account.billingInterval ?? input.billingInterval, currency, subscription)
        const credit = unspentCents(host.config.now().getTime(), account.currentPeriodEnd, account.billingInterval ?? 'month', currentAmount?.promotionalAmountCents ?? 0)
        if (credit > 0) couponId = (await stripe.createCoupon({ amountOffCents: credit, currency, duration: 'once' })).id
      }
      let updated
      const overage = await overageLine(store, account, plan, input.billingInterval, currency)
      try {
        updated = await stripe.updateSubscription({
          subscriptionId: account.stripeSubscriptionId,
          priceId: stripePriceId,
          meteredPriceId: overage.meteredPriceId,
          billingThresholdMinor: overage.billingThresholdMinor,
          billingCycleAnchor: proration.billingCycleAnchor,
          prorationBehavior: proration.prorationBehavior,
          paymentBehavior: 'error_if_incomplete',
          couponId,
          metadata: { accountId: account.accountId, planId: plan.id, billingInterval: input.billingInterval, ...(terms?.metadata ?? {}) },
          creditGrant: 'full',
        })
      } catch (error) {
        await store.insertUpgradeAttempt({ accountId: account.accountId, fromPlanId: account.planId, toPlanId: plan.id, toInterval: input.billingInterval, stripeInvoiceId: null, failureCode: 'card_declined' })
        throw error
      }
      if (updated.requiresAction) {
        await store.insertUpgradeAttempt({ accountId: account.accountId, fromPlanId: account.planId, toPlanId: plan.id, toInterval: input.billingInterval, stripeInvoiceId: updated.requiresAction.invoiceId || null, failureCode: 'authentication_required' })
        return { kind: 'requires_action' as const, ...updated.requiresAction }
      }
      await store.cancelAccountCreditDrips(account.accountId)
      await resetUnbilledMeter(host, account, `meter-reset:${account.stripeSubscriptionId}:${account.meteredOverageCredits}`)
      if (updated.invoiceEvent) await host.webhooks.handleEvent(updated.invoiceEvent)
      return { kind: 'applied' as const, account: await host.billingView(account.accountId) }
    },
    previewChange: async (input: { accountId: string; planId: string; interval: Interval; currency?: string; prorationMode?: ProrationMode }) => {
      const store = await host.use()
      const account = await store.getAccount(input.accountId)
      const plan = await store.getPlan(input.planId)
      if (!account?.stripeSubscriptionId) throw new PayvoraError('INVALID_SUBSCRIPTION_CHANGE', {}, 'No active subscription to preview')
      if (!plan) throw new PayvoraError('PLAN_NOT_FOUND')
      const subscription = await host.requireStripe().retrieveSubscription(account.stripeSubscriptionId)
      const currency = await resolveCurrency(store, plan.currency, input.currency, subscription)
      const price = await syncedPrice(store, plan.id, input.interval, currency)
      if (!price.stripePriceId) throw new PayvoraError('PRICE_NOT_FOUND')
      const mode = input.prorationMode ?? 'none'
      const proration = prorationRequest(mode)
      const preview = await host.requireStripe().previewUpcomingInvoice({
        subscriptionId: account.stripeSubscriptionId,
        priceId: price.stripePriceId,
        prorationBehavior: proration.prorationBehavior,
        billingCycleAnchor: proration.billingCycleAnchor,
      })
      return { ...preview, prorationMode: mode, planId: plan.id, billingInterval: input.interval, currency }
    },
    cancel: async (input: { accountId: string; mode: 'at_period_end' | 'immediate'; invoiceNow?: boolean; reasonCode?: string; customReason?: string }) => {
      if (input.mode !== 'at_period_end' && input.mode !== 'immediate') throw new PayvoraError('INVALID_INPUT', { field: 'mode' })
      const store = await host.use()
      const account = await store.getAccount(input.accountId)
      if (!account?.stripeSubscriptionId) throw new PayvoraError('INVALID_SUBSCRIPTION_CHANGE', {}, 'No active subscription to cancel')
      const immediate = input.mode === 'immediate' || account.status === 'past_due'
      const reasons = {
        canceledReasonCode: input.reasonCode ?? null,
        canceledCustomReason: input.customReason ?? null,
        canceledAt: nowIso(host.config.now()),
      }
      if (immediate) {
        if (account.stripeScheduleId) {
          try {
            await host.requireStripe().releaseSubscriptionSchedule(account.stripeScheduleId)
          } catch {
            // The schedule may already be gone.
          }
        }
        const deleted = await host.requireStripe().cancelSubscription({ subscriptionId: account.stripeSubscriptionId, invoiceNow: input.invoiceNow })
        await host.onSubscriptionDeleted({ ...deleted, metadata: { ...deleted.metadata, accountId: account.accountId } }, `cancel:${account.accountId}:${reasons.canceledAt}`)
        await store.updateAccount(account.accountId, reasons)
        return host.billingView(account.accountId)
      }
      await host.requireStripe().updateSubscription({ subscriptionId: account.stripeSubscriptionId, cancelAtPeriodEnd: true })
      await host.withEvents(() => store.transaction(async () => {
        const fresh = await store.getAccount(account.accountId)
        await store.updateAccount(account.accountId, { ...reasons, cancelAtPeriodEnd: true, autoPurchaseExtraCredits: false })
        if (!fresh?.cancelAtPeriodEnd) {
          await host.recordEvent({
            type: 'subscription.cancel_scheduled',
            accountId: account.accountId,
            correlationId: account.stripeSubscriptionId!,
            data: { stripeSubscriptionId: account.stripeSubscriptionId, cancelAtPeriodEnd: true },
          })
        }
      }))
      return host.billingView(account.accountId)
    },
    reactivate: async (input: { accountId: string }) => {
      const store = await host.use()
      const account = await store.getAccount(input.accountId)
      if (!account?.stripeSubscriptionId || !account.cancelAtPeriodEnd) throw new PayvoraError('INVALID_SUBSCRIPTION_CHANGE', {}, 'Subscription is not scheduled to cancel')
      await host.requireStripe().updateSubscription({ subscriptionId: account.stripeSubscriptionId, cancelAtPeriodEnd: false })
      await host.withEvents(() => store.transaction(async () => {
        await store.updateAccount(account.accountId, { cancelAtPeriodEnd: false, canceledReasonCode: null, canceledCustomReason: null, canceledAt: null, autoPurchaseExtraCredits: true })
        await host.recordEvent({
          type: 'subscription.reactivated',
          accountId: account.accountId,
          correlationId: account.stripeSubscriptionId!,
          data: { stripeSubscriptionId: account.stripeSubscriptionId },
        })
      }))
      return host.billingView(account.accountId)
    },
    pause: async (input: { accountId: string; cycles: number; cooldownDays?: number }) => {
      const store = await host.use()
      const account = await store.getAccount(input.accountId)
      if (!account?.stripeSubscriptionId || account.status === 'canceled') throw new PayvoraError('PAUSE_NOT_ALLOWED')
      if (!Number.isInteger(input.cycles) || input.cycles < 1) throw new PayvoraError('INVALID_INPUT', { field: 'cycles' })
      const now = host.config.now()
      const cooldownMs = (input.cooldownDays ?? 365) * 24 * 60 * 60 * 1000
      if (account.lastPauseUsedAt && now.getTime() - Date.parse(account.lastPauseUsedAt) < cooldownMs) throw new PayvoraError('PAUSE_NOT_ALLOWED')
      const starts = account.currentPeriodEnd ?? nowIso(now)
      const cycleMs = (account.billingInterval === 'year' ? 365 : 30) * 24 * 60 * 60 * 1000
      const ends = new Date(Date.parse(starts) + input.cycles * cycleMs).toISOString()
      await host.requireStripe().updateSubscription({
        subscriptionId: account.stripeSubscriptionId,
        pauseCollection: { behavior: 'void', resumesAt: Math.floor(Date.parse(ends) / 1000) },
      })
      await host.withEvents(() => store.transaction(async () => {
        await store.updateAccount(account.accountId, { pausedAt: nowIso(now), pauseStartsAt: starts, pauseEndsAt: ends, lastPauseUsedAt: nowIso(now) })
        await host.recordEvent({
          type: 'subscription.paused',
          accountId: account.accountId,
          correlationId: account.stripeSubscriptionId!,
          data: { stripeSubscriptionId: account.stripeSubscriptionId },
        })
      }))
      return host.billingView(account.accountId)
    },
    resume: async (input: { accountId: string }) => {
      const store = await host.use()
      const account = await store.getAccount(input.accountId)
      if (!account?.stripeSubscriptionId || !account.pauseStartsAt) throw new PayvoraError('INVALID_SUBSCRIPTION_CHANGE', {}, 'Subscription is not paused')
      const now = host.config.now().getTime()
      if (now < Date.parse(account.pauseStartsAt)) {
        await host.requireStripe().updateSubscription({ subscriptionId: account.stripeSubscriptionId, pauseCollection: null })
        await host.withEvents(() => store.transaction(async () => {
          await store.updateAccount(account.accountId, { pausedAt: null, pauseStartsAt: null, pauseEndsAt: null })
          await host.recordEvent({
            type: 'subscription.resumed',
            accountId: account.accountId,
            correlationId: account.stripeSubscriptionId!,
            data: { stripeSubscriptionId: account.stripeSubscriptionId },
          })
        }))
        return { kind: 'cleared' as const, account: await host.billingView(account.accountId) }
      }
      await host.requireStripe().voidOpenInvoices(account.stripeSubscriptionId)
      const updated = await host.requireStripe().updateSubscription({
        subscriptionId: account.stripeSubscriptionId,
        pauseCollection: null,
        billingCycleAnchor: 'now',
        prorationBehavior: 'none',
        paymentBehavior: 'error_if_incomplete',
        metadata: { accountId: account.accountId, planId: account.planId ?? '', billingInterval: account.billingInterval ?? 'month', payvora_resume: 'pending', ...(await host.catalogs.metadataFor(account)) },
        creditGrant: 'full',
      })
      if (updated.requiresAction) return { kind: 'requires_action' as const, ...updated.requiresAction }
      if (updated.invoiceEvent) await host.webhooks.handleEvent(updated.invoiceEvent)
      return { kind: 'billed' as const, account: await host.billingView(account.accountId) }
    },
    renewEarly: async (input: { accountId: string }) => {
      const store = await host.use()
      const account = await store.getAccount(input.accountId)
      if (!account?.stripeSubscriptionId || !account.planId) throw new PayvoraError('INVALID_SUBSCRIPTION_CHANGE', {}, 'No active subscription to renew')
      const updated = await host.requireStripe().updateSubscription({
        subscriptionId: account.stripeSubscriptionId,
        billingCycleAnchor: 'now',
        prorationBehavior: 'none',
        paymentBehavior: 'error_if_incomplete',
        metadata: { accountId: account.accountId, planId: account.planId, billingInterval: account.billingInterval ?? 'month', payvora_early_renewal: '1', ...(await host.catalogs.metadataFor(account)) },
        creditGrant: 'full',
      })
      if (updated.requiresAction) return { kind: 'requires_action' as const, ...updated.requiresAction }
      await store.cancelAccountCreditDrips(account.accountId)
      if (updated.invoiceEvent) await host.webhooks.handleEvent(updated.invoiceEvent)
      return { kind: 'renewed' as const, account: await host.billingView(account.accountId) }
    },
    grantSaveOffer: async (input: { accountId: string; credits: number; cooldownDays: number; idempotencyKey: string }) => {
      if (!Number.isFinite(input.cooldownDays) || input.cooldownDays < 0) throw new PayvoraError('INVALID_INPUT', { field: 'cooldownDays' })
      if (!input.idempotencyKey?.trim()) throw new PayvoraError('INVALID_INPUT', { field: 'idempotencyKey' })
      const store = await host.use()
      const account = await store.getAccount(input.accountId)
      if (!account) throw new PayvoraError('ACCOUNT_NOT_FOUND')
      const now = host.config.now()
      if (account.lastSaveOfferAt && now.getTime() - Date.parse(account.lastSaveOfferAt) < input.cooldownDays * 24 * 60 * 60 * 1000) {
        throw new PayvoraError('SAVE_OFFER_COOLDOWN')
      }
      const granted = await host.credits.grant({ accountId: account.accountId, amount: input.credits, reason: 'save_offer', idempotencyKey: input.idempotencyKey, kind: 'grant' })
      if (!granted.replayed) await store.updateAccount(account.accountId, { lastSaveOfferAt: nowIso(now) })
      return { ...granted, lastSaveOfferAt: (await store.getAccount(account.accountId))?.lastSaveOfferAt ?? null }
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
        await host.credits.rollPlanLots(account.accountId)
        const plan = await store.getPlan(account.pendingDowngradePlanId)
        if (!plan) continue
        const interval = account.pendingDowngradeInterval === 'year' ? 'year' : 'month'
        const subscription = await host.requireStripe().retrieveSubscription(account.stripeSubscriptionId)
        const currency = await resolveCurrency(store, plan.currency, undefined, subscription)
        const price = (await store.listPrices(plan.id)).find((item) => item.interval === interval && item.currency === currency && item.stripePriceId)
        const terms = await host.catalogs.termsFor(account, plan.id, interval, currency)
        const stripePriceId = terms?.stripePriceId ?? price?.stripePriceId
        if (stripePriceId) {
          await host.requireStripe().updateSubscription({
            subscriptionId: account.stripeSubscriptionId,
            priceId: stripePriceId,
            prorationBehavior: 'none',
            metadata: { accountId: account.accountId, planId: plan.id, billingInterval: interval, ...(terms?.metadata ?? {}) },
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
          await store.cancelAccountCreditDrips(account.accountId)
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

function prorationRequest(mode: ProrationMode): { prorationBehavior: 'none' | 'always_invoice'; billingCycleAnchor?: 'now' } {
  if (mode === 'stripe_proration') return { prorationBehavior: 'always_invoice' }
  return { prorationBehavior: 'none', billingCycleAnchor: 'now' }
}

async function syncedPrice(store: { listPrices(planId: string): Promise<PriceRow[]> }, planId: string, interval: string, currency: string): Promise<PriceRow> {
  const price = (await store.listPrices(planId)).find((item) => item.interval === interval && item.currency === currency && item.stripePriceId)
  if (!price?.stripePriceId) throw new PayvoraError('PRICE_NOT_FOUND')
  return price
}

async function currentPriceFor(store: { listPrices(planId: string): Promise<PriceRow[]> }, planId: string | undefined, interval: string, currency: string, subscription: StripeSubscription): Promise<PriceRow | null> {
  if (!planId) return null
  const prices = await store.listPrices(planId)
  const priceId = subscription.items.data[0]?.price.id
  return prices.find((item) => item.stripePriceId === priceId) ?? prices.find((item) => item.interval === interval && item.currency === currency) ?? null
}

async function resolveCurrency(store: { findPlanPriceByStripePriceId(id: string): Promise<PriceRow | null> }, planCurrency: string, requested: string | undefined, subscription: StripeSubscription): Promise<string> {
  if (requested) return requested.toLowerCase()
  const priceId = subscription.items.data[0]?.price.id
  if (priceId) {
    const row = await store.findPlanPriceByStripePriceId(priceId)
    if (row) return row.currency
  }
  const currency = subscription.items.data[0]?.price.currency
  return (currency ?? planCurrency).toLowerCase()
}

function unspentCents(nowMs: number, periodEndIso: string | null, interval: string, amount: number): number {
  if (!periodEndIso || amount <= 0) return 0
  const end = Date.parse(periodEndIso)
  const length = (interval === 'year' ? 365 : 30) * 24 * 60 * 60 * 1000
  const left = Math.max(0, end - nowMs)
  return Math.min(amount, Math.floor((amount * left) / length))
}
