import { paidPlan, rejectionCode, urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const discountRestrictions: Scenario = {
  id: 'discount-restrictions',
  description: 'Discount codes honor plan limits, first-subscription rules, one-time applicability, the best offer, deactivation, and redemption limits.',
  features: ['catalog', 'subscriptions', 'discounts', 'account-purchases'],
  capabilities: ['discountCodes', 'discountPolicies', 'discountAdminHttp'],
  realStripeMethods: ['createCoupon', 'createPromotionCode', 'deactivatePromotionCode'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const plan = await paidPlan(ctx, 'Limit plan', 2000, 1500, 0)
    const other = await paidPlan(ctx, 'Other plan', 4000, 3000, 0)
    const limited = await ctx.payvora.discounts.upsert({
      code: 'LIMITED',
      kind: 'percent',
      percentOff: 10,
      duration: 'once',
      restrictedPlanIds: [plan.id],
      policy: 'first_subscription_only',
      usageMode: 'single_global',
    })
    if (!limited) {
      throw new Error('The limited discount was not saved')
    }
    const fresh = ctx.ids.account('fresh')
    ctx.assert.equal((await ctx.payvora.discounts.validate({ code: 'LIMITED', context: 'subscription', planId: plan.id, accountId: fresh })).code, 'LIMITED')
    ctx.assert.equal(await rejectionCode(() => ctx.payvora.discounts.validate({ code: 'LIMITED', context: 'subscription', planId: other.id, accountId: fresh })), 'DISCOUNT_CODE_NOT_APPLICABLE')
    await ctx.payvora.discounts.sync(limited.id)
    const accountId = ctx.ids.account('limited')
    const session = await ctx.payvora.checkout.createSubscription({ accountId, planId: plan.id, billingInterval: 'month', promotionCode: 'LIMITED', ...urls })
    await ctx.act.completeCheckout(session.id)
    ctx.assert.equal(await rejectionCode(() => ctx.payvora.discounts.validate({ code: 'LIMITED', context: 'subscription', planId: plan.id, accountId })), 'DISCOUNT_CODE_NOT_APPLICABLE')
    ctx.assert.equal(await rejectionCode(() => ctx.payvora.discounts.validate({ code: 'LIMITED', context: 'subscription', planId: plan.id, accountId: fresh })), 'DISCOUNT_ALREADY_USED')

    const capped = await ctx.payvora.discounts.upsert({ code: 'CAPPED', kind: 'percent', percentOff: 10, duration: 'once', usageMode: 'once_per_user', maxRedemptions: 1 })
    if (!capped) {
      throw new Error('The capped discount was not saved')
    }
    await ctx.payvora.discounts.sync(capped.id)
    const cappedAccount = ctx.ids.account('capped')
    const cappedSession = await ctx.payvora.checkout.createSubscription({ accountId: cappedAccount, planId: plan.id, billingInterval: 'month', promotionCode: 'CAPPED', userId: 'buyer-one', ...urls })
    await ctx.act.completeCheckout(cappedSession.id)
    ctx.assert.equal(await rejectionCode(() => ctx.payvora.discounts.validate({ code: 'CAPPED', context: 'subscription', planId: plan.id, accountId: ctx.ids.account('capped-next'), userId: 'buyer-two' })), 'DISCOUNT_ALREADY_USED')

    await ctx.payvora.discounts.upsert({ code: 'FIRST', kind: 'percent', percentOff: 10, duration: 'once', policy: 'first_subscription_only', usageMode: 'single_global' })
    ctx.assert.equal(await rejectionCode(() => ctx.payvora.discounts.validate({ code: 'FIRST', context: 'subscription', planId: plan.id, accountId })), 'DISCOUNT_CODE_NOT_APPLICABLE')

    await ctx.payvora.discounts.upsert({ code: 'SMALL', kind: 'percent', percentOff: 10, duration: 'once', usageMode: 'single_global' })
    await ctx.payvora.discounts.upsert({ code: 'BIG', kind: 'percent', percentOff: 25, duration: 'once', usageMode: 'single_global', appliesToOneTime: true })
    const best = await ctx.payvora.discounts.resolveBestOffer({ accountId: fresh, planId: plan.id, currency: 'usd', subtotalCents: 1000, candidates: ['SMALL', 'BIG'] })
    ctx.assert.equal(best?.code, 'BIG')
    ctx.assert.equal(best?.discountAmountCents, 250)
    const once = await ctx.payvora.catalog.upsertOneTimePrice({ slug: ctx.ids.slug('restricted-once'), name: 'Restricted once', amountCents: 1000, currency: 'usd', creditsGranted: 0 })
    await ctx.payvora.catalog.syncOneTimePrice(once.id)
    ctx.assert.equal(await rejectionCode(() => ctx.payvora.checkout.createOneTime({ accountId, priceId: once.id, promotionCode: 'SMALL', ...urls })), 'DISCOUNT_CODE_NOT_APPLICABLE')

    const retired = await ctx.payvora.discounts.upsert({ code: 'RETIRED', kind: 'percent', percentOff: 5, duration: 'once', usageMode: 'single_global' })
    if (!retired) {
      throw new Error('The retired discount was not saved')
    }
    const synced = await ctx.payvora.discounts.sync(retired.id)
    await ctx.payvora.discounts.deactivate(retired.id)
    if (synced?.stripeCouponId && synced.stripePromotionCodeId) {
      ctx.assert.equal((await ctx.act.couponView(synced.stripeCouponId, synced.stripePromotionCodeId)).active, false)
    }
    ctx.assert.equal(await rejectionCode(() => ctx.payvora.discounts.validate({ code: 'RETIRED', context: 'subscription', planId: plan.id, accountId: fresh })), 'DISCOUNT_INACTIVE')
  },
}
