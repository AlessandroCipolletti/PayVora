import { completeHostedCheckout, testCardNumber } from '../checkout-browser.js'
import { assertCharge, paidPlan, paymentOf, subscribe, urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const uiCreditPack: Scenario = {
  id: 'ui-credit-pack',
  description: 'A subscriber buys a credit pack in hosted Checkout and the credits land in the top-up bucket.',
  features: ['catalog', 'subscriptions', 'credits'],
  capabilities: ['creditPackages', 'subscriptionCheckout'],
  realStripeMethods: ['createCheckoutSession'],
  revalidates: [],
  requires: [],
  tier: 'checkout-ui',
  backends: ['stripe'],
  backendsReason: 'Hosted Checkout is a Stripe page.',
  async run(ctx) {
    const accountId = ctx.ids.account('ui-pack')
    const plan = await paidPlan(ctx, 'UI pack', 2000, 1500)
    await subscribe(ctx, accountId, plan.id)
    const pack = await ctx.payvora.catalog.upsertCreditPackage({ slug: ctx.ids.slug('ui-pack'), name: 'UI pack', creditsAmount: 30, amountCents: 500 })
    await ctx.payvora.catalog.syncCreditPackage(pack.id)
    const session = await ctx.payvora.checkout.createCreditPackage({ accountId, packageId: pack.id, ...urls, idempotencyKey: ctx.ids.idempotency('ui-pack') })
    await completeHostedCheckout(ctx, {
      scenarioId: 'ui-credit-pack',
      sessionId: session.id,
      url: session.url,
      cardNumber: testCardNumber(ctx.cards.success),
    }, async () => (await ctx.payvora.credits.getBalance(accountId)).byBucket.topup === 30)
    assertCharge(ctx, await paymentOf(ctx, accountId, 'credit_package'), 500)
  },
}
