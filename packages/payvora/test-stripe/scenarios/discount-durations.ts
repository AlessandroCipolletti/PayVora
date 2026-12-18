import { assertCharge, daysLater, paymentIds, paymentOf, urls } from '../scenario-kit.js'
import type { Scenario, ScenarioContext } from '../types.js'

export const discountDurations: Scenario = {
  id: 'discount-durations',
  description: 'A once coupon ends after checkout, a repeating coupon lasts for its months, and a forever coupon stays on later renewals.',
  features: ['catalog', 'subscriptions', 'discounts'],
  capabilities: ['discountCodes', 'subscriptionCheckout'],
  realStripeMethods: ['createCoupon', 'createPromotionCode', 'createCheckoutSession'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    ctx.clock.noteShortestInterval('month')
    const plan = await ctx.payvora.catalog.upsertPlan({
      slug: ctx.ids.slug('duration-plan'),
      name: 'Duration plan',
      creditsPerPeriod: 0,
      displayOrder: 2000,
      fullMonthlyListAmountCents: 3000,
      discountedMonthlyAmountCents: 2000,
      annualDisplayMonthlyAmountCents: 1500,
    })
    await ctx.payvora.catalog.syncPlan(plan.id)
    const once = await start(ctx, plan.id, 'once', 'once')
    const repeating = await start(ctx, plan.id, 'repeating', 'repeat')
    const forever = await start(ctx, plan.id, 'forever', 'forever')
    await ctx.advanceClock(daysLater(ctx.clock.now(), 32))
    await ctx.act.emitRenewal(once.subscriptionId)
    await ctx.act.emitRenewal(repeating.subscriptionId)
    await ctx.act.emitRenewal(forever.subscriptionId)
    assertCharge(ctx, await paymentOf(ctx, once.accountId, 'renewal'), 2000, 0)
    assertCharge(ctx, await paymentOf(ctx, repeating.accountId, 'renewal'), 2000, 200)
    assertCharge(ctx, await paymentOf(ctx, forever.accountId, 'renewal'), 2000, 200)
    const seen = {
      once: await paymentIds(ctx, once.accountId, 'renewal'),
      repeating: await paymentIds(ctx, repeating.accountId, 'renewal'),
      forever: await paymentIds(ctx, forever.accountId, 'renewal'),
    }
    await ctx.advanceClock(daysLater(ctx.clock.now(), 32))
    await ctx.act.emitRenewal(once.subscriptionId)
    await ctx.act.emitRenewal(repeating.subscriptionId)
    await ctx.act.emitRenewal(forever.subscriptionId)
    assertCharge(ctx, await paymentOf(ctx, once.accountId, 'renewal', seen.once), 2000, 0)
    assertCharge(ctx, await paymentOf(ctx, repeating.accountId, 'renewal', seen.repeating), 2000, 0)
    assertCharge(ctx, await paymentOf(ctx, forever.accountId, 'renewal', seen.forever), 2000, 200)
  },
}

async function start(ctx: ScenarioContext, planId: string, duration: 'once' | 'repeating' | 'forever', name: string): Promise<{ accountId: string; subscriptionId: string }> {
  const code = name.toUpperCase()
  const discount = await ctx.payvora.discounts.upsert({
    code,
    kind: 'percent',
    percentOff: 10,
    duration,
    durationInMonths: duration === 'repeating' ? 2 : null,
    usageMode: 'single_global',
  })
  if (!discount) {
    throw new Error('The discount was not saved')
  }
  await ctx.payvora.discounts.sync(discount.id)
  const accountId = ctx.ids.account(name)
  const session = await ctx.payvora.checkout.createSubscription({ accountId, planId, billingInterval: 'month', promotionCode: code, ...urls })
  await ctx.act.completeCheckout(session.id)
  const account = await ctx.payvora.accounts.get(accountId)
  if (!account?.stripeSubscriptionId) {
    throw new Error('The discounted subscription was not started')
  }
  assertCharge(ctx, await paymentOf(ctx, accountId, 'initial'), 2000, 200)
  return { accountId, subscriptionId: account.stripeSubscriptionId }
}
