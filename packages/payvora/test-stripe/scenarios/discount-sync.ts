import type { Scenario } from '../types.js'

export const discountSync: Scenario = {
  id: 'discount-sync',
  description: 'A coupon and its promotion code match Stripe, and a price change replaces the coupon.',
  features: ['catalog', 'discounts'],
  capabilities: ['discountCodes', 'discountAdminHttp'],
  realStripeMethods: ['createCoupon', 'createPromotionCode'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const discount = await ctx.payvora.discounts.upsert({
      code: 'SAVE10',
      kind: 'percent',
      percentOff: 10,
      duration: 'repeating',
      durationInMonths: 3,
      usageMode: 'single_global',
    })
    if (!discount) {
      throw new Error('The discount was not saved')
    }
    const synced = await ctx.payvora.discounts.sync(discount.id)
    const again = await ctx.payvora.discounts.sync(discount.id)
    if (!synced?.stripeCouponId || !synced.stripePromotionCodeId || !again?.stripeCouponId) {
      throw new Error('The discount was not synced')
    }
    ctx.assert.equal(again.stripeCouponId, synced.stripeCouponId)
    const view = await ctx.act.couponView(synced.stripeCouponId, synced.stripePromotionCodeId)
    ctx.assert.equal(view.percentOff, 10)
    ctx.assert.equal(view.duration, 'repeating')
    ctx.assert.equal(view.durationInMonths, 3)
    ctx.assert.equal(view.code, 'SAVE10')
    ctx.assert.equal(view.active, true)

    await ctx.payvora.discounts.upsert({
      code: 'SAVE10',
      kind: 'percent',
      percentOff: 20,
      duration: 'repeating',
      durationInMonths: 3,
      usageMode: 'single_global',
    })
    const replaced = await ctx.payvora.discounts.sync(discount.id)
    if (!replaced?.stripeCouponId || !replaced.stripePromotionCodeId) {
      throw new Error('The replacement coupon was not synced')
    }
    ctx.assert.ok(replaced.stripeCouponId !== synced.stripeCouponId)
    const next = await ctx.act.couponView(replaced.stripeCouponId, replaced.stripePromotionCodeId)
    ctx.assert.equal(next.percentOff, 20)
    ctx.assert.equal(next.active, true)
    const previous = await ctx.act.couponView(synced.stripeCouponId, synced.stripePromotionCodeId)
    ctx.assert.equal(previous.active, false)
  },
}
