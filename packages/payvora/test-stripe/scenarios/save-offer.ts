import { paidPlan, postJson, subscribe } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const saveOffer: Scenario = {
  id: 'save-offer',
  description: 'A save offer grants retention credits once, and a second offer inside the cooldown is refused.',
  features: ['catalog', 'subscriptions', 'credits'],
  capabilities: ['saveOffer'],
  realStripeMethods: [],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const plan = await paidPlan(ctx, 'Save plan', 2000, 1500, 100)
    const accountId = ctx.ids.account('save')
    await subscribe(ctx, accountId, plan.id)
    const first = await postJson(ctx, '/v1/subscriptions/save-offer', accountId, { credits: 25, cooldownDays: 30, idempotencyKey: ctx.ids.idempotency('save-1') })
    const second = await postJson(ctx, '/v1/subscriptions/save-offer', accountId, { credits: 25, cooldownDays: 30, idempotencyKey: ctx.ids.idempotency('save-2') })
    ctx.assert.equal(first.status, 200)
    ctx.assert.equal(first.json?.replayed, false)
    ctx.assert.ok(first.json?.lastSaveOfferAt)
    ctx.assert.equal((await ctx.payvora.accounts.get(accountId))?.credits.available, 125)
    ctx.assert.equal(second.status, 409)
    ctx.assert.equal(second.json?.code, 'SAVE_OFFER_COOLDOWN')
    ctx.assert.equal((await ctx.payvora.accounts.get(accountId))?.credits.available, 125)
  },
}
