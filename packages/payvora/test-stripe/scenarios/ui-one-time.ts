import { completeHostedCheckout, testCardNumber } from '../checkout-browser.js'
import { assertCharge, paymentOf, urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const uiOneTime: Scenario = {
  id: 'ui-one-time',
  description: 'Hosted Checkout buys a one-time price and grants the credits on that price.',
  features: ['catalog', 'credits'],
  capabilities: ['oneTimePrices'],
  realStripeMethods: ['createCheckoutSession'],
  revalidates: [],
  requires: [],
  tier: 'checkout-ui',
  backends: ['stripe'],
  backendsReason: 'Hosted Checkout is a Stripe page.',
  async run(ctx) {
    const accountId = ctx.ids.account('ui-once')
    const offer = await ctx.payvora.catalog.upsertOneTimePrice({ slug: ctx.ids.slug('ui-once'), name: 'UI once', amountCents: 900, currency: 'usd', creditsGranted: 15 })
    await ctx.payvora.catalog.syncOneTimePrice(offer.id)
    const session = await ctx.payvora.checkout.createOneTime({ accountId, priceId: offer.id, ...urls, idempotencyKey: ctx.ids.idempotency('ui-once') })
    await completeHostedCheckout(ctx, {
      scenarioId: 'ui-one-time',
      sessionId: session.id,
      url: session.url,
      cardNumber: testCardNumber(ctx.cards.success),
    }, async () => (await ctx.payvora.credits.getBalance(accountId)).available === 15)
    assertCharge(ctx, await paymentOf(ctx, accountId, 'one_time'), 900)
  },
}
