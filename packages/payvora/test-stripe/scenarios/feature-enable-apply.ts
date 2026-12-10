import { enablePlannedFeature, paidPlan, rejectionCode, subscribe } from '../scenario-kit.js'
import type { Scenario, ScenarioContext } from '../types.js'

const base = 'catalog,subscriptions'
const withCredits = 'catalog,subscriptions,credits'

export const featureEnableApply: Scenario = {
  id: 'feature-enable-apply',
  description: 'Enabling credits, catalog versions, metered overage, and auto top-up plans, applies once, and resumes an interruption without a second grant or a second price.',
  features: ['catalog', 'subscriptions'],
  capabilities: ['subscriptionCheckout', 'creditLedger', 'versionedCatalogs', 'meteredOverage', 'autoTopUp'],
  realStripeMethods: ['createCustomer', 'createCheckoutSession'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const plan = await paidPlan(ctx, 'Activation plan', 2000, 1500)
    const first = ctx.ids.account('enable-a')
    const second = ctx.ids.account('enable-b')
    await subscribe(ctx, first, plan.id)
    await subscribe(ctx, second, plan.id)
    await ctx.payvora.store.db.run('UPDATE payvora_plans SET credits_per_period=? WHERE id=?', [40, plan.id])
    const [earlier, later] = [first, second].sort()
    const planned = await enablePlannedFeature(ctx.databaseUrl, base, 'credits', false, { grantNow: true })
    ctx.assert.equal(planned.apply, false)
    ctx.assert.equal(planned.grantNow, true)
    ctx.assert.equal(planned.activation.find((step) => step.feature === 'credits')?.rows, 2)
    ctx.assert.equal(await rejectionCode(() => enablePlannedFeature(ctx.databaseUrl, base, 'credits', true, { grantNow: true, failAfter: 1 })), 'ACTIVATION_INCOMPLETE')
    ctx.assert.equal(await balanceOf(ctx, earlier), 40)
    ctx.assert.equal(await balanceOf(ctx, later), 0)
    const resumed = await enablePlannedFeature(ctx.databaseUrl, base, 'credits', true, { grantNow: true })
    ctx.assert.equal(resumed.apply, true)
    ctx.assert.equal(await balanceOf(ctx, earlier), 40)
    ctx.assert.equal(await balanceOf(ctx, later), 40)
    ctx.assert.equal(await grantCount(ctx), 2)
    const keys = await grantKeys(ctx)
    ctx.assert.equal(keys.includes(`activation:credits:${earlier}`), true)
    ctx.assert.equal(keys.includes(`activation:credits:${later}`), true)
    const again = await enablePlannedFeature(ctx.databaseUrl, base, 'credits', true, { grantNow: true })
    ctx.assert.equal(again.unchanged, true)
    ctx.assert.equal(await balanceOf(ctx, earlier), 40)
    ctx.assert.equal(await balanceOf(ctx, later), 40)
    ctx.assert.equal(await grantCount(ctx), 2)
    const catalogPlan = await enablePlannedFeature(ctx.databaseUrl, withCredits, 'catalog-versions', false)
    ctx.assert.equal(catalogPlan.apply, false)
    const catalogApplied = await enablePlannedFeature(ctx.databaseUrl, withCredits, 'catalog-versions', true)
    ctx.assert.equal(catalogApplied.apply, true)
    ctx.assert.equal(await catalogCount(ctx), 1)
    ctx.assert.ok((await ctx.payvora.accounts.get(first))?.catalogId)
    ctx.assert.ok((await ctx.payvora.accounts.get(second))?.catalogId)
    const catalogAgain = await enablePlannedFeature(ctx.databaseUrl, withCredits, 'catalog-versions', true)
    ctx.assert.equal(catalogAgain.unchanged, true)
    ctx.assert.equal(await catalogCount(ctx), 1)
    const metered = await paidPlan(ctx, 'Activation meter', 3000, 2000)
    await ctx.payvora.store.db.run('UPDATE payvora_plans SET overage_mode=? WHERE id=?', ['metered', metered.id])
    const meterPlan = await enablePlannedFeature(ctx.databaseUrl, withCredits, 'metered-overage', false)
    ctx.assert.equal(meterPlan.activation.find((step) => step.feature === 'metered-overage')?.rows, 1)
    const meterApplied = await enablePlannedFeature(ctx.databaseUrl, withCredits, 'metered-overage', true)
    const meterId = (await ctx.payvora.store.getPlan(metered.id))?.stripeMeterId ?? null
    ctx.assert.ok(meterId)
    const meterAgain = await enablePlannedFeature(ctx.databaseUrl, withCredits, 'metered-overage', true)
    ctx.assert.equal(meterAgain.unchanged, true)
    ctx.assert.equal((await ctx.payvora.store.getPlan(metered.id))?.stripeMeterId, meterId)
    const topA = await paidPlan(ctx, 'Activation top a', 2500, 1800)
    const topB = await paidPlan(ctx, 'Activation top b', 2600, 1900)
    await ctx.payvora.store.db.run('UPDATE payvora_plans SET top_up_pack_amount_cents=? WHERE id=?', [500, topA.id])
    await ctx.payvora.store.db.run('UPDATE payvora_plans SET top_up_pack_amount_cents=? WHERE id=?', [700, topB.id])
    const topPlan = await enablePlannedFeature(ctx.databaseUrl, withCredits, 'auto-top-up', false)
    ctx.assert.equal(topPlan.activation.find((step) => step.feature === 'auto-top-up')?.rows, 2)
    ctx.assert.equal(await rejectionCode(() => enablePlannedFeature(ctx.databaseUrl, withCredits, 'auto-top-up', true, { failAfter: 1 })), 'ACTIVATION_INCOMPLETE')
    const interrupted = [await ctx.payvora.store.getPlan(topA.id), await ctx.payvora.store.getPlan(topB.id)]
    const priced = interrupted.find((item) => item?.stripeTopUpPriceId)
    const waiting = interrupted.find((item) => item && !item.stripeTopUpPriceId)
    if (!priced?.id || !priced.stripeTopUpPriceId || !waiting?.id) {
      throw new Error('The interrupted top-up sync did not stop after one price')
    }
    const resumedTop = await enablePlannedFeature(ctx.databaseUrl, withCredits, 'auto-top-up', true)
    ctx.assert.equal(resumedTop.apply, true)
    ctx.assert.equal((await ctx.payvora.store.getPlan(priced.id))?.stripeTopUpPriceId, priced.stripeTopUpPriceId)
    ctx.assert.ok((await ctx.payvora.store.getPlan(waiting.id))?.stripeTopUpPriceId)
    const topAgain = await enablePlannedFeature(ctx.databaseUrl, withCredits, 'auto-top-up', true)
    ctx.assert.equal(topAgain.unchanged, true)
    ctx.assert.equal((await ctx.payvora.store.getPlan(priced.id))?.stripeTopUpPriceId, priced.stripeTopUpPriceId)
    ctx.assert.equal(meterApplied.apply, true)
  },
}

async function balanceOf(ctx: ScenarioContext, accountId: string): Promise<number> {
  const rows = await ctx.payvora.store.db.all<Record<string, unknown>>('SELECT balance_after FROM payvora_credit_ledger WHERE account_id = ? ORDER BY created_at DESC LIMIT 1', [accountId])
  return Number(rows[0]?.balance_after ?? 0)
}

async function grantCount(ctx: ScenarioContext): Promise<number> {
  return (await grantKeys(ctx)).length
}

async function grantKeys(ctx: ScenarioContext): Promise<string[]> {
  const rows = await ctx.payvora.store.db.all<Record<string, unknown>>('SELECT idempotency_key FROM payvora_credit_ledger WHERE reason = ?', ['feature_activation'])
  return rows.map((row) => String(row.idempotency_key ?? ''))
}

async function catalogCount(ctx: ScenarioContext): Promise<number> {
  const rows = await ctx.payvora.store.db.all<Record<string, unknown>>('SELECT id FROM payvora_catalogs')
  return rows.length
}
