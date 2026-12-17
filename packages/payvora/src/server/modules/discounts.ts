import { PayvoraError } from '../../errors.js'
import { discountMinor } from './helpers.js'
import type { ModuleHost } from './host.js'

type DiscountDuration = 'once' | 'repeating' | 'forever'
type DiscountPolicy = 'always' | 'first_subscription_only'
type DiscountContext = 'subscription' | 'credit_package' | 'one_time'

export function createDiscounts(host: ModuleHost) {
  return {
    upsert: async (input: { code: string; kind: 'percent' | 'fixed_amount'; usageMode?: 'single_global' | 'once_per_user'; percentOff?: number; amountOffCents?: number; currency?: string; expiresAt?: string | null; maxRedemptions?: number | null; appliesToSubscription?: boolean; appliesToCreditPackage?: boolean; restrictedPlanId?: string | null; restrictedPlanIds?: string[]; duration?: DiscountDuration; durationInMonths?: number | null; policy?: DiscountPolicy; appliesToOneTime?: boolean; isActive?: boolean }) => {
      const store = await host.use()
      if (input.kind === 'percent' && (!input.percentOff || input.percentOff < 1 || input.percentOff > 100)) throw new PayvoraError('INVALID_INPUT', { field: 'percentOff' })
      if (input.kind === 'fixed_amount' && (!input.amountOffCents || !input.currency)) throw new PayvoraError('INVALID_INPUT', { field: 'amountOffCents' })
      const duration = input.duration ?? 'once'
      if (duration !== 'once' && duration !== 'repeating' && duration !== 'forever') throw new PayvoraError('INVALID_INPUT', { field: 'duration' })
      if (duration === 'repeating' && (!input.durationInMonths || !Number.isSafeInteger(input.durationInMonths) || input.durationInMonths <= 0)) {
        throw new PayvoraError('INVALID_INPUT', { field: 'durationInMonths' })
      }
      const policy = input.policy ?? 'always'
      if (policy !== 'always' && policy !== 'first_subscription_only') throw new PayvoraError('INVALID_INPUT', { field: 'policy' })
      const previous = await store.getDiscountByCode(input.code.trim())
      const saved = await store.upsertDiscount({
        ...input,
        code: input.code.trim(),
        usageMode: input.usageMode ?? 'once_per_user',
        duration,
        durationInMonths: duration === 'repeating' ? input.durationInMonths : null,
        policy,
        restrictedPlanIds: input.restrictedPlanIds ?? [],
        appliesToOneTime: input.appliesToOneTime === true,
      })
      if (!saved) throw new PayvoraError('DISCOUNT_NOT_FOUND')
      if (previous?.stripePromotionCodeId && discountChanged(previous, saved) && host.stripe) {
        await host.stripe.deactivatePromotionCode(previous.stripePromotionCodeId)
        await store.clearDiscountStripe(saved.id)
      }
      return store.getDiscount(saved.id)
    },
    list: async () => (await host.use()).listDiscounts(),
    sync: async (discountId: string) => {
      const store = await host.use()
      const stripe = host.requireStripe()
      const discount = await store.getDiscount(discountId)
      if (!discount) throw new PayvoraError('DISCOUNT_NOT_FOUND')
      if (!discount.stripeCouponId) {
        const coupon = await stripe.createCoupon({
          percentOff: discount.percentOff ?? undefined,
          amountOffCents: discount.amountOffCents ?? undefined,
          currency: discount.currency ?? undefined,
          duration: discount.duration === 'repeating' || discount.duration === 'forever' ? discount.duration : 'once',
          durationInMonths: discount.durationInMonths ?? undefined,
        })
        const promo = await stripe.createPromotionCode({ couponId: coupon.id, code: discount.code })
        await store.markDiscountStripe(discount.id, coupon.id, promo.id)
      }
      return store.getDiscount(discount.id)
    },
    deactivate: async (discountId: string) => {
      const store = await host.use()
      const discount = await store.getDiscount(discountId)
      if (!discount) throw new PayvoraError('DISCOUNT_NOT_FOUND')
      if (discount.stripePromotionCodeId && host.stripe) await host.stripe.deactivatePromotionCode(discount.stripePromotionCodeId)
      await store.deactivateDiscount(discount.id)
      return store.getDiscount(discount.id)
    },
    validate: async (input: { code: string; context: DiscountContext; planId?: string; userId?: string; accountId?: string; currency?: string }) => {
      const store = await host.use()
      const discount = await store.getDiscountByCode(input.code.trim())
      if (!discount) throw new PayvoraError('DISCOUNT_NOT_FOUND')
      if (!discount.isActive) throw new PayvoraError('DISCOUNT_INACTIVE')
      if (discount.expiresAt && Date.parse(discount.expiresAt) < host.config.now().getTime()) throw new PayvoraError('DISCOUNT_EXPIRED')
      if (input.context === 'subscription' && !discount.appliesToSubscription) throw new PayvoraError('DISCOUNT_CODE_NOT_APPLICABLE')
      if (input.context === 'credit_package' && !discount.appliesToCreditPackage) throw new PayvoraError('DISCOUNT_CODE_NOT_APPLICABLE')
      if (input.context === 'one_time' && !discount.appliesToOneTime) throw new PayvoraError('DISCOUNT_CODE_NOT_APPLICABLE')
      const plans = discount.restrictedPlanIds.length ? discount.restrictedPlanIds : discount.restrictedPlanId ? [discount.restrictedPlanId] : []
      if (input.context === 'subscription' && plans.length && !plans.includes(input.planId ?? '')) throw new PayvoraError('DISCOUNT_CODE_NOT_APPLICABLE')
      if (discount.kind === 'fixed_amount' && input.currency && discount.currency && discount.currency.toLowerCase() !== input.currency.toLowerCase()) {
        throw new PayvoraError('CURRENCY_MISMATCH', { discount: discount.currency, currency: input.currency })
      }
      if (discount.policy === 'first_subscription_only' && input.accountId) {
        const account = await store.getAccount(input.accountId)
        if (account && (account.stripeSubscriptionId || (account.status !== 'none' && account.status !== 'trialing'))) throw new PayvoraError('DISCOUNT_CODE_NOT_APPLICABLE')
      }
      if (discount.usageMode === 'single_global' && (await store.redemptionCount(discount.id)) > 0) throw new PayvoraError('DISCOUNT_ALREADY_USED')
      if (discount.usageMode === 'once_per_user') {
        if (!input.userId) throw new PayvoraError('INVALID_INPUT', { field: 'userId' }, 'once_per_user discounts require userId')
        if ((await store.redemptionCount(discount.id, input.userId)) > 0) throw new PayvoraError('DISCOUNT_ALREADY_USED')
      }
      if (discount.maxRedemptions != null && (await store.redemptionCount(discount.id)) >= discount.maxRedemptions) throw new PayvoraError('DISCOUNT_ALREADY_USED')
      return discount
    },
    resolveBestOffer: async (input: { accountId?: string; planId?: string; currency: string; subtotalCents: number; candidates: string[]; context?: DiscountContext; userId?: string }) => {
      let winner: { code: string; discountId: string; discountAmountCents: number; amountDueCents: number } | null = null
      for (const code of input.candidates) {
        try {
          const discount = await createDiscounts(host).validate({
            code,
            context: input.context ?? 'subscription',
            planId: input.planId,
            accountId: input.accountId,
            currency: input.currency,
            userId: input.userId,
          })
          const discountAmountCents = discountMinor(input.subtotalCents, discount)
          if (!winner || discountAmountCents > winner.discountAmountCents) {
            winner = { code: discount.code, discountId: discount.id, discountAmountCents, amountDueCents: input.subtotalCents - discountAmountCents }
          }
        } catch (error) {
          if (!(error instanceof PayvoraError)) throw error
        }
      }
      return winner
    },
    listRedemptions: async (discountId: string, query?: { q?: string; cursor?: string; limit?: number }) => (await host.use()).listRedemptions(discountId, query),
  }
}

function discountChanged(previous: { kind: string; percentOff: number | null; amountOffCents: number | null; currency: string | null; duration: string; durationInMonths: number | null }, next: { kind: string; percentOff: number | null; amountOffCents: number | null; currency: string | null; duration: string; durationInMonths: number | null }): boolean {
  return previous.kind !== next.kind
    || previous.percentOff !== next.percentOff
    || previous.amountOffCents !== next.amountOffCents
    || (previous.currency ?? null) !== (next.currency ?? null)
    || previous.duration !== next.duration
    || (previous.durationInMonths ?? null) !== (next.durationInMonths ?? null)
}
