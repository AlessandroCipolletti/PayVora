import { enablePlannedFeature } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

const current = 'catalog,subscriptions,credits'

export const meteredOverageActivation: Scenario = {
  id: 'metered-overage-activation',
  description: 'Enabling metered overage later plans the sync, then applies it only to plans configured as metered.',
  features: ['catalog', 'subscriptions', 'credits'],
  capabilities: ['meteredOverage', 'billingMeters'],
  realStripeMethods: ['ensureMeter', 'ensureMeteredRecurringPrice'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const metered = await ctx.payvora.catalog.upsertPlan({
      slug: ctx.ids.slug('activate-meter'),
      name: 'Activate meter',
      creditsPerPeriod: 0,
      displayOrder: 2000,
      fullMonthlyListAmountCents: 3000,
      discountedMonthlyAmountCents: 2000,
      annualDisplayMonthlyAmountCents: 1500,
    })
    const plain = await ctx.payvora.catalog.upsertPlan({
      slug: ctx.ids.slug('activate-plain'),
      name: 'Activate plain',
      creditsPerPeriod: 0,
      displayOrder: 1000,
      fullMonthlyListAmountCents: 2000,
      discountedMonthlyAmountCents: 1000,
      annualDisplayMonthlyAmountCents: 800,
    })
    await ctx.payvora.store.db.run('UPDATE payvora_plans SET overage_mode=? WHERE id=?', ['metered', metered.id])
    const planned = await enablePlannedFeature(ctx.databaseUrl, current, 'metered-overage', false)
    ctx.assert.equal(planned.apply, false)
    ctx.assert.equal(planned.activation.find((step) => step.feature === 'metered-overage')?.rows, 1)
    ctx.assert.equal((await ctx.payvora.store.getPlan(metered.id))?.stripeMeterId ?? null, null)
    const applied = await enablePlannedFeature(ctx.databaseUrl, current, 'metered-overage', true)
    ctx.assert.equal(applied.apply, true)
    const synced = await ctx.payvora.store.getPlan(metered.id)
    const skipped = await ctx.payvora.store.getPlan(plain.id)
    ctx.assert.ok(synced?.stripeMeterId)
    ctx.assert.equal(skipped?.stripeMeterId ?? null, null)
    const again = await enablePlannedFeature(ctx.databaseUrl, current, 'metered-overage', true)
    ctx.assert.equal(again.unchanged, true)
    ctx.assert.equal((await ctx.payvora.store.getPlan(metered.id))?.stripeMeterId, synced?.stripeMeterId)
  },
}
