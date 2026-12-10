import { enablePlannedFeature } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

const current = 'catalog,subscriptions,credits'

export const autoTopUpActivation: Scenario = {
  id: 'auto-top-up-activation',
  description: 'Enabling auto top-up later plans the sync, then applies it only to plans that have a top-up price.',
  features: ['catalog', 'subscriptions', 'credits'],
  capabilities: ['autoTopUp'],
  realStripeMethods: ['ensureOneTimePrice'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const priced = await ctx.payvora.catalog.upsertPlan({
      slug: ctx.ids.slug('topup-priced'),
      name: 'Priced top-up',
      creditsPerPeriod: 0,
      displayOrder: 2000,
      fullMonthlyListAmountCents: 3000,
      discountedMonthlyAmountCents: 2000,
      annualDisplayMonthlyAmountCents: 1500,
    })
    const plain = await ctx.payvora.catalog.upsertPlan({
      slug: ctx.ids.slug('topup-plain'),
      name: 'Plain top-up',
      creditsPerPeriod: 0,
      displayOrder: 1000,
      fullMonthlyListAmountCents: 2000,
      discountedMonthlyAmountCents: 1000,
      annualDisplayMonthlyAmountCents: 800,
    })
    await ctx.payvora.store.db.run('UPDATE payvora_plans SET top_up_pack_amount_cents=? WHERE id=?', [500, priced.id])
    const planned = await enablePlannedFeature(ctx.databaseUrl, current, 'auto-top-up', false)
    ctx.assert.equal(planned.apply, false)
    ctx.assert.equal(planned.activation.find((step) => step.feature === 'auto-top-up')?.rows, 1)
    ctx.assert.equal((await ctx.payvora.store.getPlan(priced.id))?.stripeTopUpPriceId ?? null, null)
    const applied = await enablePlannedFeature(ctx.databaseUrl, current, 'auto-top-up', true)
    ctx.assert.equal(applied.apply, true)
    const synced = await ctx.payvora.store.getPlan(priced.id)
    const skipped = await ctx.payvora.store.getPlan(plain.id)
    ctx.assert.ok(synced?.stripeTopUpPriceId)
    ctx.assert.equal(skipped?.stripeTopUpPriceId ?? null, null)
    const again = await enablePlannedFeature(ctx.databaseUrl, current, 'auto-top-up', true)
    ctx.assert.equal(again.unchanged, true)
    ctx.assert.equal((await ctx.payvora.store.getPlan(priced.id))?.stripeTopUpPriceId, synced?.stripeTopUpPriceId)
  },
}
