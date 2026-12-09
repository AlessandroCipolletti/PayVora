import { PayvoraError } from '../../errors.js'
import type { ModuleHost } from './host.js'

export function createDiscounts(host: ModuleHost) {
  return {
    upsert: async (input: { code: string; kind: 'percent' | 'fixed_amount'; usageMode?: 'single_global' | 'once_per_user'; percentOff?: number; amountOffCents?: number; currency?: string; expiresAt?: string | null; maxRedemptions?: number | null; appliesToSubscription?: boolean; appliesToCreditPackage?: boolean; restrictedPlanId?: string | null; isActive?: boolean }) => {
      const store = await host.use()
      if (input.kind === 'percent' && (!input.percentOff || input.percentOff < 1 || input.percentOff > 100)) throw new PayvoraError('INVALID_INPUT', { field: 'percentOff' })
      if (input.kind === 'fixed_amount' && (!input.amountOffCents || !input.currency)) throw new PayvoraError('INVALID_INPUT', { field: 'amountOffCents' })
      return store.upsertDiscount({ ...input, code: input.code.trim(), usageMode: input.usageMode ?? 'once_per_user' })
    },
    list: async () => (await host.use()).listDiscounts(),
    sync: async (discountId: string) => {
      const store = await host.use()
      const stripe = host.requireStripe()
      const discount = await store.getDiscount(discountId)
      if (!discount) throw new PayvoraError('DISCOUNT_NOT_FOUND')
      if (!discount.stripeCouponId) {
        const coupon = await stripe.createCoupon({ percentOff: discount.percentOff ?? undefined, amountOffCents: discount.amountOffCents ?? undefined, currency: discount.currency ?? undefined, duration: 'once' })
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
    validate: async (input: { code: string; context: 'subscription' | 'credit_package'; planId?: string; userId?: string }) => {
      const store = await host.use()
      const discount = await store.getDiscountByCode(input.code.trim())
      if (!discount) throw new PayvoraError('DISCOUNT_NOT_FOUND')
      if (!discount.isActive) throw new PayvoraError('DISCOUNT_INACTIVE')
      if (discount.expiresAt && Date.parse(discount.expiresAt) < host.config.now().getTime()) throw new PayvoraError('DISCOUNT_EXPIRED')
      if (input.context === 'subscription' && !discount.appliesToSubscription) throw new PayvoraError('DISCOUNT_CODE_NOT_APPLICABLE')
      if (input.context === 'credit_package' && !discount.appliesToCreditPackage) throw new PayvoraError('DISCOUNT_CODE_NOT_APPLICABLE')
      if (input.context === 'subscription' && discount.restrictedPlanId && discount.restrictedPlanId !== input.planId) throw new PayvoraError('DISCOUNT_CODE_NOT_APPLICABLE')
      if (discount.usageMode === 'single_global' && (await store.redemptionCount(discount.id)) > 0) throw new PayvoraError('DISCOUNT_ALREADY_USED')
      if (discount.usageMode === 'once_per_user') {
        if (!input.userId) throw new PayvoraError('INVALID_INPUT', { field: 'userId' }, 'once_per_user discounts require userId')
        if ((await store.redemptionCount(discount.id, input.userId)) > 0) throw new PayvoraError('DISCOUNT_ALREADY_USED')
      }
      if (discount.maxRedemptions != null && (await store.redemptionCount(discount.id)) >= discount.maxRedemptions) throw new PayvoraError('DISCOUNT_ALREADY_USED')
      return discount
    },
    listRedemptions: async (discountId: string, query?: { q?: string; cursor?: string; limit?: number }) => (await host.use()).listRedemptions(discountId, query),
  }
}
