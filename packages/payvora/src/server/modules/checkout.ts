import { PayvoraError } from '../../errors.js'
import { hasFeature, requireFeature } from '../../features/runtime.js'
import { createId } from '../../ids.js'
import type { AccountRow, PayvoraStore, PlanRow } from '../../storage/store.js'
import type { ModuleHost } from './host.js'
import { taxedCheckout } from './tax-charge.js'

export function createCheckout(host: ModuleHost) {
  return {
    createSubscription: async (input: { accountId: string; planId: string; billingInterval: 'month' | 'year'; successUrl: string; cancelUrl: string; userId?: string; promotionCode?: string; allowPromotionCodes?: boolean; idempotencyKey?: string; currency?: string; trialPeriodDays?: number; cohortCatalogId?: string; quantity?: number; addons?: Array<{ addonId: string; quantity?: number }> }) => {
      const store = await host.use()
      if (!host.channelEnabled('checkout')) throw new PayvoraError('CHANNEL_UNAVAILABLE', { channel: 'checkout' })
      const plan = (await store.getPlan(input.planId)) ?? (await store.getPlanBySlug(input.planId))
      if (!plan || !plan.isActive) throw new PayvoraError('PLAN_NOT_FOUND')
      const account = await store.ensureAccount(input.accountId, input.userId)
      if (account.blockedAt) throw new PayvoraError('ACCOUNT_BLOCKED')
      if (input.promotionCode || input.allowPromotionCodes) requireFeature(host, 'discounts')
      if ((input.addons?.length ?? 0) > 0) requireFeature(host, 'addons')
      if ((input.quantity ?? 1) > 1) requireFeature(host, 'seats')
      if (plan.creditsPerPeriod > 0) requireFeature(host, 'credits')
      if (plan.creditsScaleWithSeats && plan.creditsPerPeriod > 0 && (input.quantity ?? 1) > 1) requireFeature(host, 'credits')
      const terms = hasFeature(host, 'catalog-versions') ? await host.catalogs.termsFor(account, plan.id, input.billingInterval, input.currency, input.cohortCatalogId) : null
      const price = terms ?? await host.requireSyncedPlanPrice(plan, input.billingInterval, input.currency)
      const discount = input.promotionCode ? await host.discounts.validate({ code: input.promotionCode, context: 'subscription', planId: plan.id, userId: input.userId, accountId: account.accountId, currency: price.currency }) : null
      if (account.stripeSubscriptionId && (account.status === 'active' || account.status === 'trialing')) {
        throw new PayvoraError('INVALID_SUBSCRIPTION_CHANGE', {}, 'This account already has an active subscription')
      }
      if (input.trialPeriodDays != null && (!Number.isSafeInteger(input.trialPeriodDays) || input.trialPeriodDays < 1 || input.trialPeriodDays > 730)) {
        throw new PayvoraError('INVALID_INPUT', { field: 'trialPeriodDays' })
      }
      const quantity = input.quantity ?? 1
      if (!Number.isSafeInteger(quantity) || quantity < 1) throw new PayvoraError('INVALID_INPUT', { field: 'quantity' })
      const additionalLineItems = []
      for (const requested of input.addons ?? []) {
        const addonQuantity = requested.quantity ?? 1
        if (!Number.isSafeInteger(addonQuantity) || addonQuantity < 1) throw new PayvoraError('INVALID_INPUT', { field: 'quantity' })
        const addon = (await store.getAddon(requested.addonId)) ?? (await store.getAddonBySlug(requested.addonId))
        if (!addon?.isActive) throw new PayvoraError('ADDON_NOT_FOUND')
        if (addon.interval !== input.billingInterval) {
          throw new PayvoraError('INVALID_INPUT', { field: 'addons' }, 'Add-on interval must match the subscription interval')
        }
        const synced = addon.stripePriceId ? addon : await host.catalog.syncAddon(addon.id)
        if (!synced?.stripePriceId) throw new PayvoraError('PRICE_NOT_FOUND')
        additionalLineItems.push({ priceId: synced.stripePriceId, quantity: addonQuantity })
      }
      const customerId = await host.ensureCustomer(account)
      const stripe = host.requireStripe()
      const overage = await overageLine(host, store, account, plan, input.billingInterval, price.currency)
      const openSessions = await stripe.listOpenCheckoutSessions(customerId)
      for (const open of openSessions) {
        if (open.mode !== 'subscription') continue
        try {
          await stripe.expireCheckoutSession(open.id)
        } catch {
          // A completed session is no longer open.
        }
      }
      const idempotencyKey = input.idempotencyKey ?? createId('idem')
      const catalogMeta = terms?.metadata ?? {}
      const metadata = { kind: 'subscription', accountId: input.accountId, planId: plan.id, billingInterval: input.billingInterval, quantity: String(quantity), userId: input.userId ?? '', discountCodeId: discount?.id ?? '', promotionCode: input.promotionCode ?? '', ...catalogMeta }
      const session = await taxedCheckout(host, {
        mode: 'subscription',
        customerId,
        priceId: price.stripePriceId,
        quantity,
        amountMinor: ('amountCents' in price ? Number(price.amountCents) : 0) * quantity,
        successUrl: input.successUrl,
        cancelUrl: input.cancelUrl,
        metadata,
        subscriptionMetadata: { accountId: input.accountId, planId: plan.id, billingInterval: input.billingInterval, quantity: String(quantity), ...catalogMeta },
        promotionCodeId: discount?.stripePromotionCodeId ?? undefined,
        ...checkoutExtras(host, input.allowPromotionCodes, input.promotionCode),
        ...overage,
        trialPeriodDays: input.trialPeriodDays,
        additionalLineItems,
        idempotencyKey,
      })
      return { id: session.id, url: session.url }
    },
    createCreditPackage: async (input: { accountId: string; packageId: string; successUrl: string; cancelUrl: string; promotionCode?: string; allowPromotionCodes?: boolean; idempotencyKey?: string; currency?: string }) => {
      requireFeature(host, 'credits')
      if (input.promotionCode || input.allowPromotionCodes) requireFeature(host, 'discounts')
      const store = await host.use()
      const account = await host.requirePackEligible(input.accountId)
      if (account.blockedAt) throw new PayvoraError('ACCOUNT_BLOCKED')
      const pack = (await store.getPackage(input.packageId)) ?? (await store.getPackageBySlug(input.packageId))
      if (!pack?.isActive) throw new PayvoraError('PACKAGE_NOT_FOUND')
      const price = await host.requireSyncedPackagePrice(pack, input.currency)
      const discount = input.promotionCode ? await host.discounts.validate({ code: input.promotionCode, context: 'credit_package', userId: account.userId ?? undefined, accountId: account.accountId, currency: price.currency }) : null
      const customerId = await host.ensureCustomer(account)
      const session = await taxedCheckout(host, {
        mode: 'payment',
        customerId,
        priceId: price.stripePriceId,
        amountMinor: price.amountCents,
        successUrl: input.successUrl,
        cancelUrl: input.cancelUrl,
        metadata: { kind: 'credit_package', accountId: account.accountId, packageId: pack.id, userId: account.userId ?? '', discountCodeId: discount?.id ?? '', promotionCode: input.promotionCode ?? '' },
        promotionCodeId: discount?.stripePromotionCodeId ?? undefined,
        ...checkoutExtras(host, input.allowPromotionCodes, input.promotionCode),
        idempotencyKey: input.idempotencyKey ?? createId('idem'),
      })
      return { id: session.id, url: session.url }
    },
    createOneTime: async (input: { accountId: string; priceId: string; successUrl: string; cancelUrl: string; promotionCode?: string; allowPromotionCodes?: boolean; idempotencyKey?: string; currency?: string; userId?: string }) => {
      const store = await host.use()
      const offer = (await store.getOneTime(input.priceId)) ?? (await store.getOneTimeBySlug(input.priceId))
      if (!offer?.isActive) throw new PayvoraError('PRICE_NOT_FOUND')
      if (offer.creditsGranted > 0) requireFeature(host, 'credits')
      if (input.promotionCode || input.allowPromotionCodes) requireFeature(host, 'discounts')
      const priced = await host.requireSyncedOneTimePrice(offer, input.currency)
      const account = await store.ensureAccount(input.accountId, input.userId)
      if (account.blockedAt) throw new PayvoraError('ACCOUNT_BLOCKED')
      const discount = input.promotionCode ? await host.discounts.validate({ code: input.promotionCode, context: 'one_time', userId: input.userId, accountId: account.accountId, currency: priced.currency }) : null
      const customerId = await host.ensureCustomer(account)
      const session = await taxedCheckout(host, {
        mode: 'payment',
        customerId,
        priceId: priced.stripePriceId,
        amountMinor: priced.amountCents,
        successUrl: input.successUrl,
        cancelUrl: input.cancelUrl,
        metadata: { kind: 'one_time', accountId: account.accountId, oneTimePriceId: offer.id, userId: input.userId ?? '', discountCodeId: discount?.id ?? '', promotionCode: input.promotionCode ?? '' },
        promotionCodeId: discount?.stripePromotionCodeId ?? undefined,
        ...checkoutExtras(host, input.allowPromotionCodes, input.promotionCode),
        idempotencyKey: input.idempotencyKey ?? createId('idem'),
      })
      return { id: session.id, url: session.url }
    },
  }
}

function checkoutExtras(host: ModuleHost, allowPromotionCodes?: boolean, promotionCodeId?: string | null) {
  if (promotionCodeId && allowPromotionCodes) throw new PayvoraError('INVALID_INPUT', { field: 'allowPromotionCodes' }, 'allowPromotionCodes cannot be combined with a promotion code')
  return {
    allowPromotionCodes: Boolean(allowPromotionCodes) && !promotionCodeId,
    automaticTax: host.config.stripe.tax.mode === 'stripe_tax',
    automaticTaxFallback: host.config.stripe.tax.onCalculationError === 'charge_untaxed',
  }
}

export async function overageLine(host: ModuleHost, store: PayvoraStore, account: AccountRow, plan: PlanRow, interval: string, currency: string): Promise<{ additionalPriceId?: string; billingThresholdMinor?: number | null; meteredPriceId?: string }> {
  if (!hasFeature(host, 'metered-overage') || !account.overageEnabled || plan.overageMode !== 'metered') {
    return {}
  }
  const price = (await store.listPlanOveragePrices(plan.id)).find((item) => item.active && item.currency === currency && item.interval === interval && item.stripePriceId)
  if (!price?.stripePriceId) return {}
  return { additionalPriceId: price.stripePriceId, meteredPriceId: price.stripePriceId, billingThresholdMinor: plan.billingThresholdMinor }
}
